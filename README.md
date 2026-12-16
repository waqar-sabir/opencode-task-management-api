# Task Management API

A single-user task management API that runs locally with Node.js 24 and PostgreSQL
17 via Docker Compose. No accounts, no external services for task CRUD, no build step
required in development.

> **Status:** v2.2 — Enhanced dashboard and durable subtasks. See [`docs/SPEC.md`](docs/SPEC.md) for the
> behavior contract and [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) for the verification
> record. The dashboard is a companion React SPA in `dashboard/`.

## Requirements

- Node.js 24 LTS (pinned in `.nvmrc`; `package.json` requires `>=24`)
- npm (the lockfile is committed)
- A running API server (default `http://127.0.0.1:3000`)

## Setup

```bash
npm ci
```

Every setting has a default, so the API runs without a `.env` file. To override
defaults, copy the example and edit it:

```bash
cp .env.example .env
```

### Dashboard setup

```bash
npm ci --prefix dashboard
```

## Configuration

| Variable | Default | Accepted values |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, `production` |
| `PORT` | `3000` | integer `1`–`65535` |
| `HOST` | `127.0.0.1` | any bind address; non-loopback values log a no-auth warning |
| `DATABASE_URL` | `postgres://task:task@127.0.0.1:5433/task_management` | Postgres connection string |
| `DATABASE_SSL` | `false` | `true` or `false`; enables SSL for the PostgreSQL connection |
| `DATABASE_POOL_MAX` | `10` | Integer 1–100; maximum connections in the pool |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` |
| `RATE_LIMIT_ENABLED` | `true` | `true` or `false` |
| `RATE_LIMIT_MAX` | `600` | Integer 1–1,000,000 |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Integer 1–86,400,000 |

### Dashboard proxy environment

| Variable | Default | Accepted values |
| --- | --- | --- |
| `TASK_API_URL` | `http://127.0.0.1:3000` | API base URL, e.g. `http://127.0.0.1:3100` |
| `VITE_API_BASE_URL` | `/api/v1` | API path prefix; absolute URL supported |
| `VITE_HEALTH_URL` | `/healthz` | Health endpoint path |

Invalid configuration fails fast at startup with a clear error.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start API with `tsx watch` |
| `npm --prefix dashboard run dev` | Start dashboard Vite on 5173, proxying the API |
| `npm run build` | Compile API to `dist/` |
| `npm --prefix dashboard run build` | Build dashboard static bundle |
| `npm start` | Run the compiled build (run `npm run build` first) |
| `npm run lint` | ESLint (root; ignores `dashboard/`) |
| `npm --prefix dashboard run lint` | Dashboard ESLint |
| `npm run format` | Prettier write (root; ignores `dashboard/`) |
| `npm --prefix dashboard run format` | Dashboard Prettier |
| `npm run format:check` | Prettier check |
| `npm run format:check:dashboard` | Dashboard format check |
| `npm run typecheck` | `tsc --noEmit` |
| `npm --prefix dashboard run typecheck` | Dashboard typecheck |
| `npm test` | Run the API test suite once |
| `npm --prefix dashboard run test` | Run the dashboard test suite |
| `npm run test:coverage` | Coverage report with 85% API thresholds |
| `npm run test:dashboard:coverage` | Dashboard coverage with 80% thresholds |
| `npm run verify` | lint → typecheck → test (API) |
| `npm run verify:dashboard` | lint → typecheck → test (dashboard) |
| `npm run verify:all` | API and dashboard lint, typecheck, and tests |
| `npm run benchmark` | Seed 10,000 tasks and measure API latency |

Run `npm run verify` before opening a change. Run `npm run verify:all` to verify both
the API and the dashboard.

## Run

```bash
npm run db:up
```

Starts PostgreSQL 17 via Docker Compose (port 5433) and creates the development and
test databases.

```bash
npm run dev
```

```text
{"level":30,...,"url":"http://127.0.0.1:3000","msg":"listening"}
```

For a different port:

```bash
PORT=3001 npm run dev
```

Stop the process with `Ctrl+C`. `SIGINT` and `SIGTERM` both drain in-flight
requests, close the PostgreSQL pool, and exit cleanly; data survives the restart.

## API

All task endpoints live under `/api/v1`. Every response includes an
`X-Request-Id` header; send your own and it is echoed back and used in logs.
Request and response bodies are JSON. `POST`/`PATCH` require
`Content-Type: application/json` when a body is present; bodyless actions such
as completion do not.

### Create a task

```bash
curl -i -X POST http://127.0.0.1:3000/api/v1/tasks \
  -H 'Content-Type: application/json' \
  -d '{"title":"Prepare release notes","description":"Cover the API changes."}'
```

- `201 Created` with a `Location` header and the task body.
- `title` is required, trimmed, and limited to 200 code points.
- `description` is optional (default `""`) and limited to 2000 code points.
- New tasks start as `todo` with `completedAt: null` and identical
  `createdAt`/`updatedAt`.
- Client-supplied `id`, `status`, or timestamps return `400`.

### List tasks

```bash
curl 'http://127.0.0.1:3000/api/v1/tasks'
curl 'http://127.0.0.1:3000/api/v1/tasks?page=2&limit=5'
```

```json
{ "items": [], "page": 1, "limit": 20, "total": 0 }
```

Defaults: page `1`, limit `20`, sort `createdAt` descending (newest first).
`total` counts the filtered result, not the page. A page beyond the end returns
`200` with `items: []`.

| Parameter | Values |
| --- | --- |
| `q` | search term, up to 200 code points |
| `status` | `todo` or `completed` |
| `sort` | `createdAt`, `updatedAt`, or `title` |
| `order` | `asc` or `desc` |
| `page` | integer `>= 1` |
| `limit` | integer `1`–`100` |

Unknown or repeated parameters return `400`.

### Search, filter, and sort

```bash
curl 'http://127.0.0.1:3000/api/v1/tasks?q=release'
curl 'http://127.0.0.1:3000/api/v1/tasks?status=todo'
curl 'http://127.0.0.1:3000/api/v1/tasks?q=release&status=todo'
curl 'http://127.0.0.1:3000/api/v1/tasks?sort=title&order=asc'
```

- Search is a case-insensitive substring match over title and description,
  including non-ASCII case pairs (`CAFÉ` matches `café`).
- `%`, `_`, and `\` match literally.
- Empty or whitespace-only `q` behaves as if omitted.
- Search and `status` combine with `AND`; pagination applies to the combined
  result.
- Completed tasks are included by default and searchable.

### Get a task

```bash
curl http://127.0.0.1:3000/api/v1/tasks/<uuid>
```

`200` with the task; `400` for a malformed UUID; `404` for an unknown one.

### Update a task

```bash
curl -X PATCH http://127.0.0.1:3000/api/v1/tasks/<uuid> \
  -H 'Content-Type: application/json' \
  -d '{"title":"Updated title"}'
```

Send at least one of `title`, `description`, `priority`, or `dueAt`. Each follows
the create rules; null clears dueAt.
`id` and `createdAt` never change; `updatedAt` advances. Editing a completed task
keeps `status=completed` and its original `completedAt`. `400` when no content
field is supplied or a protected field is present; `404` for an unknown task.

### Complete a task

```bash
curl -X POST http://127.0.0.1:3000/api/v1/tasks/<uuid>/complete
```

`200` with `status=completed` and a non-null `completedAt`. Repeating the call is
an idempotent success: `completedAt` and `updatedAt` keep their original values.
There is no transition back to `todo`. There is no request body, so no
`Content-Type` header is needed.

### Delete a task

```bash
curl -i -X DELETE http://127.0.0.1:3000/api/v1/tasks/<uuid>
```

`204` with an empty body. Deleting again returns `404`. Completed tasks can be
deleted. Deleted tasks disappear from detail, list, search, and filter results.

### Health check

```bash
curl -i http://127.0.0.1:3000/healthz
```

`200 {"status":"ok"}` when storage responds; `503` when the PostgreSQL health probe fails.
The health endpoint is intentionally unversioned.

### Errors

Every error uses the same envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "details": [{ "path": "title", "message": "Too long" }]
  }
}
```

`details` appears only for validation failures.

| Status | Code | When |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Bad body, query, param, or malformed JSON |
| `404` | `NOT_FOUND` | No task with that ID, or unknown route |
| `413` | `PAYLOAD_TOO_LARGE` | JSON body over 100 KB or NDJSON import limit exceeded |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Unsupported body media type or import encoding |
| `429` | `RATE_LIMITED` | Per-IP API quota exceeded; see Retry-After |
| `503` | `STORAGE_UNAVAILABLE` | PostgreSQL connection, shutdown, or capacity failure |
| `500` | `INTERNAL_ERROR` | Unexpected failure; no stack traces or SQL text leak |

```bash
curl -i http://127.0.0.1:3000/api/v1/tasks/not-a-uuid          # 400
curl -i http://127.0.0.1:3000/api/v1/tasks?limit=101           # 400
curl -i -X POST http://127.0.0.1:3000/api/v1/tasks \
  -H 'Content-Type: text/plain' -d '{"title":"x"}'             # 415
```

## Database

PostgreSQL 17 is started via Docker Compose (`npm run db:up`). The connection URL
is `DATABASE_URL` (default `postgres://task:task@127.0.0.1:5433/task_management`);
the test database URL is `TEST_DATABASE_URL`
(default `postgres://task:task@127.0.0.1:5433/task_management_test`).

Each test gets an isolated schema; no test shares DB state. Migrations run at
startup under a `pg_advisory_lock`. A database written by a newer build fails
startup with a clear migration version error.

Reset by running:

```bash
npm run db:down
```

Then `npm run db:up` and migrations recreate an empty, migrated schema.

To back up, stop the process and use `pg_dump`; to move the database, point
`DATABASE_URL` at the copy.

## Dashboard

The dashboard is a same-origin React SPA served from `dashboard/` and built with
Vite. It consumes the documented `/api/v1` endpoints and never opens PostgreSQL.

### Starting the dashboard

```bash
npm --prefix dashboard run dev
```

The dashboard starts on `http://127.0.0.1:5173` and proxies `/api` and `/healthz`
to the API (default `http://127.0.0.1:3000`). Open `http://127.0.0.1:5173` in
your browser.

### Dashboard features

- List tasks with title, description, status, and timestamps
- Create and edit tasks via a modal form
- Complete and delete tasks with confirmation dialogs
- Search over titles and descriptions (300 ms debounced)
- Filter by todo/completed status
- Sort by createdAt, updatedAt, or title; ascending or descending
- Pagination with 10, 20, 50, or 100 per page
- Summary cards with total, to-do, completed, and completion percentage
- Health indicator with manual recheck
- Responsive layout from 360 px upward; light and dark themes
- Reduced-motion preference respected
- Accessible dialogs with focus trap, Escape, and focus restoration
- Live-region toasts for mutation results
- No task content persisted in browser storage, cookies, or the URL

## Documentation

- [`docs/SPEC.md`](docs/SPEC.md) — behavior and acceptance criteria
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — design and boundaries
- [`docs/PLAN.md`](docs/PLAN.md) — delivery plan and phase gates
- [`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md) — criterion-by-criterion verification
- `docs/dashboard.png` — screenshot of the dashboard (desktop, light theme)

## Security

There is no authentication. The server binds to loopback by default; anyone who
can reach the port can read and modify every task. Do not expose it to a network.
A non-loopback `HOST` logs a warning at startup. Logs contain request ID, method,
path, status, and duration, but never task content, request bodies, or query
strings.

The dashboard shares the same-origin boundary. It never writes task content to
`localStorage`, `sessionStorage`, cookies, or the URL, and it adds no CORS
headers to the API.


## API enhancements (Phase 8)

Tasks include `priority` (`low`, `medium`, `high`, default `medium`) and `dueAt`
(nullable UTC timestamp). Create/PATCH accept both; PATCH `dueAt: null` clears it.
Existing task clients and dashboard controls continue to work.

```bash
curl -X POST http://127.0.0.1:3000/api/v1/tasks -H 'Content-Type: application/json' -d '{"title":"Release","priority":"high","dueAt":"2027-01-01T00:00:00Z"}'
curl 'http://127.0.0.1:3000/api/v1/tasks?priority=high&dueBefore=2027-02-01T00:00:00Z'
curl 'http://127.0.0.1:3000/api/v1/tasks?pagination=cursor&limit=20&order=asc'
curl -X POST http://127.0.0.1:3000/api/v1/tasks/bulk -H 'Content-Type: application/json' -d '[{"title":"First"},{"title":"Second","priority":"low"}]'
curl -X PATCH http://127.0.0.1:3000/api/v1/tasks/bulk -H 'Content-Type: application/json' -d '[{"id":"TASK_UUID","patch":{"priority":"high","dueAt":null}}]'
curl http://127.0.0.1:3000/api/v1/tasks/export -o tasks.ndjson
curl -X POST http://127.0.0.1:3000/api/v1/tasks/import -H 'Content-Type: application/x-ndjson' --data-binary @tasks.ndjson
```

Cursor responses contain `items`, `limit`, `nextCursor`, and `hasMore`. Pass
`nextCursor` back as `cursor` with the same filters/order; changing the page size
is allowed. Cursor sorting supports createdAt only and cannot include `page`.
Existing offset pages retain their response shape and all previous sorts.

Bulk create/update accept 1–100 entries within the 100 KB JSON limit and return
`{items}` in input order. Invalid/missing entries roll back the entire batch.
Duplicate update IDs return 400; missing IDs return 404 with indexed details.

Exports preserve all public fields and contain no search columns. Restore validates
all input before writing and never overwrites existing IDs (409 rolls back the whole
file). Restore into a separate empty task database to verify a backup. Keep backup
files private: they contain task content. Imports permit 128 MiB / 10,000 records /
256 KiB per line and use private temporary storage that is removed automatically.
Empty lines and malformed records return 400; oversized imports return 413.

The local API defaults to 600 requests per IP per 60 seconds. Configure
`RATE_LIMIT_ENABLED`, `RATE_LIMIT_MAX`, and `RATE_LIMIT_WINDOW_MS` in `.env`.
429 responses include `RATE_LIMITED` and `Retry-After`; `/healthz` is exempt.
Rate limiting does not add authentication or make public deployment supported.

`npm run benchmark` disables limits and measures cursor latency, 100-item bulk
creates, and a 10,000-task / 1,000-subtask NDJSON round-trip in an isolated schema. It reports
observed process memory (including the benchmark HTTP client) and filter query plans.


## Enhanced dashboard (Phase 9)

- Open a task's **Subtasks** section to add, rename, check/uncheck, or remove durable
  checklist items (up to 50). They stay in PostgreSQL and survive reloads. Completing
  a parent does not complete or block its subtasks; deleting the parent removes them.
- **Custom order on this page** enables pointer drag handles, keyboard drag-and-drop
  (Space, arrows, Space; Escape cancels), and move-up/down buttons. This changes only
  the visible page. Changing filters/sort/page returns to API order; enable custom
  order again to reuse saved IDs. Server order and page membership are unchanged.
- Save up to 20 named status/priority/sort/page-size presets. Search text is excluded.
  Appearance supports System, Light, and Dark. Only display preferences and ordering
  IDs are saved in this browser; task/subtask content and analytics never are.
- **Reset display preferences** clears the saved configuration. A storage warning
  explains when settings can apply only for this visit.
- **Keyboard shortcuts** opens discoverable help: n=new, /=search, f=status filters,
  c=complete focused task, Delete=confirm focused-task deletion, ?=help. They pause
  while typing or using a dialog; focus a task card or task action first.
- **Analytics** loads all current task pages on demand (up to 10,000 tasks), with
  creation-day completion cohorts, priority counts, and a 28-day open-deadline
  heatmap. Dates follow your browser's local calendar. Cohorts describe current
  completion, not historical status snapshots; refresh to update the view.
- Task forms edit priority and local due dates. Unchanged deadlines retain their
  original timestamp precision; editing a deadline uses local minute precision.

Subtask endpoints (application/json, standard errors, existing rate limits):

```bash
curl http://127.0.0.1:3000/api/v1/tasks/TASK_UUID/subtasks
curl -X POST http://127.0.0.1:3000/api/v1/tasks/TASK_UUID/subtasks -H 'Content-Type: application/json' -d '{"title":"Write release notes"}'
curl -X PATCH http://127.0.0.1:3000/api/v1/tasks/TASK_UUID/subtasks/SUBTASK_UUID -H 'Content-Type: application/json' -d '{"completed":true}'
curl -X DELETE http://127.0.0.1:3000/api/v1/tasks/TASK_UUID/subtasks/SUBTASK_UUID
```

Exports optionally include complete subtasks, and imports restore parent and child
records atomically. Existing task-only backups still work. The import line limit is
256 KiB to accommodate nested children; the file limit remains 128 MiB/10,000 tasks.
See [dashboard/README.md](dashboard/README.md) for dashboard development and testing.
