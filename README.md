# Backend — Job Aggregator & Scraper (Node.js · Express · PostgreSQL/Supabase)

> A scalable, secure, production-ready backend for aggregating job postings from multiple sources (Apify actors, public job APIs, and custom scrapers).
> Built for extensibility (add more scrapers), reliability (queueing, retries), and future AI integration (recommendations, summaries).

This README is written as a **handover / developer guide** so any developer can pick up the repo and get productive quickly.

---

## Table of contents

1. [High-level overview](#high-level-overview)
2. [Architecture & design principles](#architecture--design-principles)
3. [Tech stack & key choices](#tech-stack--key-choices)
4. [Repository layout / file structure](#repository-layout--file-structure)
5. [Database schema (Prisma) & modeling](#database-schema-prisma--modeling)
6. [Environment variables](#environment-variables)
7. [Local setup & first run](#local-setup--first-run)
8. [Core modules explained (services, controllers, routes)](#core-modules-explained-services-controllers-routes)
9. [API design & endpoints (examples)](#api-design--endpoints-examples)
10. [Filtering, pagination, indexing & query examples](#filtering-pagination-indexing--query-examples)
11. [Scraper integrations & patterns](#scraper-integrations--patterns)
12. [Queueing, scheduling & async patterns](#queueing-scheduling--async-patterns)
13. [Security hardening checklist](#security-hardening-checklist)
14. [Performance & scalability](#performance--scalability)
15. [Observability: logging, metrics, error tracking](#observability-logging-metrics-error-tracking)
16. [Testing strategy](#testing-strategy)
17. [CI / CD & deployment](#ci--cd--deployment)
18. [Roadmap & next steps](#roadmap--next-steps)
19. [Contributing guide & notes for handover](#contributing-guide--notes-for-handover)

---

## High-level overview

This backend aggregates job postings from multiple sources and exposes a single, normalized REST API for frontends and AI agents. The backend:

* Accepts scraper runs (Apify / remote APIs / custom scrapers)
* Normalizes and stores jobs in PostgreSQL (hosted on Supabase)
* Supports powerful filtering, pagination, and search
* Uses queues for heavier scraping tasks and background work
* Is secure (token management, rate limits, XSS/CSP, prepared statements)
* Is built to scale horizontally (stateless API servers + shared DB / Redis for queues and cache)

---

## Architecture & design principles

* **Separation of concerns**: routes → controllers → services → repositories → models.
* **Micro-service-ready**: services (scrapers, aggregator, auth) are modular and can become separate services later.
* **Async-first**: heavy scraping and long-running processes are done via queue workers (BullMQ + Redis).
* **Event-driven**: use events/webhooks for job completion notifications (Apify webhooks).
* **Secure-by-default**: environment secrets, least-privilege DB roles, HTTPS-only, CORS whitelist.
* **Observability**: structured logs, request tracing, metrics (Prometheus), error reporting (Sentry).

---

## Tech stack & key choices

* **Node.js (18+)** and **Express** — API server
* **Prisma** ORM — type-safe DB model + migrations for PostgreSQL (works well with Supabase)
* **PostgreSQL** (hosted on **Supabase**) — primary data store
* **Redis** — cache + job queue (BullMQ)
* **BullMQ** — robust queue with retries, rate limiting
* **Apify Client** — for calling prebuilt scrapers (actors)
* **Playwright / Puppeteer** — for building custom scrapers (headless browser)
* **Zod or Joi** — input validation
* **Helmet, express-rate-limit, cors** — security middleware
* **winston / pino** — logging
* **Sentry** — error monitoring
* **Docker** — containerization
* **GitHub Actions** — CI/CD
* **Supabase** — PostgreSQL + Auth (optional) + storage

> Rationale: Prisma + Postgres gives strong schema control and good query performance; BullMQ + Redis provides reliable background tasks and horizontal scalability.

---

## Repository layout / file structure

```
/ (repo root)
├── .github/
│   └── workflows/ci-cd.yml
├── docker/
│   ├── Dockerfile
│   └── docker-compose.yml
├── src/
│   ├── app.js                 # Express app (middleware only)
│   ├── server.js              # Starts the server
│   ├── config/
│   │   ├── env.js
│   │   ├── prisma.js
│   │   └── redis.js
│   ├── db/
│   │   └── migrations/        # prisma migrations
│   ├── routes/
│   │   └── jobs.route.js
│   ├── controllers/
│   │   └── jobs.controller.js
│   ├── services/
│   │   ├── aggregator.service.js
│   │   ├── apify.service.js
│   │   ├── remotive.service.js
│   │   └── customScraper.service.js
│   ├── repositories/
│   │   └── job.repository.js
│   ├── models/
│   │   └── prisma/schema.prisma
│   ├── workers/
│   │   ├── scrape.worker.js
│   │   └── index.js
│   ├── queue/
│   │   └── jobs.queue.js
│   ├── middleware/
│   │   ├── errorHandler.js
│   │   ├── auth.js
│   │   └── validate.js
│   ├── utils/
│   │   ├── filters.js
│   │   └── normalizer.js
│   └── tests/
│       └── ...
├── prisma/                    # prisma schema + migrations
├── README.md
├── package.json
└── .env.example
```

---

## Database schema (Prisma) & modeling

Using **Prisma** for schema, migrations, and type-safe queries. Place schema in `prisma/schema.prisma`.

Example `prisma/schema.prisma` (core models):

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL") // Supabase connection string
}

model Job {
  id           String   @id @default(uuid())
  title        String
  company      String?
  description  String?
  location     String?
  salary       String?
  is_remote    Boolean  @default(false)
  url          String?
  source       String   // e.g., APIFY, REMOTIVE, CUSTOM
  external_id  String?  // id from source (to dedup)
  posted_at    DateTime?
  scraped_at   DateTime @default(now())
  created_at   DateTime @default(now())
  updated_at   DateTime @updatedAt
  tags         JobTag[]
  companyRef   Company? @relation(fields: [companyId], references: [id])
  companyId    String?
  @@index([title])
  @@index([location])
  @@index([source])
  @@unique([source, external_id])
}

model Company {
  id        String  @id @default(uuid())
  name      String
  website   String?
  createdAt DateTime @default(now())
  jobs      Job[]
}

model JobTag {
  id     String @id @default(uuid())
  job    Job    @relation(fields: [jobId], references: [id])
  jobId  String
  tag    String
  @@index([tag])
}

model ScrapeRun {
  id         String   @id @default(uuid())
  source     String
  status     String   // queued, running, done, failed
  started_at DateTime?
  finished_at DateTime?
  meta       Json?
}
```

**Notes**

* `@@unique([source, external_id])` prevents duplicate inserts for the same remote job.
* Add indexes on commonly filtered fields (`title`, `location`, `source`, `posted_at`) to speed queries.
* Use `ScrapeRun` to track runs for observability and retries.

---

## Environment variables

Create `.env` (do not commit). Example `.env.example`:

```
# App
NODE_ENV=development
PORT=3000

# Database (Supabase)
DATABASE_URL="postgresql://<user>:<password>@<host>:<port>/<db>?schema=public"

# Prisma
SHADOW_DATABASE_URL=""

# Apify
APIFY_TOKEN="apify_api_xxx"

# Redis (BullMQ)
REDIS_URL=redis://:password@localhost:6379

# JWT auth (if you use)
JWT_SECRET="some-super-secret"

# Sentry (error tracking)
SENTRY_DSN="https://..."

# Rate limiter (optional)
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX=100

# Optional: Third-party job APIs
REMOTIVE_API_URL="https://remotive.io/api/remote-jobs"
```

**Important**: Use Supabase secrets store or a vault in production. Rotate APIFY\_TOKEN and DB credentials regularly.

---

## Local setup & first run

1. Clone repo and install deps:

   ```bash
   git clone <repo>
   cd repo
   npm install
   ```

2. Create `.env` from `.env.example` and fill secrets.

3. Initialize Prisma & run migrations:

   ```bash
   npx prisma generate
   npx prisma migrate dev --name init
   ```

   *If you use Supabase, you can use `DATABASE_URL` with Supabase connection string.*

4. Start Redis locally (for queue) or set `REDIS_URL` to remote.

5. Run server:

   ```bash
   npm run dev
   # dev script = nodemon src/server.js
   ```

6. Start worker(s) in another terminal:

   ```bash
   npm run worker
   # worker script starts workers that consume BullMQ queues
   ```

7. Test API:

   ```
   GET http://localhost:3000/api/jobs?title=backend&location=Nairobi
   ```

---

## Core modules explained

### `src/services/apify.service.js`

* Uses `apify-client` to start actor runs, wait or subscribe via webhook, and fetch dataset results.
* Should implement `startActor(input)` (returns runId) and `getDataset(runId)`.

### `src/services/remotive.service.js`

* Example of integrating a public API (no auth). Returns normalized jobs.

### `src/services/customScraper.service.js`

* A wrapper for custom Playwright/Puppeteer scrapers. Runs in background worker processes.

### `src/services/aggregator.service.js`

* Orchestrates multiple sources:

  * Calls registered sources in parallel (with concurrency limit)
  * Normalizes results using `utils/normalizer.js`
  * Deduplicates using `source + external_id`
  * Stores into DB through repository layer

### `src/repositories/job.repository.js`

* Responsible only for DB ops (upsert job, fetch list with filters, get by id). Uses Prisma client.

---

## API design & endpoints (examples)

All responses should be JSON and follow the format:

```json
{
  "ok": true,
  "meta": { "count": 123, "page": 1, "limit": 20 },
  "data": [...]
}
```

### Public endpoints

* `GET /api/jobs` — list jobs (filters, sort, pagination)

  * Query params: `title`, `location`, `company`, `remote=true`, `source=APIFY`, `tag=javascript`, `posted_after=2025-01-01`, `page`, `limit`, `sort=posted_at:desc`
* `GET /api/jobs/:id` — single job
* `GET /api/sources` — list available sources

### Admin / protected endpoints

* `POST /api/scrape` — trigger a new scraping run (body: `{ source: "apify", title, location }`) — only allowed for authorized users / server key
* `GET /api/scrape/:runId` — status & results
* `POST /api/sources` — register new source (admin-only)

### Example: `/api/jobs` response

```json
{
  "ok": true,
  "meta": { "count": 2, "page": 1, "limit": 20 },
  "data": [
    {
      "id": "uuid",
      "title": "Backend Developer",
      "company": "Acme Ltd",
      "location": "Nairobi, Kenya",
      "salary": null,
      "is_remote": false,
      "source": "APIFY",
      "url": "https://...",
      "posted_at": "2025-09-20T10:00:00Z"
    }
  ]
}
```

---

## Filtering, pagination, indexing & query examples

### Pagination

* Use `page` & `limit`, or cursor-based pagination for large result sets.
* Example cursor pattern: return `nextCursor` tied to `posted_at || id`.

### SQL Indexing

* Index fields used in queries: `CREATE INDEX idx_jobs_title ON jobs USING gin (to_tsvector('english', title));` (for full text)
* Index `location`, `posted_at`, `source`.

### Example Prisma query (filtered)

```js
const where = {};
if (title) where.title = { contains: title, mode: 'insensitive' };
if (location) where.location = { contains: location, mode: 'insensitive' };
if (is_remote !== undefined) where.is_remote = is_remote;

const jobs = await prisma.job.findMany({
  where,
  skip: (page - 1) * limit,
  take: limit,
  orderBy: { posted_at: 'desc' },
});
```

---

## Scraper integrations & patterns

### 1. **Adapter pattern**

Each source implements the same interface:

```js
// sourceService.fetch(params) -> returns [{title, company, description, url, external_id, source, posted_at}]
```

This allows aggregator to treat all sources the same.

### 2. **Apify actor pattern**

* Use `apify-client` to start actor runs.
* For blocking calls: use `.call()` with `waitSecs` for short runs.
* For long runs: start actor asynchronously, store `runId` in `ScrapeRun` table, rely on webhooks or poll to fetch dataset later.
* Respect actor renting / cost restrictions.

### 3. **Custom Playwright scrapers**

* Run heavy browser scrapers in dedicated worker containers.
* Use headless browsers + proxy rotation (residential proxies) if necessary.

### 4. **Deduplication**

* Use `source + external_id` unique constraint to avoid duplicates.
* Optionally a fuzzy dedupe step for similar postings (Levenshtein on title+company).

---

## Queueing, scheduling & async patterns

* **BullMQ (Redis)** for job queue:

  * `scrape.queue.add('scrape:apify', payload, { attempts: 3, backoff: { type: 'exponential', delay: 1000 } })`
  * Workers process tasks, save results to DB, emit events.

* **Schedulers**:

  * Use cron (BullMQ repeatable jobs) or external scheduler (Temporal, AWS EventBridge).
  * Example: schedule Remotive fetch every 15 minutes; LinkedIn scrapes daily.

* **Idempotency**:

  * Ensure job runs are idempotent: store runId and check before inserting.

---

## Security hardening checklist

1. **Secrets**:

   * Store secrets in environment variables or a secret manager (HashiCorp Vault / Supabase secrets).
   * Rotate API tokens (Apify, Redis, Supabase) regularly.

2. **Network & DB**:

   * Use SSL/TLS for DB connections (`?sslmode=require`).
   * Use least-privilege DB user for application; Admin user only for migrations.

3. **Authentication & Authorization**:

   * Use JWT for API auth or Supabase Auth.
   * Protect admin endpoints with API keys or RBAC.
   * Enforce HTTPS and HSTS.

4. **Input validation & sanitization**:

   * Validate all incoming requests with Zod/Joi.
   * Sanitize HTML in job descriptions to avoid XSS (e.g., `sanitize-html`).

5. **Rate limiting & brute force**:

   * Use `express-rate-limit` per IP for public endpoints.
   * Throttle heavy endpoints like `/api/scrape`.

6. **Web security headers**:

   * Use `helmet()` to set secure headers (CSP, X-Frame-Options, etc.).
   * Limit CORS to known frontends.

7. **DB safety**:

   * Use Prisma parameterized queries (prevents SQL injection).
   * Escape/free-text full-text search safely.

8. **Monitoring & alerts**:

   * Integrate Sentry for error reporting.
   * Alert on repeated 5xxs, high queue lengths, or scraping failures.

---

## Performance & scalability

* **Horizontal scale**: make server stateless; scale behind load balancer (multiple replicas).
* **Connection pooling**: use Prisma DB pool settings. In serverless, use connection pooling proxy (PgBouncer) or Supabase built-in pooling.
* **Caching**: Redis caching for frequent queries & filter results (cache key = query parameters hash).
* **Batching**: batch DB writes (upserts) after scraping to reduce transactions.
* **Rate control**: limit concurrent scraper tasks to avoid bursting costs or being blocked.
* **Queue workers**: horizontally scale workers for scraping tasks.

---

## Observability: logging, metrics, error tracking

* **Logging**: structured logs (JSON) with `pino` or `winston`. Include request id, user id, runId.
* **Tracing**: OpenTelemetry for tracing requests and async tasks.
* **Metrics**: Prometheus metrics (requests, job counts, queue sizes, scrape durations).
* **Error tracking**: Sentry (capture exceptions, performance traces).
* **Dashboards**: Grafana for metrics + Supabase / Postgres monitoring.

---

## Testing strategy

* **Unit tests**: Jest for services & utils (mock Prisma & external APIs).
* **Integration tests**: run against local Postgres (Docker) and Redis. Use test DB migrations.
* **E2E tests**: use Playwright to test API flows or test front-to-back integration.
* **Contract tests**: ensure scraper outputs match aggregator expectations.
* **CI**: run tests on each PR (GitHub Actions).

---

## CI / CD & deployment

### CI (GitHub Actions)

* Lint → Test → Build → Docker image build → push to registry
* Run migrations in controlled manner (apply only from main branch or via manual workflow)

### CD

* **Docker** container and deploy to:

  * Railway / Render / Fly / Heroku (simple)
  * AWS ECS / Fargate or EKS for production scale
  * Vercel (serverless, limited for long-running workers)
* Use **managed Redis** (Upstash, Redis Cloud) for queues.
* Use **Supabase** for DB hosting; enable backups and read replicas for scale.

### Example `Dockerfile`

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --production
COPY . .
RUN npx prisma generate
CMD ["node", "src/server.js"]
```

---

## Roadmap & next steps

Short-term:

* Add Remotive & one more free job API.
* Wire up Supabase DB & Prisma migrations.
* Implement queue worker & background scraping.
* Add caching for `/api/jobs`.

Medium-term:

* Build own scrapers (Playwright) with proxy rotation.
* Add user accounts, saved jobs, alerts.
* Implement full-text search (Postgres tsvector), suggestions, and faceted filters.

Long-term:

* Add AI microservice for recommendations and job summarization.
* Move to microservices (scrapers as separate deployables).
* Add multi-tenant support (if required).

---

## Contributing guide & notes for handover

* **Branching**: `main` (protected), feature branches named `feat/<what>`.
* **PR process**: Code review, at least one reviewer, pass tests and linting.
* **Local dev**: Start with `docker-compose up` to have Postgres & Redis.
* **Documentation**: Update `README` and add API docs (Swagger/OpenAPI).
* **Secrets**: Never commit `.env`. Use `.env.example` for required variables.
* **Contacts**: Add contacts for owner(s): Kenneth Kariuki — backend lead.

---

## Quick start snippets

**server.js (minimal skeleton)**

```js
require('dotenv').config();
const app = require('./src/app');
const { initQueues } = require('./src/queue/jobs.queue');

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  console.log(`Server listening on ${PORT}`);
  await initQueues();
});
```

**src/app.js (middleware setup)**

```js
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const jobsRouter = require('./routes/jobs.route');

const app = express();
app.use(helmet());
app.use(express.json({ limit: '1mb' }));
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));

const limiter = rateLimit({
  windowMs: +process.env.RATE_LIMIT_WINDOW_MS || 60000,
  max: +process.env.RATE_LIMIT_MAX || 200
});
app.use(limiter);

app.use('/api/jobs', jobsRouter);

// global error handler
app.use(require('./middleware/errorHandler'));

module.exports = app;
```

---

## Final notes for the person taking over

* Start by setting up Supabase and adding `DATABASE_URL` to `.env`. Use a dedicated DB user.
* Run Prisma migrations and inspect the `prisma/migrations` folder.
* Start Redis (or use managed service), set `REDIS_URL`.
* Fill `APIFY_TOKEN` only if you plan to use Apify actors (remember renting/cost).
* Run `npm run dev` and `npm run worker` — check logs.
* Use Postman or Swagger to exercise endpoints and confirm results.

---

If you’d like, I can:

* Generate a **Swagger/OpenAPI** spec for the endpoints above.
* Produce `prisma/schema.prisma` fully filled and a sample migration.
* Provide a **GitHub Actions** workflow for CI/CD and a `docker-compose.yml` for local dev (Postgres + Redis + app).
* Create a short **handover checklist** for the team to follow when rotating responsibilities.

Which of the above would you like me to generate next?
