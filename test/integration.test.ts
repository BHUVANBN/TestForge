/**
 * End-to-end tests against a real Redis + BullMQ, using the local executor.
 * Skipped unless REDIS_TEST_URL is set, e.g.:
 *   docker run -d --rm -p 6390:6379 redis:7-alpine
 *   REDIS_TEST_URL=redis://127.0.0.1:6390/0 npm test
 */
import http from 'http';
import { AddressInfo } from 'net';
import request from 'supertest';
import { loadConfig, setConfig } from '../src/config';

const REDIS_URL = process.env.REDIS_TEST_URL;
const HISTORY_URL = process.env.HISTORY_TEST_DATABASE_URL;
const S3_ENDPOINT = process.env.S3_TEST_ENDPOINT;
const describeIf = REDIS_URL ? describe : describe.skip;

describeIf('integration (real Redis + BullMQ)', () => {
  let app: import('express').Application;
  let worker: import('../src/workers/manager').WorkerManager;
  let closeAll: () => Promise<void>;
  let QueueManager: typeof import('../src/queue/manager').default;
  const key = { 'X-API-Key': 'user-key-0123456789abcdef' };
  let hookServer: http.Server;
  let hookUrl: string;
  const hooks: any[] = [];

  beforeAll(async () => {
    hookServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        hooks.push({ signature: req.headers['x-testforge-signature'], ...JSON.parse(body) });
        res.writeHead(204).end();
      });
    });
    await new Promise<void>((r) => hookServer.listen(0, '127.0.0.1', r));
    hookUrl = `http://127.0.0.1:${(hookServer.address() as AddressInfo).port}/hook`;

    setConfig(
      loadConfig({
        ...process.env,
        REDIS_URL,
        REDIS_KEY_PREFIX: `tf-it-${Date.now()}`,
        QUEUE_NAME: `it-${Date.now()}`,
        QUEUE_BACKOFF_DELAY: '100',
        WORKER_CONCURRENCY: '2',
        WORKER_HEARTBEAT_INTERVAL: '500',
        WEBHOOK_ALLOW_HTTP: 'true',
        WEBHOOK_ALLOW_PRIVATE_NETWORKS: 'true',
        WEBHOOK_SECRET: 'it-secret',
        ...(HISTORY_URL ? { HISTORY_DATABASE_URL: HISTORY_URL } : {}),
        ...(S3_ENDPOINT
          ? {
              ARTIFACT_STORE: 's3',
              S3_ENDPOINT,
              S3_BUCKET: `tf-it-${Date.now()}`,
              S3_CREATE_BUCKET: 'true',
              S3_ACCESS_KEY_ID: 'test',
              S3_SECRET_ACCESS_KEY: 'test',
            }
          : {}),
      })
    );
    const redis = await import('../src/queue/redis');
    redis.setRedis(redis.createRedis('it-shared'));
    await redis.waitForRedis(5000);
    closeAll = redis.closeAllRedis;
    QueueManager = (await import('../src/queue/manager')).default;
    QueueManager.setInstance(null);
    const { setJobStore, JobStore } = await import('../src/jobs/store');
    setJobStore(new JobStore());
    const { setJobService } = await import('../src/jobs/service');
    setJobService(null);
    (await import('../src/jobs/artifacts')).setArtifactStore(null);
    const historyMod = await import('../src/history');
    historyMod.setHistory(null);
    if (HISTORY_URL) {
      await historyMod.getHistory()!.migrate();
      await (historyMod.getHistory() as any).pool.query('TRUNCATE tf_jobs, tf_batches');
    }
    const { createApp } = await import('../src/api');
    app = createApp();
    const { WorkerManager } = await import('../src/workers/manager');
    worker = new WorkerManager();
    await worker.start();
  });

  afterAll(async () => {
    await worker?.close(2000);
    await QueueManager?.getInstance().close();
    await (await import('../src/webhooks')).closeWebhookQueue();
    await (await import('../src/history')).closeHistory();
    await new Promise((r) => hookServer.close(r));
    await closeAll?.();
  });

  const submit = async (body: object) => {
    const res = await request(app).post('/api/v1/jobs').set(key).send(body);
    expect(res.status).toBe(201);
    return res.body.data.jobId as string;
  };

  const waitFor = async (jobId: string, statuses: string[], timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const res = await request(app).get(`/api/v1/jobs/${jobId}`).set(key);
      if (statuses.includes(res.body.data.status)) return res.body.data;
      if (Date.now() > deadline) throw new Error(`Job ${jobId} stuck in ${res.body.data.status}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  it('runs a job end to end', async () => {
    const jobId = await submit({ script: 'echo "hello from $TESTFORGE_JOB_ID"', language: 'bash' });
    const job = await waitFor(jobId, ['completed', 'failed']);
    expect(job).toMatchObject({ status: 'completed', exitCode: 0, attempt: 1 });
    const logs = await request(app).get(`/api/v1/logs/${jobId}`).set(key);
    expect(logs.body.data.logs.stdout).toBe(`hello from ${jobId}\n`);
  });

  it('retries failing jobs and reports the final failure', async () => {
    const jobId = await submit({ script: 'echo attempt; exit 7', retries: 2 });
    const job = await waitFor(jobId, ['failed', 'completed']);
    expect(job).toMatchObject({ status: 'failed', exitCode: 7, attempt: 3, maxAttempts: 3 });
    const bull = await QueueManager.getInstance().getJob(jobId);
    expect(await bull?.getState()).toBe('failed');
  });

  it('times out long jobs', async () => {
    const jobId = await submit({ script: 'sleep 30', timeout: 1000 });
    const job = await waitFor(jobId, ['timeout', 'failed', 'completed']);
    expect(job.status).toBe('timeout');
  });

  it('cancels a running job across processes (via pub/sub)', async () => {
    const jobId = await submit({ script: 'echo started; sleep 30' });
    await waitFor(jobId, ['running']);
    await new Promise((r) => setTimeout(r, 200));
    const res = await request(app).delete(`/api/v1/jobs/${jobId}`).set(key);
    expect(res.status).toBe(202);
    const job = await waitFor(jobId, ['cancelled', 'failed', 'completed']);
    expect(job.status).toBe('cancelled');
  });

  it('cancels a queued job before it runs', async () => {
    await QueueManager.getInstance().pause();
    try {
      const jobId = await submit({ script: 'echo never' });
      const res = await request(app).delete(`/api/v1/jobs/${jobId}`).set(key);
      expect(res.status).toBe(200);
      expect((await waitFor(jobId, ['cancelled'])).status).toBe('cancelled');
    } finally {
      await QueueManager.getInstance().resume();
    }
  });

  it('collects artifacts, parses JUnit and delivers a signed webhook', async () => {
    const jobId = await submit({
      script: [
        'mkdir -p "$TESTFORGE_ARTIFACTS/reports"',
        'printf \'<testsuite><testcase name="ok"/><testcase name="bad"><failure message="boom"/></testcase></testsuite>\' > "$TESTFORGE_ARTIFACTS/reports/junit.xml"',
        'echo coverage > "$TESTFORGE_ARTIFACTS/coverage.txt"',
      ].join('\n'),
      webhookUrl: hookUrl,
    });
    const job = await waitFor(jobId, ['completed', 'failed']);
    expect(job).toMatchObject({ status: 'completed', artifactCount: 2, tests: { total: 2, passed: 1, failed: 1 } });
    const files = await request(app).get(`/api/v1/jobs/${jobId}/artifacts`).set(key);
    expect(files.body.data.artifacts.map((a: any) => a.name)).toEqual(['coverage.txt', 'reports/junit.xml']);
    const dl = await request(app).get(`/api/v1/jobs/${jobId}/artifacts/coverage.txt`).set(key).buffer(true);
    expect(dl.body.toString()).toBe('coverage\n');

    for (let i = 0; i < 50 && !hooks.some((h) => h.job?.id === jobId); i++) await new Promise((r) => setTimeout(r, 100));
    const hook = hooks.find((h) => h.job?.id === jobId);
    expect(hook).toMatchObject({ event: 'job.finished', job: { status: 'completed', testReport: { failed: 1 } } });
    expect(hook.signature).toMatch(/^sha256=[0-9a-f]{64}$/);
  });

  it('runs higher-priority jobs first', async () => {
    await QueueManager.getInstance().pause();
    const order: string[] = [];
    const low = await submit({ script: 'true', priority: 'low' });
    const normal = await submit({ script: 'true' });
    const high = await submit({ script: 'true', priority: 'high' });
    expect((await request(app).get('/api/v1/queue/stats').set(key)).body.data.queue.waiting).toBe(3);
    await QueueManager.getInstance().resume();
    for (const id of [low, normal, high]) order.push(id);
    await Promise.all(order.map((id) => waitFor(id, ['completed'])));
    // With WORKER_CONCURRENCY=2, high and normal run side by side, so the
    // startedAt our worker records can race. BullMQ hands jobs out one at a
    // time in priority order and stamps processedOn when it does: compare that.
    const [h, n, l] = await Promise.all(
      [high, normal, low].map(async (id) => (await QueueManager.getInstance().getJob(id))!.processedOn!)
    );
    expect(h).toBeLessThanOrEqual(n);
    expect(n).toBeLessThanOrEqual(l);
    // low only gets a slot once one of the first two has finished.
    expect(h).toBeLessThan(l);
  });

  it('runs a matrix batch to completion', async () => {
    const res = await request(app)
      .post('/api/v1/batches')
      .set(key)
      .send({ name: 'it', matrix: { base: { script: 'echo "$N"; [ "$N" != 3 ]' }, axes: { env: { N: ['1', '2', '3'] } } } });
    expect(res.status).toBe(201);
    const id = res.body.data.batchId;
    let summary: any;
    for (let i = 0; i < 100; i++) {
      summary = (await request(app).get(`/api/v1/batches/${id}`).set(key)).body.data;
      if (summary.finished === 3) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(summary).toMatchObject({ status: 'failed', finished: 3, counts: { completed: 2, failed: 1 } });
  });

  (HISTORY_URL ? it : it.skip)('archives finished jobs to Postgres through the history queue', async () => {
    const jobId = await submit({ script: 'echo archived', metadata: { suite: 'history-it' }, env: { TOKEN: 'secret' } });
    await waitFor(jobId, ['completed']);
    let hist: any;
    for (let i = 0; i < 50; i++) {
      const res = await request(app).get('/api/v1/history/jobs?q=history-it').set(key);
      hist = res.body.data;
      if (hist?.jobs?.length) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(hist.jobs[0]).toMatchObject({ jobId, status: 'completed', archived: true });
    const stats = await request(app).get('/api/v1/history/stats?days=1').set(key);
    expect(stats.body.data.totals.total).toBeGreaterThanOrEqual(1);
    const row = await (await import('../src/history')).getHistory()!.getJob(jobId);
    expect(row?.envKeys).toEqual(['TOKEN']);
    expect(JSON.stringify(row)).not.toContain('secret');
  });

  it('reports live workers and queue stats', async () => {
    const res = await request(app).get('/api/v1/queue/stats').set(key);
    expect(res.body.data.workers.instances).toBeGreaterThanOrEqual(1);
    expect(res.body.data.workers.total).toBe(2);
    const health = await request(app).get('/api/v1/health');
    expect(health.body.data.status).toBe('healthy');
  });
});
