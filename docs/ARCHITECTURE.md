# Task Management API — Architecture

**Status:** Approved v2.2 — Enhanced dashboard and durable subtasks
**Date:** 2026-12-16 (v1.1 dashboard update 2026-11-22)
**Scope:** Single-user local HTTP API with a same-origin React dashboard
**Related documents:** [`SPEC.md`](./SPEC.md), [`PLAN.md`](./PLAN.md), [`ACCEPTANCE.md`](./ACCEPTANCE.md)

---

## 1. Context and constraints

The system is a local, single-process HTTP API backed by PostgreSQL 17 via Docker
Compose, plus a separate React dashboard that consumes the API from the same origin. It
has no authentication, no external services,
and no multi-instance coordination. The architecture is optimized for correctness,
explainability, and low operational overhead, not for horizontal scale.

Hard constraints from the approved specification:

- Node.js 24 LTS.
- TypeScript with strict settings.
- PostgreSQL 17 is the only database; Docker Compose runs it locally; tests use an
  isolated schema per test (NFR-10, D2).
- One task list per instance; no owner or tenant column.
- Statuses are only `todo` and `completed`; completion is terminal.
- No ORM, no CORS, and no background workers.
- Default network bind is `127.0.0.1`.
- The dashboard is a static React SPA served separately and proxied to the API; it is
  never bundled into the Express process.
- The API communicates with PostgreSQL through an explicit `pg` connection pool; no
  native drivers or ORM are used.

---

## 2. Architecture overview

```text
┌──────────────────────────────┐      ┌──────────────────────────────┐
│ Browser: React dashboard     │      │ HTTP client (curl, script)   │
│ dashboard/ (Vite SPA)        │      │                              │
└──────────────┬───────────────┘      └──────────────┬───────────────┘
               │ same-origin /api, /healthz          │ direct HTTP
               │ (Vite or reverse-proxy forward)     │
               └──────────────────┬──────────────────┘
                                  ▼
┌─────────────────────────────────────────────────────────────┐
│ Express app (src/app.ts)                                    │
│                                                             │
│  request logger / request ID                                │
│        │                                                    │
│        ▼                                                    │
│  routes (HTTP only)                                         │
│        │                                                    │
│        ▼                                                    │
│  Zod schemas (body, params, query)                          │
│        │                                                    │
│        ▼                                                    │
│  services (task rules)                                      │
│        │                                                    │
│        ▼                                                    │
│  TaskRepository interface                                   │
│        │                                                    │
│        ▼                                                    │
│  PostgresTaskRepository (SQL, transactions, row mapping)    │
│        │                                                    │
│        ▼                                                    │
│  pg Pool  ──►  PostgreSQL 17 (Docker Compose, port 5433)    │
│                                                             │
│  error middleware (single response envelope)                │
└─────────────────────────────────────────────────────────────┘

src/server.ts
  config → open DB → run migrations → create repository
  → build app → listen → graceful shutdown
```

Key structural decisions:

- **App/server split.** `app.ts` builds an Express app from injected dependencies and
  never binds a port. `server.ts` owns process concerns. Tests import `app.ts` only.
- **Dependency injection.** The app receives a `TaskRepository` and a health-check
  function. No module-level database singleton exists, so tests can create isolated
  in-memory databases.
- **Layer boundaries.** Routes know HTTP; services know task rules; the repository knows
  SQL. No Express types cross into services or the repository.
- **One error path.** A single error middleware converts validation, domain, HTTP parser,
  and PostgreSQL failures into the response envelope.
- **Separate clients, one contract.** The API is the only writer of task data. The
  dashboard is a static React SPA that uses the documented `/api/v1` endpoints and never
  opens PostgreSQL. It is a client, not a second server or a second backend.
- **Same-origin by proxy.** The API sends no CORS headers. Vite forwards `/api` and
  `/healthz` in development and preview, and a production deployment must do the same at
  its reverse proxy. Express serves no HTML and no dashboard assets.

---

## 3. Technology stack

| Concern | Choice | Rationale |
| --- | --- | --- |
| Runtime | Node.js 24 LTS | LTS support window; modern ESM support; `pg` driver available |
| Language | TypeScript, ESM | Static contracts and safer refactors |
| HTTP framework | Express 5 | Familiar, small, promise-aware error propagation |
| Validation | Zod | Runtime validation plus inferred TypeScript types |
| Logging | pino + pino-http | Structured JSON, low overhead |
| Database | PostgreSQL 17 via `pg` connection pool | Robust, server-backed, supports advisory locks and transactional migrations; Docker Compose for local dev |
| Tests | Vitest + Supertest | Fast unit/integration tests with isolated per-schema PostgreSQL databases |
| Dashboard | React 19 + Vite | Small SPA with fast dev server, proxy support, and static output |
| Dashboard tests | Vitest + Testing Library + jsdom | Component behavior against a mocked `fetch`, no live API |
| Dev runner | tsx | Direct TypeScript execution with watch mode |
| Build | tsc; Vite for the dashboard | Plain JavaScript in `dist/`; static dashboard bundle |
| Lint/format | ESLint + Prettier | Consistent style and static checks |
| Package manager | npm | Committed `package-lock.json` |

### 3.1 Why PostgreSQL 17

- Runs as a separate service via Docker Compose; no native compilation or install-time
  toolchain in the API process.
- The `pg` driver provides an asynchronous connection pool; the API process does not
  block on database operations.
- Supports `RETURNING`, `CHECK`, advisory locks (`pg_advisory_lock`), `schema_migrations`
  table, and transactional migrations, which the design uses.
- Verified during design on Node 24 LTS with PostgreSQL 17 Alpine.

Trade-off: PostgreSQL requires a running database server (Docker Compose) and network
addressability via Docker Compose. The repository interface is async-first and
explicitly SQL-based, keeping the API process lightweight and test isolation deterministic.

### 3.2 Why no ORM

The schema is one table with a handful of queries. Explicit SQL keeps the idempotent
completion update, wildcard escaping, and count/page behavior visible. An ORM would add
code generation and hidden query behavior without removing meaningful complexity.

### 3.3 Why Express 5

Express 5 propagates rejected promises from async handlers to error middleware, so the
API can use async route handlers without a wrapper. The framework surface is small and
well understood. No CORS, static files, sessions, or view engine is configured.

### 3.4 Why a separate React SPA

The dashboard lives in `dashboard/` and builds to static files. Keeping it out of the API
process preserves the single-purpose backend, keeps API tests independent of UI tooling,
and avoids adding Express static serving or a template engine. React 19 and Vite provide
a small component model and a fast development loop without a UI framework or design
system. The cost is a second install, a second verification command, and a deployment
step that serves static assets and proxies `/api` and `/healthz`.

CORS remains disabled deliberately. Same-origin proxying is simpler to reason about and
does not widen the API’s network exposure. A deployment that cannot proxy must add CORS
at a reverse proxy and update `SPEC.md`; that is not part of v1.3.

---

## 4. Component responsibilities

| Component | Responsibility | Must not |
| --- | --- | --- |
| `src/config.ts` | Read and validate environment once; export typed config | Read `process.env` elsewhere |
| `src/app.ts` | Build Express app, attach middleware/routes, inject dependencies | Open a port or a database |
| `src/server.ts` | Load config, open DB, migrate, create repo, listen, shut down | Contain business rules |
| `src/routes/tasks.ts` | Parse HTTP input, call services, set status codes/headers | Contain SQL or business rules |
| `src/routes/health.ts` | Expose `/healthz` using injected health check | Import the database directly |
| `src/schemas/task.ts` | Create/update body schemas, UUID schema, code-point rules | Touch storage |
| `src/schemas/list-tasks.ts` | Query-string schema with defaults and strict keys | Read raw `req.query` elsewhere |
| `src/services/tasks.ts` | Create IDs/timestamps, call repository, translate absence to not-found | Use Express or SQL |
| `src/repositories/task-repository.ts` | Storage-agnostic interface used by services | Leak SQL types |
| `src/db/connection.ts` | Open the PostgreSQL pool, configure pool settings | Implement task queries |
| `src/db/migrations.ts` | Forward-only schema migrations via `schema_migrations` + `pg_advisory_lock` | Depend on HTTP |
| `src/db/postgres-task-repository.ts` | SQL, transactions, search, pagination, idempotent completion | Return HTTP errors |
| `src/db/row-mapper.ts` | Map snake_case rows to domain `Task` objects | Expose storage fields |
| `src/middleware/request-logger.ts` | Assign/propagate request ID, emit request logs | Log body, title, description, or `q` |
| `src/middleware/error-handler.ts` | Convert errors to the standard envelope and status | Leak stack traces or SQL |
| `src/errors.ts` | `AppError` and stable error codes | Contain transport-specific data |
| `dashboard/src/App.tsx` | Dashboard state, filters, mutations, dialogs, composition | Read PostgreSQL or bypass the API |
| `dashboard/src/api/client.ts` | Typed `/api/v1` calls, query building, error-envelope parsing | Invent endpoints or cache task content |
| `dashboard/src/components/` | Accessible presentational UI: header, toolbar, list, rows, modals, toasts | Own server state or fetch directly |
| `dashboard/src/hooks/` | Fetch lifecycle, debounce, counts, health, toasts | Contain domain rules beyond presentation |

---

## 5. Project structure

```text
task-management-api/
├── AGENTS.md
├── README.md
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.build.json
├── eslint.config.js
├── .prettierrc
├── .nvmrc
├── .gitignore
├── .env.example
├── docs/
│   ├── SPEC.md
│   ├── ARCHITECTURE.md
│   ├── PLAN.md
│   ├── ACCEPTANCE.md
│   └── dashboard.png
├── dashboard/
│   ├── README.md
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.ts
│   ├── tsconfig.json
│   ├── eslint.config.js
│   ├── public/
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── styles.css
│       ├── api/          # typed client, types, error mapping
│       ├── components/   # header, stats, toolbar, list, dialogs, toasts
│       ├── hooks/        # tasks, counts, health, debounce, toasts
│       ├── lib/          # formatting and form validation
│       └── test/         # fixtures and jsdom setup
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── config.ts
│   ├── errors.ts
│   ├── db/
│   │   ├── connection.ts
│   │   ├── migrations.ts
│   │   ├── row-mapper.ts
│   │   └── postgres-task-repository.ts
│   ├── routes/
│   │   ├── tasks.ts
│   │   └── health.ts
│   ├── schemas/
│   │   ├── task.ts
│   │   └── list-tasks.ts
│   ├── services/
│   │   └── tasks.ts
│   ├── repositories/
│   │   └── task-repository.ts
│   └── middleware/
│       ├── error-handler.ts
│       └── request-logger.ts
├── tests/
│   ├── unit/
│   │   ├── services/
│   │   └── db/
│   └── integration/
│       ├── tasks.test.ts
│       └── persistence.test.ts
├── dist/                  # API build output; gitignored
```

`dashboard/dist/` and `dashboard/coverage/` are also generated and gitignored. The
dashboard has its own `package.json`, lockfile, TypeScript config, ESLint config, and
Vite config; it does not share the API’s build.

Conventions:

- ESM with `"type": "module"`.
- `module` and `moduleResolution` set to `NodeNext` for the API; relative imports use
  `.js` suffixes.
- `strict` and `noUncheckedIndexedAccess` enabled.
- `tsconfig.build.json` excludes tests and emits to `dist/`.
- The dashboard uses Vite’s bundler resolution and JSX, with its own strict
  `tsconfig.json`; it imports without `.js` suffixes.
- No application logic in `index.ts`-style entrypoints; `server.ts` is the process entry.
- The dashboard never imports from `src/`; the HTTP contract is the only boundary.

---

## 6. Request lifecycle

1. **Request ID.** Read `X-Request-Id` if present; otherwise generate a UUID. Echo it in
   the response header and attach it to the request-scoped logger.
2. **Body parsing.** `express.json({ limit: "100kb", strict: true })`.
3. **Content-type check.** `POST` and `PATCH` with a body require
   `application/json`; otherwise `415 UNSUPPORTED_MEDIA_TYPE`. Bodyless actions
   such as completion are exempt.
4. **Route matching.** Unknown paths reach the 404 handler and return `NOT_FOUND`.
5. **Validation.** Zod parses params, body, and query with strict object schemas.
6. **Service call.** The service generates IDs/timestamps, invokes the repository, and
   maps missing rows to `NotFound`.
7. **Response.** Success bodies are plain JSON; create sets `Location`; delete returns
   `204`.
8. **Error handling.** Any thrown error reaches the single error middleware, which maps
   it to the envelope and logs server-side detail.

Express 5 forwards rejected promises from async handlers automatically.

---

## 7. Data storage design

### 7.1 Schema

Version 1 migration (PostgreSQL):

```sql
CREATE TABLE tasks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title        TEXT NOT NULL
               CHECK (length(trim(title)) > 0 AND length(title) <= 200),
  description  TEXT NOT NULL DEFAULT ''
               CHECK (length(description) <= 2000),
  search_title       TEXT NOT NULL,
  search_description TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'todo'
               CHECK (status IN ('todo', 'completed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);

CREATE INDEX idx_tasks_created_at
  ON tasks (created_at DESC, id DESC);

CREATE INDEX idx_tasks_status_created_at
  ON tasks (status, created_at DESC, id DESC);
```

Column notes:

- `id`: UUID v4 generated by `gen_random_uuid()`.
- `title`: trimmed by the service; the `trim()` check is defense in depth; the service
  trims all whitespace.
- `description`: stored as supplied; omitted becomes `""`.
- `search_title` and `search_description`: derived, normalized, never exposed. See §7.6.
- `status`: constrained to two values.
- `created_at` / `updated_at`: ISO 8601 UTC timestamps with milliseconds; stored as
  `TIMESTAMPTZ` with `DEFAULT now()`.
- `completed_at`: `NULL` for `todo`; non-null for `completed`, enforced by a `CHECK`.

### 7.2 Indexes

- `(created_at DESC, id DESC)` supports the default unfiltered list and its tie-break.
- `(status, created_at DESC, id DESC)` supports filtered lists.
- Sorting by `updated_at` or `title` performs a scan and sort. At the 10,000-task target
  this is acceptable; adding more indexes would slow writes for little benefit.
- No index accelerates leading-wildcard search. A full scan over 10,000 short rows is
  cheap; FTS5 is deferred.

### 7.3 Connection pool

```ts
import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});
```

- One `Pool` instance exists per process. It is opened in `server.ts`, passed to the
  repository, and closed during shutdown.
- The pool uses `statement_timeout` and `idle_timeout` for safety; `connection_timeout`
  is configured per environment.
- No `PRAGMA` settings are needed; PostgreSQL defaults are used.
- `:memory:` is not available with PostgreSQL; every test gets its own isolated schema (see §7.7).

### 7.4 Migrations

- Schema version is stored in a `schema_migrations` table.
- Migrations are an ordered array of `{ version, sql }`, applied forward only.
- Each migration runs inside `BEGIN; SELECT pg_advisory_lock($1); ... COMMIT`; the
  version insert is committed in the same transaction. A failure rolls back.
- Startup fails with a clear message if the migration version is newer than the code's
  latest migration.
- No down migrations in v1.
- Migration 1 creates the table and both indexes.
- Every test creates and drops an isolated schema; no test shares DB state (NFR-10, D2).

### 7.5 Repository contract

```ts
export type TaskStatus = "todo" | "completed";

export interface Task {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface CreateTaskRecord {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskContentPatch {
  title?: string;
  description?: string;
}

export interface TaskListQuery {
  q?: string;
  status?: TaskStatus;
  page: number;
  limit: number;
  sort: "createdAt" | "updatedAt" | "title";
  order: "asc" | "desc";
}

export interface TaskRepository {
  create(input: CreateTaskRecord): Promise<Task>;
  findById(id: string): Promise<Task | null>;
  list(query: TaskListQuery): Promise<{ items: Task[]; total: number }>;
  updateContent(
    id: string,
    patch: TaskContentPatch,
    now: string,
  ): Promise<Task | null>;
  delete(id: string): Promise<boolean>;
  complete(id: string, completedAt: string): Promise<Task | null>;
}
```

The interface is async because `pg` queries are asynchronous. This keeps services and
tests independent of the driver and leaves room for connection pooling later.

### 7.6 Search text and normalization

PostgreSQL's `ILIKE` folds ASCII only. To make case-insensitive matching work for
non-ASCII case pairs, the repository stores two derived columns (`search_title`,
`search_description`):

```ts
const normalizeForSearch = (value: string) =>
  value.normalize("NFC").toLowerCase();

const makeSearchText = (value: string) => normalizeForSearch(value);

const escapeLike = (value: string) =>
  value.replace(/[\\%_]/g, (character) => `\\${character}`);

const pattern = `%${escapeLike(normalizeForSearch(q))}%`;
```

- `search_title` and `search_description` are recomputed on create and whenever title or description changes.
- They are never returned by the API.
- `%`, `_`, and `\` in user input are escaped and matched literally.
- `q` is trimmed by the service; empty values skip the search clause.
- Matching is case-insensitive but not accent-insensitive. `cafe` does not match `café`.
- Because both sides are normalized in JavaScript, `CAFÉ` matches `café` even though
  PostgreSQL itself only folds ASCII.

### 7.7 Query patterns

**Create**

```sql
INSERT INTO tasks
  (id, title, description, search_text, status, created_at, updated_at, completed_at)
VALUES (?, ?, ?, ?, 'todo', ?, ?, NULL)
RETURNING *;
```

**Find**

```sql
SELECT * FROM tasks WHERE id = ?;
```

**List**

Dynamic, parameterized `WHERE`; allowlisted sort column; `LIMIT/OFFSET`:

```ts
const where: string[] = [];
const params: unknown[] = [];

if (status) {
  where.push("status = ?");
  params.push(status);
}
if (q) {
  where.push("search_text LIKE ? ESCAPE '\\'");
  params.push(pattern);
}

const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
const total = await pool
  .query(`SELECT COUNT(*) AS total FROM tasks ${whereSql}`, params)
  .then((r) => r.rows[0].total);

const rows = await pool
  .query(`
    SELECT * FROM tasks
    ${whereSql}
    ORDER BY ${sortColumn} ${direction}, id ${direction}
    LIMIT ? OFFSET ?
  `, params.concat(limit, (page - 1) * limit));
```

- `sortColumn` comes from a fixed map:
  `createdAt → created_at`, `updatedAt → updated_at`,
  `title → title COLLATE NOCASE`.
- `direction` is only `ASC` or `DESC`.
- `id` is the tie-breaker in the same direction as the requested order.
- `total` uses the same filters as the page query.

**Update**

Read, merge, and write inside `BEGIN IMMEDIATE`:

1. Select the current row.
2. Apply only supplied title, description, priority, or dueAt.
3. Recompute `search_text`.
4. `UPDATE tasks SET title=?, description=?, search_text=?, updated_at=? WHERE id=? RETURNING *`.
5. Commit; return the mapped task or `null`.

The transaction prevents a concurrent writer from changing the row between read and
write. Within the single-process target, it also documents intent.

**Delete**

```sql
DELETE FROM tasks WHERE id = ?;
```

`changes === 1` means a row was deleted; otherwise the service returns not found.

**Complete**

One atomic, idempotent statement:

```sql
UPDATE tasks
SET status = 'completed',
    completed_at = COALESCE(completed_at, ?),
    updated_at = CASE WHEN status = 'todo' THEN ? ELSE updated_at END
WHERE id = ?
RETURNING *;
```

- PostgreSQL evaluates `SET` expressions against the old row.
- The first call sets `completed_at` and `updated_at`.
- Repeat calls preserve both values, so the operation is idempotent.
- No read-modify-write sequence is needed, so the operation is atomic.

### 7.8 Transactions and concurrency

- One writer process; PostgreSQL permits readers during writes via MVCC.
- `updateContent` uses `BEGIN IMMEDIATE` with `SELECT pg_advisory_lock($1)` for its
  read-modify-write.
- `create`, `delete`, and `complete` are single statements.
- Concurrent edits are last-write-wins. There is no version column or ETag in v1.
- All errors are logged internally and returned with stable codes; no PostgreSQL-specific
  error codes.
- `pg_advisory_lock` serializes migration startup; each migration is transactional.

### 7.9 Row mapping

- Rows use snake_case (PostgreSQL default); the API uses camelCase.
- `row-mapper.ts` converts fields explicitly:
  `created_at → createdAt`, `updated_at → updatedAt`, `completed_at → completedAt`.
- `status` is validated as `todo` or `completed` before being cast.
- `search_text` is dropped during mapping.
- Timestamps remain strings; no `Date` objects cross the repository boundary.

### 7.10 Error mapping

| Source | Mapping |
| --- | --- |
| Zod validation | `400 VALIDATION_ERROR` with `details` |
| Malformed JSON body | `400 VALIDATION_ERROR` |
| Body over 100 KB | `413 PAYLOAD_TOO_LARGE` |
| Wrong content type on a write body | `415 UNSUPPORTED_MEDIA_TYPE` |
| Unknown route | `404 NOT_FOUND` |
| Missing task | `404 NOT_FOUND` |
| PostgreSQL connection, shutdown, or capacity failure | `503 STORAGE_UNAVAILABLE` |
| Any other error | `500 INTERNAL_ERROR` |

The error middleware is the only place that writes error responses. It logs the full
server-side error with the request ID, then emits the sanitized envelope.

### 7.11 Lifecycle and permissions

Startup sequence in `server.ts`:

1. Load and validate configuration.
2. Open the PostgreSQL connection pool.
3. Ensure `schema_migrations` table exists and acquire `pg_advisory_lock`.
4. Run pending migrations.
5. Build the repository and app.
6. Listen on `HOST:PORT`.
7. Register `SIGINT` and `SIGTERM` handlers.

Shutdown sequence:

1. Stop accepting new connections (`server.close`).
2. Wait briefly for in-flight requests, then force-close if necessary.
3. Close the PostgreSQL pool.
4. Exit with a non-zero code only on failure.

---

---

## 8. API layer design

### 8.1 Validation

- Every body, param, and query object is parsed by a strict Zod schema.
- Unknown keys are rejected, not stripped.
- UUID params are validated before the service is called.
- Length limits are enforced with a helper based on `Array.from(value).length`, matching
  PostgreSQL's character count.
- `title` is trimmed before validation; `description` is stored as supplied.
- `PATCH` requires at least one of title, description, priority, or dueAt.
- Query parsing applies defaults before the service call:
  `page=1`, `limit=20`, `sort=createdAt`, `order=desc`.
- Repeated `status` parameters arrive as arrays and fail the string schema, producing
  `400`.

### 8.2 Services

`tasks.ts` contains small, framework-free functions:

- `createTask(input)`: generate UUID and timestamps; call repository.
- `getTask(id)`: call repository; throw `NotFound` when absent.
- `listTasks(query)`: call repository; return the page.
- `updateTask(id, patch)`: call repository; throw `NotFound` when absent.
- `deleteTask(id)`: call repository; throw `NotFound` when false.
- `completeTask(id)`: call repository; throw `NotFound` when absent.

Services do not know about Express, status codes, or SQL. They throw `AppError` values
with stable codes; middleware maps those to HTTP.

### 8.3 Routes

- `POST /tasks` → `201`, `Location`, task body.
- `GET /tasks` → `200`, page envelope.
- `GET /tasks/:id` → `200`, task body.
- `PATCH /tasks/:id` → `200`, task body.
- `DELETE /tasks/:id` → `204`, no body.
- `POST /tasks/:id/complete` → `200`, task body.
- `GET /healthz` → `200` or `503`.

Routes parse input, call one service function, and send the result. No branching on
business rules.

### 8.4 HTTP details

- `express.json({ limit: "100kb", strict: true })` rejects oversized or non-object JSON.
- A content-type guard runs before body validation for `POST`/`PATCH` when a body
  is present; bodyless actions skip it.
- `X-Request-Id` is echoed or generated.
- Responses use `application/json; charset=utf-8`, except NDJSON export.
- `204` responses have no body.
- No CORS headers, cookies, sessions, or auth middleware.
- Unknown methods on known paths fall through to the 404 handler; `405` is not used.

---

## 9. Configuration

`src/config.ts` is the only module that reads `process.env`. It validates with Zod and
exports a frozen typed object.

| Variable | Default | Rules |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `3000` | Integer 1–65535 |
| `HOST` | `127.0.0.1` | Non-empty string |
| `DATABASE_URL` | `postgres://task:task@127.0.0.1:5433/task_management` | Postgres connection string |
| `DATABASE_SSL` | `false` | `true` or `false`; enables SSL for the PostgreSQL connection |
| `DATABASE_POOL_MAX` | `10` | Integer 1–100; maximum connections in the pool |
| `LOG_LEVEL` | `info` | pino level |
| `RATE_LIMIT_ENABLED` | `true` | Enable per-IP API limits |
| `RATE_LIMIT_MAX` | `600` | Integer 1–1,000,000 |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Integer 1–86,400,000 |

Behavior:

- Invalid values fail startup with a clear message.
- Any non-loopback `HOST` logs a prominent warning that the API has no authentication.
- `DATABASE_URL` points to the PostgreSQL database; tests use isolated schemas.
- No secrets are required, so `.env` is optional.
- `.env.example` documents the variables but is not required to run.
- Relative database paths resolve from the process working directory.

---

## 10. Observability

- pino emits one-line JSON logs.
- Every request has a request ID from `X-Request-Id` or a generated UUID.
- Request log fields: `requestId`, `method`, `path`, `status`, `durationMs`.
- The query string is not logged because it may contain user-entered search text.
- Titles, descriptions, and task bodies are never logged.
- Error logs include the request ID, error code, and stack; the response does not.
- Startup logs include version, host, port, and database path (not secrets).
- Shutdown logs record signal and close status.
- `/healthz` performs `SELECT 1`; failure returns `503` and logs the request ID.

---

## 11. Security

### 11.1 Threat model

The intended deployment is a trusted local machine. The API has no authentication, so
anyone who can reach the port can read and mutate all tasks. The design reduces exposure
but does not make public deployment safe.

Controls:

- Bind `127.0.0.1` by default; warn on any non-loopback host.
- PostgreSQL manages storage permissions; no file-level setup is required.
- Cap JSON bodies at 100 KB and `q` at 200 code points. NDJSON import has the
  bounded staging limits documented in §19.
- Use parameterized SQL for all values.
- Allowlist sort columns and directions; never interpolate user input into SQL structure.
- Reject unknown fields and query parameters.
- Do not log task content or search terms.
- Return generic `500` responses; log details server-side.
- Do not enable CORS or serve HTML.
- Serve the dashboard as a separate same-origin client behind a proxy; the API adds no
  CORS headers and no static-file route.
- Do not persist task content in browser storage, cookies, or the URL.
- Do not commit `.env`, database files, or WAL side files.

If the API must be exposed beyond localhost, add at minimum authentication, TLS
termination, rate limiting, and request-size limits at a reverse proxy. Those are not v1
features.

### 11.2 SQL injection

All values are bound parameters. The only dynamically built SQL fragments are:

- `WHERE` clause selection from fixed strings;
- `ORDER BY` column and direction from fixed allowlists.

No user-provided identifier reaches SQL text.

### 11.3 Data privacy

Task content stays in the PostgreSQL database. Logs intentionally exclude it. The database
is accessible only through the configured connection.

---

## 12. Performance and scale

Target: 10,000 tasks, 10 requests/second, single process.

- PostgreSQL queries are asynchronous via the `pg` pool. At this scale, queries are
  sub-millisecond to low-millisecond, and the target throughput is far below saturation.
- Default and status-filtered lists use indexes.
- List requests execute two queries: `COUNT(*)` and the page select. Both use the same
  filters.
- Search uses a leading-wildcard `LIKE`, which scans the table. At 10,000 short rows this
  is acceptable; FTS5 is deferred.
- Sorting by `updated_at` or `title` scans and sorts; acceptable at the target.
- `limit` is capped at 100 to bound response size.
- MVCC allows readers during writes; the single-process target keeps concurrency simple.
- `synchronous=FULL` trades some write latency for durability.
- A manual benchmark with seeded data is part of release verification, but performance
  thresholds are not enforced as flaky CI gates.

Deferred performance work: ranked full-text search and additional indexes justified
by future workload measurements.

---

## 13. Testing strategy

### 13.1 Test layers

| Layer | Scope | Technique |
| --- | --- | --- |
| Unit: schemas | Validation, defaults, strictness, code-point limits | Direct Zod parsing |
| Unit: services | ID/timestamp creation, not-found translation | Fake `TaskRepository` |
| Unit: repository | SQL behavior, search escaping, pagination, idempotency | Real PostgreSQL isolated schema |
| Unit: migrations | Versioning, idempotency, newer-version failure | Isolated PostgreSQL schema |
| Unit: error mapper | Validation, busy/locked, unknown errors | Direct mapper calls |
| Integration | Full HTTP behavior via Supertest | App with isolated PostgreSQL schema |
| Persistence | Survives close/reopen | Temporary PostgreSQL schema |
| Dashboard unit | API client, error parsing, formatting, form validation | Mocked `fetch`; pure functions |
| Dashboard component | Loading, search, filter, sort, pagination, CRUD, dialogs, errors | Testing Library + jsdom with a mocked `fetch` |

### 13.2 Isolation

- Every test creates a fresh isolated PostgreSQL schema — runs migrations, builds the app
  where relevant, and drops the schema in teardown.
- No test shares a database connection or mutable global state.
- No test reads or writes `./data`.
- Persistence tests use `fs.mkdtemp` and remove the directory afterward.
- No network is used; Supertest binds an ephemeral port internally.

### 13.3 Timestamps

- Tests assert `updatedAt >= previous` rather than strict `>`.
- Where exact timestamps matter, use fake timers or inject a clock into the service.
- Completion idempotency asserts the original `completedAt` and `updatedAt` are preserved.

### 13.4 Coverage and commands

- API core logic target: services + repository + row mapper ≥ 85%.
- Dashboard coverage target: `src/api` and `src/lib` ≥ 80% for statements, branches,
  functions, and lines.
- `npm run test` runs the API suite once.
- `npm run test:coverage` produces the API coverage report and enforces thresholds.
- `npm run test:dashboard` runs the dashboard suite.
- `npm run verify` runs API lint, typecheck, and tests in that order.
- `npm run verify:dashboard` runs dashboard lint, typecheck, and tests.
- `npm run verify:all` runs both verifications.
- Single test: `npx vitest run tests/integration/tasks.test.ts -t "creates a task"`.
- Single dashboard test: `npm --prefix dashboard run test -- src/App.test.tsx`.

### 13.5 Dashboard test isolation

- Every dashboard test renders a fresh tree and unmounts it in cleanup.
- `fetch` is mocked per test; no live API, database, or network is used.
- Fixtures are plain task objects in `src/test/fixtures.ts`.
- Timers are controlled where debounce behavior matters.
- jsdom provides the DOM; no browser automation is required for the automated suite.
- Manual browser verification against a temporary database is recorded in
  `ACCEPTANCE.md`; it never touches `./data`.

---

## 14. Operational runbook

Commands become available in Phase 0 of `PLAN.md`:

```bash
npm ci
npm run db:up               # start PostgreSQL 17 via Docker Compose
npm run dev                 # tsx watch src/server.ts
npm run build
npm start                   # node dist/server.js
npm run verify              # API: lint -> typecheck -> test
npm run test:coverage

npm --prefix dashboard ci
npm run dev:dashboard       # Vite on 5173, proxying to the API
npm run build:dashboard
npm run verify:dashboard    # dashboard: lint -> typecheck -> test
npm run verify:all          # API and dashboard
```

- Default API URL: `http://127.0.0.1:3000`
- Health: `GET http://127.0.0.1:3000/healthz`
- Default dashboard URL: `http://127.0.0.1:5173` (preview: `http://127.0.0.1:4173`)
- Proxy target: `TASK_API_URL`, default `http://127.0.0.1:3000`
- Dashboard API base: `VITE_API_BASE_URL`, default `/api/v1`
- Dashboard health URL: `VITE_HEALTH_URL`, default `/healthz`
- Database: PostgreSQL at `DATABASE_URL` by default (`postgres://task:task@127.0.0.1:5433/task_management`)
- Reset: stop the process, run `npm run db:down`, restart; `npm run db:up` and migrations recreate an empty schema
- Inspect: use the `psql` CLI; it is included with PostgreSQL
- Backup: stop the process and use `pg_dump`, or use PostgreSQL backup mechanisms
- Logs: JSON on stdout; set `LOG_LEVEL=debug` for development

The README owns the exact setup and curl examples; this document owns the design.

---

## 15. Decision log and trade-offs

| Decision | Chosen | Rejected alternative | Reason |
| --- | --- | --- | --- |
| Runtime | Node 24 LTS | Node 22 | LTS support window; modern ESM support; `pg` driver available |
| Database driver | `pg` connection pool, explicit SQL | `node:sqlite` (`DatabaseSync`) | Robust, server-backed; no ORM; visible query behavior |
| Storage | PostgreSQL 17 via Docker Compose; isolated schema per test | In-memory; SQLite | Durability with a server; single-user scale; test isolation |
| Authentication | None | API key; full accounts | Approved single-user local scope |
| Data access | Explicit SQL | ORM | Small schema; visible query behavior |
| Status model | `todo`/`completed` | `in_progress`; reopen | Matches requested feature set; avoids transition rules |
| Delete | Hard delete | Soft delete | Simpler; no restore requirement |
| Search | `search_text` + `LIKE` | FTS5 | Substring semantics; simpler; adequate at 10k |
| Pagination | Offset | Cursor | Simple page numbers; concurrency accepted |
| Concurrency | Last-write-wins | ETag/version | Single user; no collaboration requirement |
| App wiring | Factory + injection | Module-level singleton | Test isolation; explicit dependencies; per-schema test isolation |
| Durability | `pg` transaction commits before response | WAL + `synchronous=FULL` | Meets the "committed before response" requirement; server durability |
| Timestamps | Millisecond ISO strings (TIMESTAMPTZ) | Epoch integers | Human-readable API; sortable text; PostgreSQL native type |
| Dashboard | Separate React 19 + Vite SPA | Server-rendered Express views; bundled UI | Keeps the API single-purpose; fast UI dev loop |
| Dashboard origin | Same-origin proxy; no CORS | CORS allowlist | No API change; no widened exposure |
| Dashboard state | In-memory React state | URL or browser storage | Task content is never persisted client-side |
| Summary counts | Three `limit=1` list calls | New aggregate endpoint | Uses only documented API; no contract change |
| Dashboard tests | Testing Library + mocked `fetch` | Live API or E2E suite | Deterministic and offline; manual E2E recorded |

---

## 16. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| No authentication | Anyone reaching the port controls all tasks | Loopback default; warning; file permissions; document public-deployment gap |
| `pg` driver maturity | Future Node upgrade may change behavior | Pin Node major; repository tests; fallback driver |
| PostgreSQL pool exhaustion | Connection limit reached | Pool sizing, limit cap, 10k benchmark |
| Leading-wildcard search scans | Slower search as data grows | Accept at 10k; FTS5 deferred |
| Millisecond timestamp collisions | `updatedAt` may not strictly increase | Acceptance uses `>=`; fake timers in tests |
| Offset pagination shifts | Pages can skip/duplicate under writes | Accepted for offset mode; use cursor mode to avoid offset shifts |
| Accent-insensitive search absent | `cafe` does not match `café` | Documented limitation; normalization only |
| WAL side files | Accidentally committed or backed up | `.gitignore`; close DB cleanly |
| Migration error | Startup failure or schema drift | Transactional migrations; version check; tests |
| Unclean shutdown | WAL recovery or stale files | Signal handlers close server then DB |
| Body/content-type edge cases | Wrong status codes | Explicit middleware and tests |
| Dashboard proxy missing in production | Browser requests fail as network errors | Document same-origin requirement; Vite proxy for dev/preview; deployment checklist |
| Dashboard adds API expectations | Contract drift | Typed client mirrors documented fields; no new endpoints; API tests unchanged |
| Browser storage leaks task content | Privacy loss on shared machines | No `localStorage`, `sessionStorage`, cookies, or task data in the URL |
| Modal focus regressions | Keyboard users trapped or lost | Focus trap, Escape, focus restoration tests |
| Stale list after mutation | UI disagrees with API | Refetch list and counts after every successful mutation |
| Debounced search races | Older response overwrites newer one | `AbortController` per request; debounce 300 ms |

---

## 17. Dashboard architecture

### 17.1 Position in the system

The dashboard is a static React single-page application in `dashboard/`. It is built by
Vite into `dashboard/dist/` and served by any static host or reverse proxy. It never runs
inside the API process, never imports API source, and never opens PostgreSQL. Its only
integration point is the documented HTTP contract:

- `GET /api/v1/tasks`
- `POST /api/v1/tasks`
- `GET /api/v1/tasks/:id`
- `PATCH /api/v1/tasks/:id`
- `POST /api/v1/tasks/:id/complete`
- `DELETE /api/v1/tasks/:id`
- `GET /healthz`

Phase 9 adds the documented subtask routes; the dashboard never bypasses HTTP
or changes the API’s no-CORS boundary.

### 17.2 Same-origin and proxy model

Browsers enforce the same-origin policy. Because the API intentionally sends no CORS
headers, the dashboard must be served from the API’s origin. Vite implements this in
development and preview:

```ts
const apiTarget = process.env.TASK_API_URL ?? "http://127.0.0.1:3000";

const proxy = {
  "/api": { target: apiTarget, changeOrigin: false },
  "/healthz": { target: apiTarget, changeOrigin: false },
};
```

- Dev server: `http://127.0.0.1:5173`.
- Preview server: `http://127.0.0.1:4173`.
- `TASK_API_URL` changes the proxy target without changing dashboard code.
- `VITE_API_BASE_URL` defaults to `/api/v1`; setting it to an absolute URL is supported
  for a deployment that terminates CORS elsewhere, but that is not the v1.3 default.
- `VITE_HEALTH_URL` defaults to `/healthz`.
- A production static host must forward `/api` and `/healthz` to the API. Serving the SPA
  and API under one hostname is the supported deployment.

Express still does not serve `dashboard/dist/` and does not add static middleware.

### 17.3 Dashboard structure

```text
dashboard/
├── index.html
├── package.json
├── package-lock.json
├── vite.config.ts        # React plugin, proxy, Vitest + coverage
├── tsconfig.json
├── eslint.config.js
├── public/
└── src/
    ├── main.tsx          # React root
    ├── App.tsx           # filter state, mutations, dialogs, composition
    ├── styles.css        # tokens, layout, light/dark, responsive rules
    ├── api/
    │   ├── client.ts     # fetch wrapper, endpoint functions, counts, health
    │   ├── error.ts      # unknown error -> ApiError
    │   └── types.ts      # Task, page, params, inputs, counts
    ├── components/
    │   ├── Header.tsx
    │   ├── StatsCards.tsx
    │   ├── Toolbar.tsx
    │   ├── TaskList.tsx
    │   ├── TaskRow.tsx
    │   ├── Pagination.tsx
    │   ├── Modal.tsx
    │   ├── TaskFormModal.tsx
    │   ├── ConfirmDeleteDialog.tsx
    │   ├── ApiErrorNotice.tsx
    │   ├── EmptyState.tsx
    │   ├── Toasts.tsx
    │   └── Icon.tsx
    ├── hooks/
    │   ├── useTasks.ts
    │   ├── useTaskCounts.ts
    │   ├── useHealth.ts
    │   ├── useDebouncedValue.ts
    │   └── useToasts.ts
    ├── lib/
    │   ├── format.ts     # dates, plurals, completion percentage
    │   └── validation.ts # client-side form limits
    └── test/
        ├── fixtures.ts
        └── setup.ts
```

### 17.4 Data flow and state

`App.tsx` owns one `Filters` object: `q`, `status`, `sort`, `order`, `page`, and `limit`.
That object is the single source of truth for the visible query. It is in-memory only;
reloading resets it and no task content enters the URL or browser storage.

- `useTasks(query)` performs `GET /api/v1/tasks` with an `AbortController`. A newer query
  aborts the older request, so a slow response cannot overwrite a fresh one.
- `useDebouncedValue` delays the search term by 300 ms. Filter, sort, order, page-size,
  and page changes apply immediately.
- Any change to search, status, sort, order, or page size resets `page` to `1`.
- `useTaskCounts()` runs three `limit=1` list calls in parallel — all, `todo`, and
  `completed` — so summary cards stay correct while the list is filtered or paginated.
- `useHealth()` checks `/healthz` on load and on demand; it never throws into the UI.
- Mutations call the typed client, then refetch the visible page and counts. The UI never
  assumes a mutation succeeded before the API confirms it.
- A completed task renders no complete action. There is no reopen path.

### 17.5 API client and errors

`api/client.ts` is the only module that calls `fetch`. It:

- joins the configured base with the documented paths;
- sends `Accept: application/json` and sets `Content-Type` only when a body exists;
- treats `204` as an empty success;
- parses the standard `{ error: { code, message, details? } }` envelope into `ApiError`;
- maps a transport failure to `NETWORK_ERROR` with a start-the-API hint;
- validates and keeps only well-formed validation details;
- encodes task IDs before interpolation;
- omits empty search terms and the `all` status from query strings.

Components receive `ApiError` values and render code, message, validation details, and a
retry action. They do not inspect raw response bodies.

### 17.6 Components and presentation

- `Header` shows the API health indicator, last check time, refresh, recheck, and the
  primary “New task” action.
- `StatsCards` shows total, to-do, completed, and completion percentage; selecting a card
  applies the matching status filter.
- `Toolbar` owns search, status, sort, order, and page-size controls.
- `TaskList` and `TaskRow` render title, description, status, updated/completed times, and
  row actions. Rows show a busy state while a mutation is in flight.
- `Pagination` reports the visible range and total and disables impossible moves.
- `Modal` is the shared dialog primitive. `TaskFormModal` handles create and edit;
  `ConfirmDeleteDialog` requires an explicit confirmation.
- `EmptyState` distinguishes an empty database, no search matches, and an out-of-range
  page.
- `ApiErrorNotice` renders the standard envelope with retry.
- `Toasts` announces mutation results in a live region and can be dismissed.

Create and edit use the same code-point limits as the API. Edit sends only changed
content fields; completion and `completedAt` are left to the API. Delete always asks for
confirmation.

### 17.7 Accessibility and theming

- The page has a skip link, landmarks, a visible focus ring, and labelled controls.
- Dialogs use `role="dialog"`, `aria-modal`, an accessible title, a focus trap, Escape to
  close, and focus restoration. The title field or the safe cancel action receives
  initial focus via `data-autofocus`.
- Mutation results use an `aria-live` region; the visible result count is also polite.
- Layout works from 360 px upward. Controls wrap rather than overflow.
- System theme follows `prefers-color-scheme`; manual light/dark overrides are available; color is never the only status
  signal.
- `prefers-reduced-motion` removes non-essential transitions.
- Status is conveyed with text and an icon, not color alone.

### 17.8 Dashboard testing

- Vitest + Testing Library + jsdom; `fetch` is mocked per test.
- No test starts the API, opens a database, or uses the network.
- `src/api/client.test.ts` covers query building, error envelopes, network failures,
  counts, and health.
- `src/lib/*.test.ts` covers formatting and form validation.
- `src/App.test.tsx` covers loading, empty, error, search debounce, filters, sorting,
  pagination, create, edit, complete, delete confirmation, focus behavior, and toasts.
- Coverage includes `src/api` and `src/lib` with 80% thresholds.
- Manual browser verification against a temporary API database is recorded in
  `ACCEPTANCE.md`.

### 17.9 Build and deployment

```bash
npm --prefix dashboard ci
npm --prefix dashboard run build
npm --prefix dashboard run preview
```

`vite build` emits static HTML, JS, CSS, and source maps to `dashboard/dist/`. A static
host must serve `index.html` for client-side routes (the app uses a single route) and
proxy `/api` and `/healthz` to the API. The build does not embed secrets; only
`VITE_*` values are public.

The dashboard is not part of the API’s `npm run build` or `npm start`.

### 17.10 Dashboard limitations

- No offline mode, service worker, or real-time updates.
- No authentication or per-user view; it shares the API’s single task list.
- No bulk dashboard actions or attachments.
- Filters and dialogs are not deep-linkable.
- No browser automation in CI; the automated suite mocks `fetch`.

---

## 18. Deferred work

Future versions may add, behind the same architecture:

- Accounts, authentication, and `owner_id` isolation.
- Teams, sharing, assignments, comments and attachments.
- Reminders, tags, and recurring tasks.
- Reopen, soft delete, archive, and audit history.
- Bulk deletion.
- CORS for cross-origin browser clients and public deployment hardening.
- FTS5 or another ranked search implementation.
- ETag/version-based concurrency.
- OpenAPI generation, Docker images, hosted deployment, and backup tooling.
- A native mobile client; the web dashboard ships in v1.3.


## 19. Phase 8 architecture

- Migration 3 adds priority and due_at with defaults; migrations 1–2 remain
  immutable compatibility history. Indexes cover priority/created_at/id and
  non-null due_at. Verify query plans at the 10,000-task target.
- Zod schemas define task metadata, canonical backup records, strict bulk input,
  offset and cursor queries. Public task types derive from these schemas.
- Cursor tokens encode version, createdAt/id position, and a SHA-256 fingerprint
  of search/status/priority/date filters and direction. Tokens are positions, not
  credentials; no signing secret or snapshot guarantee is introduced. Keyset SQL
  fetches limit+1 rows; counts are omitted in cursor mode.
- Each app owns its per-IP fixed-window limiter. Configuration is injected; expired
  buckets are cleaned lazily, proxy headers are not trusted, health is exempt, and
  API limiting precedes body parsing. No timer or distributed store is required.
- Bulk writes use one transaction; bulk updates lock IDs in sorted order and
  restore input ordering in the result. Restore also uses one transaction, with
  retries disabled because its input generator is not replayable.
- Import middleware stages validated UTF-8 NDJSON into a mode-0600 file within a
  mode-0700 temporary directory. Limits: 128 MiB, 10,000 records, 256 KiB/line.
  Only after full validation does the service pass a record iterator to storage.
  Inserts use parameterized jsonb_to_recordset batches of 500. Temporary files
  are removed in finally blocks on success, invalid input, or database failure.
- Export uses a read-only repeatable-read PostgreSQL cursor fetching 500 rows per
  batch; HTTP output respects backpressure. Iterator close rolls back and releases
  the client on disconnect. Import disconnects before writes cancel the operation;
  once the transaction is running, it may atomically finish even if the client
  disconnects. Clients should inspect task IDs before retrying an uncertain restore.
- Routes own HTTP parsing and streaming; services remain framework-free; the
  repository owns SQL and transactions.
- The dashboard keeps offset pagination and its existing controls. Its task type
  and fixtures include priority/dueAt, but new controls belong to the next phase.


## 20. Phase 9 dashboard and subtask architecture

- Migration 4 adds subtasks with a cascading task foreign key and parent/creation
  index. A separate repository/service/router validates child membership. Creating
  children locks the parent row before checking the 50-child cap; updates clamp
  timestamps. Parent completion remains independent; children can be unchecked.
- The app factory injects an optional subtask repository; production always wires
  the PostgreSQL implementation. Dashboard tests mock every subtask HTTP request.
- BackupTask extends the canonical task schema with optional complete subtasks.
  Export reads children within the same read-only snapshot; import validates child
  membership and uniqueness before atomically restoring both tables. Old task-only
  backups remain valid. The bounded per-line buffer is now 256 KiB.
- Dashboard dependencies: @dnd-kit/core 6.3.1, @dnd-kit/sortable 10.0.0, and
  @dnd-kit/utilities 3.2.2, with committed lockfile and compatible React peer ranges.
  Pointer handles activate after 8px; keyboard sensors use sortable coordinates.
  Explicit up/down controls provide an additional alternative. All reorder actions
  affect only the visible page, never the server order or pagination membership.
- Local storage uses taskboard.preferences.v1. Strict readers and explicit writers
  allow only theme, bounded ordering IDs, and named status/priority/sort/page-size
  presets. Search strings and API task/subtask objects are excluded. Storage errors
  fall back to in-memory state with a visible notice; settings can be reset.
- Theme is system/light/dark via a root data attribute and CSS color tokens. System
  mode follows media queries; reduced-motion rules disable sorting transitions.
- Analytics loads only when selected; the typed client traverses up to 100 cursor
  pages of 100 tasks and retains only analytical facts. Abort on unmount; reject
  invalid/repeated cursors rather than presenting partial or misleading totals.
  Group creation cohorts and open deadlines by the viewer's local calendar. This
  is a current-data view and does not reconstruct status history or a cross-page
  database snapshot. Manual refresh/retry is available.
- Global shortcuts ignore typing, modified/repeated keys, dialogs, and prevented
  events. Parent complete/delete shortcuts do not target nested subtask controls.
  Delete always opens the existing confirmation dialog.
