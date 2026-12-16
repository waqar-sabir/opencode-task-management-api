# Taskboard dashboard

A Vite + React 19 + TypeScript client for the local Task Management API.

```bash
npm --prefix dashboard ci
npm run db:up
npm run dev
# In another terminal:
npm run dev:dashboard
```

Open http://127.0.0.1:5173. Vite proxies /api and /healthz to port 3000; override
TASK_API_URL for a different local API. API requests live only in src/api/client.ts.
No dashboard module imports backend source or accesses PostgreSQL.

Features: task CRUD, metadata editing, search/status/priority filters, pagination,
subtask checklists, visible-page drag-and-drop, named presets, System/Light/Dark
appearance, keyboard shortcuts, and on-demand analytics. Subtasks are durable API
resources. Custom ordering stores only task IDs and never changes server order.

Browser preferences use taskboard.preferences.v1. Presets exclude search strings;
no task/subtask content or analytical dataset is persisted. Reset saved preferences
from the workspace controls. Storage failures preserve session usability and show
a notice. Analytics uses current API data and local calendar dates, not status history.

Keyboard: n=new, /=search, f=filters, c=complete focused task, Delete=confirm deletion,
?=help. Typing/dialogs suppress shortcuts. Sorting supports pointer handles, Space/
arrow/Space keyboard drag, Escape to cancel, and explicit up/down buttons. Reduced
motion disables sorting transitions; status and analytics include text labels.

```bash
npm run verify:dashboard
npm run test:dashboard:coverage
npm run build:dashboard
npm --prefix dashboard run preview
```

Tests mock fetch and never start the API or touch PostgreSQL. Each test gets a fresh
tree and cleared browser preferences. Coverage thresholds for api/lib remain 80%.
The dnd-kit packages and compatible tooling fixes are recorded in package-lock.json.
