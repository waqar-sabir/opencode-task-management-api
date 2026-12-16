# Acceptance Verification

Verification record for `docs/SPEC.md` §15. Date: 2026-11-25.

Covers the v2.0 API (PostgreSQL foundation) and the v1.3 dashboard client.

## Method

| Layer | How |
| --- | --- |
| Automated (API) | `npm run verify` — lint, typecheck, 271 tests |
| Automated (dashboard) | `npm run verify:dashboard` — lint, typecheck, 61 tests |
| HTTP contract | Supertest against `createApp` with a fresh isolated PostgreSQL schema |
| Persistence | Temporary PostgreSQL schemas per test |
| Dashboard behavior | Vitest + Testing Library + jsdom with a mocked `fetch` |
| Manual | `curl` against `node dist/server.js`; `SIGTERM`/restart |
| Manual dashboard | Vite dev server against the API with a temporary database; desktop, dark, mobile, and dialog screenshots |
| Performance | `npm run benchmark` — 10,000 seeded tasks, 300 samples per operation |
| Build | `npm run build`; `npm run build:dashboard` |
| Static | `git ls-files`; source review of startup and logging paths |

## Global

| ID | Result | Evidence |
| --- | --- | --- |
| G1 | Pass | Clean clone: `npm ci`, `npm --prefix dashboard ci`, `npm run verify:all` (151 API + 27 dashboard tests), both builds, `/healthz` `200` — 2026-11-22 |
| G2 | Pass | `README.md` documents setup, run, every endpoint, dashboard features, and error examples |
| G3 | Pass | `tests/unit/middleware/error-handler.test.ts`; every HTTP error asserted as `{ error: { code, message } }` |
| G4 | Pass | Unknown create/update fields and unknown query parameters return `400` (`tasks.test.ts`) |
| G5 | Pass | `row-mapper.test.ts`; timestamp regex assertions in `tasks.test.ts`; live responses |
| G6 | Pass | `git ls-files` contains no `.env`, `data/`, database, WAL/SHM, build, coverage, or dashboard build files |
| G7 | Pass | Default `HOST=127.0.0.1` (`config.test.ts`); live `HOST=0.0.0.0` start logged the no-auth warning |
| G8 | Pass | Request ID, method, path, status, duration logged; title/description/`q` redaction tests in `tasks.test.ts` |
| G9 | Pass | No credential handling exists; all HTTP and live requests succeed without headers |
| G10 | Pass | `shutdown.test.ts`; live `SIGTERM` exited `0` after `shutdown complete`, and a restart read the persisted task |
| G11 | Pass | PostgreSQL connection, shutdown, and capacity failures map to `503 STORAGE_UNAVAILABLE` (`error-handler.test.ts`) |
| G12 | Pass | Unexpected errors return `500 INTERNAL_ERROR` without stack traces or SQL text (`error-handler.test.ts`) |
| G13 | Pass | Connection pool configuration validated; no file permissions (PostgreSQL manages storage) |
| G14 | Pass | `npm run verify:dashboard` and `npm run build:dashboard` pass; `git diff`/route review confirms no API route, schema, header, or CORS change |
| G15 | Pass | `client.test.ts` and `App.test.tsx` use only documented endpoints; `ApiErrorNotice` renders the standard envelope, including validation details |

## Create

| ID | Result | Evidence |
| --- | --- | --- |
| C1 | Pass | "creates a task with defaults and a Location header" |
| C2 | Pass | Same test asserts `status=todo`, `completedAt=null`, equal timestamps |
| C3 | Pass | Whitespace-only, 200-code-point, and 201-code-point title tests |
| C4 | Pass | Missing description defaults; 2000 accepted; 2001 rejected |
| C5 | Pass | Parameterized rejection of `id`, `status`, `createdAt`, `updatedAt`, `completedAt` |
| C6 | Pass | "accepts duplicate titles" |
| C7 | Pass | Malformed JSON `400`, non-JSON `415`, body over 100 KB `413` |
| C8 | Pass | "makes the task immediately retrievable and listable" |

## List

| ID | Result | Evidence |
| --- | --- | --- |
| L1 | Pass | Default page envelope and newest-first ordering tests |
| L2 | Pass | Empty list asserted throughout; repository list tests |
| L3 | Pass | "paginates while reporting the filtered total" |
| L4 | Pass | Invalid `page`/`limit` values return `400` |
| L5 | Pass | Parameterized invalid `sort`/`order` tests |
| L6 | Pass | Repository "tie-breaks equal sort values by id"; repeated-request stability |
| L7 | Pass | "includes completed tasks by default" |
| L8 | Pass | "returns an empty page past the end" |
| L9 | Pass | "accepts the maximum limit"; `limit=101` rejected |

## Detail

| ID | Result | Evidence |
| --- | --- | --- |
| D1 | Pass | Create-then-detail assertions |
| D2 | Pass | "returns a malformed UUID as a validation error" |
| D3 | Pass | "returns 404 for an unknown UUID" |

## Update

| ID | Result | Evidence |
| --- | --- | --- |
| U1 | Pass | "updates only the supplied content fields" |
| U2 | Pass | "keeps id and createdAt and never moves updatedAt backwards" |
| U3 | Pass | "requires at least one content field" |
| U4 | Pass | Parameterized rejection of `status`, `id`, and timestamps |
| U5 | Pass | "applies the create limits to title and description" |
| U6 | Pass | "edits a completed task without reopening it" |
| U7 | Pass | "returns 404 for an unknown id and 400 for a malformed one" |
| U8 | Pass | "makes edited content searchable" |

## Delete

| ID | Result | Evidence |
| --- | --- | --- |
| X1 | Pass | "returns 204 with no body" |
| X2 | Pass | "removes the task from detail, list, search, and filter" |
| X3 | Pass | "returns 404 when deleting twice" |
| X4 | Pass | "deletes completed tasks" |

## Complete

| ID | Result | Evidence |
| --- | --- | --- |
| M1 | Pass | "completes a todo task" |
| M2 | Pass | "is idempotent and preserves the original timestamps" |
| M3 | Pass | Unknown `404` and malformed `400` in the completion describe block |
| M4 | Pass | "does not affect other tasks" |
| M5 | Pass | "keeps completed tasks visible by default and under the filter" |

## Search

| ID | Result | Evidence |
| --- | --- | --- |
| S1 | Pass | "searches titles and descriptions" |
| S2 | Pass | Same test covers descriptions |
| S3 | Pass | "matches non-ASCII case pairs" (`CAFÉ`/`café`) |
| S4 | Pass | Substring fixtures throughout |
| S5 | Pass | "treats LIKE metacharacters literally" |
| S6 | Pass | "returns an empty list when nothing matches" |
| S7 | Pass | Parameterized empty/whitespace `q` cases |
| S8 | Pass | "rejects a q over 200 code points" |
| S9 | Pass | "paginates the combined search and filter result" |
| S10 | Pass | "finds completed tasks by default" |

## Filter

| ID | Result | Evidence |
| --- | --- | --- |
| F1 | Pass | "filters by status" (`todo`) |
| F2 | Pass | "filters by status" (`completed`) |
| F3 | Pass | Invalid status and repeated-status cases return `400` |
| F4 | Pass | "combines search and status with AND" and filtered-total test |

## Persistence

| ID | Result | Evidence |
| --- | --- | --- |
| P1 | Pass | `db:up` starts PostgreSQL 17 and creates development and test databases |
| P2 | Pass | "keeps tasks across a pool close/reopen cycle"; "keeps completion and deletion across a reopen" |
| P3 | Pass | "migrates a fresh schema to version 1" |
| P4 | Pass | "is idempotent when run twice"; "persists the schema version in schema_migrations" |
| P5 | Pass | "refuses a database newer than the code" |
| P6 | Pass | "configures advisory lock and transactional migrations" |
| P7 | Pass | Suite uses isolated PostgreSQL schemas; "no test touches the development database" |
| P8 | Pass | `.gitignore` covers `.env`, `pgdata/`, `dist/`, `coverage/`; confirmed with `git ls-files` |
| P9 | Pass | "recreates an empty migrated schema after the database is dropped" |

## Health

| ID | Result | Evidence |
| --- | --- | --- |
| H1 | Pass | "reports ok when storage responds" |
| H2 | Pass | "returns 503 when the storage probe fails" |

## Dashboard

Manual verification used the Vite dev server on `http://127.0.0.1:5173` proxying to the
API on `http://127.0.0.1:3100` with a temporary PostgreSQL database. Automated evidence is in
`dashboard/src/**/*.test.ts(x)`.

| ID | Result | Evidence |
| --- | --- | --- |
| UI1 | Pass | `App.test.tsx` loads a page and health state; manual header showed “API online” |
| UI2 | Pass | Create modal test and manual create; new task appeared and counts changed |
| UI3 | Pass | Debounced search test; manual title and description searches; no-match empty state |
| UI4 | Pass | Filter tests; summary cards use unfiltered `limit=1` counts and stayed consistent |
| UI5 | Pass | Sort and pagination tests; manual page-size, sort, and order changes requested documented parameters |
| UI6 | Pass | Edit test asserts only changed fields; completed task stayed completed |
| UI7 | Pass | Complete test; row updated in place, complete action removed, no reopen control |
| UI8 | Pass | Delete confirmation test; cancel kept the task, confirm removed it |
| UI9 | Pass | Error-envelope test; code, message, validation details, and retry rendered |
| UI10 | Pass | Distinct loading skeleton, refresh, empty-database, and no-match states |
| UI11 | Pass | Focus trap, Escape, focus restoration, and accessible-name tests |
| UI12 | Pass | 360 px, dark scheme, and reduced-motion screenshots/checks; no overflow |
| UI13 | Pass | Client stores no task content in storage, cookies, or the URL; API response headers contain no CORS |

Screenshots: `docs/dashboard.png` (desktop) and the temporary Playwright captures used
during verification (light, dark, mobile, modal, search, pagination, delete).

## Performance (NFR-1, NFR-9)

`npm run benchmark`, 10,000 tasks, 300 samples per operation:

| Operation | p50 | p95 | Budget | Result |
| --- | --- | --- | --- | --- |
| `GET /tasks/:id` | 2.6 ms | 3.3 ms | 100 ms | Pass |
| `GET /tasks` | 2.7 ms | 3.3 ms | 200 ms | Pass |
| `GET /tasks?page=400` | 3.1 ms | 3.7 ms | 200 ms | Pass |
| `GET /tasks?q=09999` | 11.4 ms | 13.3 ms | 200 ms | Pass |
| `GET /tasks?status=todo` | 3.3 ms | 3.8 ms | 200 ms | Pass |
| `POST /tasks` | 3.3 ms | 3.9 ms | 100 ms | Pass |
| `PATCH /tasks/:id` | 3.1 ms | 3.7 ms | 100 ms | Pass |
| `POST /tasks/:id/complete` | 2.7 ms | 3.3 ms | 100 ms | Pass |
| `DELETE /tasks/:id` | 2.5 ms | 4.3 ms | 100 ms | Pass |

Seeding 10,000 rows took 265 ms. The seeded database is created in an isolated
PostgreSQL schema and removed afterwards.

## Coverage

`npm run test:coverage` over services, the PostgreSQL repository, and the row mapper:
97.0% statements, 100% branches, 100% functions, 96.9% lines (threshold 85%).

## Notes

- The `/complete` endpoint takes no body and is exempt from the content-type
  requirement (SPEC v1.1).
- No test or benchmark writes to `./data`; runtime permission checks used
  temporary paths.


## Phase 8 verification — 2026-12-16

Scope: additive task metadata, cursor pagination, rate limiting, atomic bulk writes,
and NDJSON backup/restore. Historical verification above describes earlier releases;
this section records the current schema version 3 and extension contract.

- API: 265 tests; dashboard: 27 tests. Full lint/typecheck/test verification passed.
- Metadata: default/backfill medium/null; explicit-zone dates normalize to UTC;
  PATCH clears dueAt; inclusive date/priority/status/search filters compose.
- Cursor: tied creation timestamps, asc/desc, deleted boundaries, concurrent inserts,
  malformed tokens, query binding, and old offset behavior verified.
- Limits: deterministic clock tests cover 429/Retry-After, reset, per-app isolation,
  spoofed forwarding headers, health exemption, and disabled limits.
- Atomicity: invalid bulk items, missing/duplicate IDs, late database failures,
  malformed final import records, duplicate/colliding IDs, and late-chunk import
  conflicts leave existing tasks unchanged. 501-record cross-schema backup/restore
  preserves every public field and rebuilds searchable text.
- Streaming: snapshot export excludes subsequent inserts. Private temporary-file
  permissions, byte/record/line limits, split UTF-8, invalid encoding, and cleanup
  after interrupted input verified. NDJSON routes enforce media type/charset.
- Migration: upgrading version 2 preserves existing tasks and historical data;
  migration 3 backfills metadata, and reruns remain idempotent.
- API core coverage: statements 98.15%, branches 93.87%, functions/lines 100%.
  Dashboard coverage: statements 89.28%, branches 80%, functions 91.66%, lines 91.83%.
- Both production builds pass. Dashboard controls remain unchanged.

10,000-task benchmark (300 samples; temporary schema; rate limiting disabled):

- CRUD p95: detail 10.5 ms, create 6.7 ms, PATCH 15.0 ms, completion 9.5 ms,
  delete 5.7 ms (100 ms budgets).
- List p95: default 20.9 ms, deep offset 53.1 ms, search 38.4 ms, status filter
  14.7 ms, deep cursor 6.6 ms (200 ms budgets).
- 100-task bulk create p95: 17.4 ms (reported separately).
- NDJSON round-trip: 10,000 tasks / 2,922,972 bytes; export 196 ms; import 1,053 ms.
  Observed process RSS peak 259.5 MiB includes the benchmark HTTP client and runtime;
  this is an observation, not an API-only memory bound.
- EXPLAIN confirms idx_tasks_priority_created_at for priority paging and
  idx_tasks_due_at for a selective due-date range. Benchmark cleanup removes the
  temporary schema and backup file; no development tasks are modified.

Restore clock-skew regression: editing/completing a future-dated restored task
preserves timestamp ordering rather than producing a backup that cannot be restored.


## Phase 9 verification — 2026-12-16

Current release: v2.2, migration version 4. Earlier sections are historical evidence
for prior phases. Phase 9 adds durable subtasks at the user's request; no browser-only
subtask content is used.

- Full verification: 271 API tests and 61 dashboard tests, lint and type checking.
- ST1–ST4: `tests/integration/subtasks.test.ts` covers validated CRUD, parent scoping,
  independent completion/reopen, 49+two concurrent creates (one 201, one 409),
  cascading deletion, reconnection, nested backups, and atomic conflict rollback.
  Existing task-only backup tests remain green.
- UI14–UI20: `dashboard/src/Enhanced.test.tsx` exercises real dnd-kit keyboard
  sorting, move buttons, reload persistence, preference sanitization and storage
  failure, keyboard typing/dialog guards, confirmation, durable checklist CRUD,
  metadata editing, on-demand unfiltered analytics, and retry.
- Library/client tests cover collection bounds, invalid presets, private-field
  omission, local calendar/date conversion, creation-cohort calculations, cursor
  traversal, repeated/invalid cursors and the 10,000-task cap.
- API core coverage (including the new subtask repository): 98.55% statements,
  94.82% branches, 100% functions and lines. Dashboard api/lib coverage: 94.73%
  statements, 90.36% branches, 96.36% functions, 95.53% lines.
- Production API/dashboard builds pass. The dashboard lockfile includes dnd-kit
  and compatible cross-spawn/minimatch tooling fixes; dashboard npm audit reports
  zero vulnerabilities after those fixes.

Manual browser verification used synthetic tasks in an isolated PostgreSQL test
schema, a temporary API on 127.0.0.1:3001, and Vite on 127.0.0.1:5174. Both servers
were stopped and the test schema was removed afterward.

- Desktop (905px default viewport): pointer drag changed display order; subtask
  creation/checking used the real API; presets and Light theme survived reload;
  help trapped Tab focus and Escape restored focus; analytics showed 6 tasks,
  2 completed and 33% complete with accurate priority/deadline counts.
- At 360px: document width remained exactly 360px in light and dark modes. A
  compressed-filter issue was corrected by wrapping selects; measured select
  widths became 145px/145px/190px. Checklists and analytics remained usable.
- Browser console contained no errors or warnings. Loaded browser CSS confirmed
  reduced-motion overrides, including `transition:none!important` for sortable
  rows. OS-level motion preference was not changed or actively emulated.
- Screenshots: `docs/dashboard.png` (workspace/checklists/custom order) and
  `docs/dashboard-analytics.png` (analytics). Temporary mobile screenshots were
  also inspected during verification.


Phase 9 performance recheck: the isolated benchmark restored 10,000 parent tasks
and 1,000 durable subtasks with no lost children. All existing budgets passed:
deep cursor p95 7.7 ms; CRUD p95 range 5.2–15.9 ms; list/search p95 at most 30.8 ms.
Bulk create (100) p95 was 20.8 ms. A 3,165,972-byte backup exported in 367 ms and
restored in 1,587 ms; observed combined client/server RSS peak was 283.3 MiB.
Priority/due-date indexes were selected. Benchmark truncation uses CASCADE only
inside its generated temporary schema so the child foreign key remains compatible.
