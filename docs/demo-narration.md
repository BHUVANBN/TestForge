# Demo video narration script

Voiceover for `docs/demo.mp4` (3:06). Each scene has a start time and a word budget
at a normal speaking pace (about 150 words a minute).

**Recommended:** generate one clip per scene in ElevenLabs and name them `01.mp3` to
`15.mp3`. Each clip can then be placed at its scene's exact start time, so the voice
stays in sync with the picture even if a clip runs slightly long or short.

`<break time="1.5s" />` is ElevenLabs' pause tag. Spellings such as "J-Unit" are only
there to guide pronunciation.

| # | Start | Length | Scene |
|---|---|---|---|
| 01 | 0:01 | 7 s | Title card |
| 02 | 0:08 | 10 s | What it does |
| 03 | 0:18 | 14 s | Architecture diagram |
| 04 | 0:32 | 15 s | Dashboard, API key, overview |
| 05 | 0:47 | 9 s | Running a Python job |
| 06 | 0:56 | 15 s | Sandbox test |
| 07 | 1:11 | 12 s | JUnit report and artifacts |
| 08 | 1:23 | 16 s | Failing job with retries |
| 09 | 1:39 | 18 s | Batch matrix |
| 10 | 1:57 | 7 s | Job history |
| 11 | 2:04 | 12 s | History and trends |
| 12 | 2:16 | 7 s | System health |
| 13 | 2:23 | 24 s | forge CLI |
| 14 | 2:47 | 10 s | Production features |
| 15 | 2:57 | 9 s | Quick start |

---

### 01 · 0:01 · Title card
This is TestForge, a distributed and sandboxed test execution engine. Send it code, and it runs it safely.

### 02 · 0:08 · What it does
Submit a script from the dashboard, the C-L-I, or the A-P-I. A worker runs it in a fresh, locked-down container, and the results stream back live.

### 03 · 0:18 · Architecture
API servers check your key and queue the job in Redis. Workers claim it, run it in a Docker sandbox, and stream the logs back live. Postgres keeps the long-term history.

### 04 · 0:32 · Dashboard
This is the real dashboard, running against a live stack. Every request needs an API key, and each user only sees their own jobs. The overview shows running, queued, completed and failed jobs, plus worker load.

### 05 · 0:47 · Run a job
Let's run a Python job. Pick a template, dispatch it, and watch the output arrive live as the container runs.

### 06 · 0:56 · Sandbox
This next script tries to reach the internet and write to system files. <break time="1.5s" /> The network is blocked, the filesystem is read-only, and it runs as nobody. Only a scratch folder is writable.

### 07 · 1:11 · Test reports and artifacts
Tests can save files as artifacts. J-Unit and TAP reports are parsed automatically, so you see exactly which test failed, and you can download the files.

### 08 · 1:23 · Retries
When a job fails, TestForge can retry it with exponential backoff. Each attempt gets a brand-new container. Here it tries three times, then marks the job as failed, with the exit code and the error.

### 09 · 1:39 · Batches
One batch request can expand into a whole test matrix. Here, four suites times two shards become eight jobs. All four worker slots fill up at once, and the batch page tracks every job until the whole run is done.

### 10 · 1:57 · Job history
Job history lists every run, with test counts, exit codes and durations, and a one-click retry.

### 11 · 2:04 · History and trends
Finished jobs are archived in Postgres. That gives you search, success rates, durations, a daily trend, and a list of the tests that fail most.

### 12 · 2:16 · System health
System health checks Redis, the queue, the workers and the database, live.

### 13 · 2:23 · forge CLI
Everything also works from the terminal, with the forge C-L-I. <break time="1.0s" /> forge run sends a test file and follows it until it finishes, then exits with the job's status, which is handy in C-I. <break time="1.0s" /> forge stats shows the long-term numbers, and forge health checks the whole stack.

### 14 · 2:47 · Production features
TestForge is built for production: sandboxed jobs, API keys and quotas, retries and crash recovery, metrics, and workers that scale out.

### 15 · 2:57 · Quick start
To try it, run the init script, start everything with Docker Compose, and open the dashboard. That's TestForge.
