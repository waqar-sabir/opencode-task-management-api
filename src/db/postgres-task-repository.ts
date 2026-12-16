import type { BackupTask } from "../schemas/backup.js";
import { toSubtask, type SubtaskRow } from "./postgres-subtask-repository.js";
import type { Pool, PoolClient } from "pg";
import { AppError } from "../errors.js";
import type { BulkUpdateInput } from "../schemas/task.js";
import type {
  CreateTaskRecord,
  CursorListQuery,
  Task,
  TaskContentPatch,
  TaskFilters,
  TaskListQuery,
  TaskPage,
  TaskRepository,
  TaskSortField,
} from "../repositories/task-repository.js";
import { toTask, type TaskRow } from "./row-mapper.js";
import { withTransaction } from "./transactions.js";
const SORT_COLUMNS: Record<TaskSortField, string> = {
  createdAt: "created_at",
  updatedAt: "updated_at",
  title: "lower(title)",
};
export function normalizeForSearch(value: string): string {
  return value.normalize("NFC").toLowerCase();
}
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
function filters(query: TaskFilters) {
  const clauses: string[] = [];
  const parameters: (string | number)[] = [];
  function add(sql: string, value: string) {
    parameters.push(value);
    clauses.push(sql.replaceAll("?", `$${parameters.length}`));
  }
  if (query.status) add("status = ?", query.status);
  if (query.priority) add("priority = ?", query.priority);
  if (query.dueAfter) add("due_at >= ?", query.dueAfter);
  if (query.dueBefore) add("due_at <= ?", query.dueBefore);
  const term = query.q?.trim();
  if (term)
    add(
      "(search_title LIKE ? ESCAPE '\\' OR search_description LIKE ? ESCAPE '\\')",
      `%${escapeLike(normalizeForSearch(term))}%`,
    );
  return { clauses, parameters };
}
function newTask(input: CreateTaskRecord): Task {
  return {
    ...input,
    priority: input.priority ?? "medium",
    dueAt: input.dueAt ?? null,
    status: "todo",
    completedAt: null,
  };
}
async function insertTasks(
  database: Pick<Pool | PoolClient, "query">,
  tasks: readonly Task[],
): Promise<readonly Task[]> {
  const result = await database.query<TaskRow>(
    `
    INSERT INTO tasks (id,title,description,priority,due_at,status,created_at,updated_at,completed_at,search_title,search_description)
    SELECT id,title,description,priority,due_at,status,created_at,updated_at,completed_at,search_title,search_description
    FROM jsonb_to_recordset($1::jsonb) AS t(id text,title text,description text,priority text,due_at timestamptz,status text,created_at timestamptz,updated_at timestamptz,completed_at timestamptz,search_title text,search_description text)
    RETURNING *`,
    [
      JSON.stringify(
        tasks.map((task) => ({
          id: task.id,
          title: task.title,
          description: task.description,
          priority: task.priority,
          due_at: task.dueAt,
          status: task.status,
          created_at: task.createdAt,
          updated_at: task.updatedAt,
          completed_at: task.completedAt,
          search_title: normalizeForSearch(task.title),
          search_description: normalizeForSearch(task.description),
        })),
      ),
    ],
  );
  const byId = new Map(result.rows.map((row) => [row.id, toTask(row)]));
  return tasks.map((task) => {
    const stored = byId.get(task.id);
    if (!stored) throw new Error("Task insert returned no row");
    return stored;
  });
}
async function update(
  database: PoolClient,
  id: string,
  patch: TaskContentPatch,
  now: string,
): Promise<Task | null> {
  const result = await database.query<TaskRow>(
    "SELECT * FROM tasks WHERE id = $1 FOR UPDATE",
    [id],
  );
  const current = result.rows[0];
  if (!current) return null;
  const title = patch.title ?? current.title;
  const description = patch.description ?? current.description;
  const updated = await database.query<TaskRow>(
    `UPDATE tasks SET title=$1,description=$2,search_title=$3,search_description=$4,updated_at=GREATEST($5::timestamptz,updated_at),priority=$6,due_at=$7 WHERE id=$8 RETURNING *`,
    [
      title,
      description,
      normalizeForSearch(title),
      normalizeForSearch(description),
      now,
      patch.priority ?? current.priority,
      patch.dueAt === undefined ? current.due_at : patch.dueAt,
      id,
    ],
  );
  const row = updated.rows[0];
  return row ? toTask(row) : null;
}
async function insertChildren(
  client: PoolClient,
  tasks: readonly BackupTask[],
): Promise<void> {
  const children = tasks.flatMap((task) => task.subtasks ?? []);
  if (!children.length) return;
  await client.query(
    `INSERT INTO subtasks(id,task_id,title,completed,created_at,updated_at)
    SELECT id,"taskId",title,completed,"createdAt","updatedAt"
    FROM jsonb_to_recordset($1::jsonb) AS s(id text,"taskId" text,title text,completed boolean,"createdAt" timestamptz,"updatedAt" timestamptz)`,
    [JSON.stringify(children)],
  );
}
export class PostgresTaskRepository implements TaskRepository {
  constructor(private readonly pool: Pool) {}
  async create(input: CreateTaskRecord): Promise<Task> {
    const tasks = await insertTasks(this.pool, [newTask(input)]);
    return tasks[0]!;
  }
  async findById(id: string): Promise<Task | null> {
    const result = await this.pool.query<TaskRow>(
      "SELECT * FROM tasks WHERE id=$1",
      [id],
    );
    return result.rows[0] ? toTask(result.rows[0]) : null;
  }
  async list(query: TaskListQuery): Promise<TaskPage> {
    const { clauses, parameters } = filters(query);
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const total = await this.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM tasks ${where}`,
      parameters,
    );
    parameters.push(query.limit, (query.page - 1) * query.limit);
    const direction = query.order === "asc" ? "ASC" : "DESC";
    const rows = await this.pool.query<TaskRow>(
      `SELECT * FROM tasks ${where} ORDER BY ${SORT_COLUMNS[query.sort]} ${direction}, id ${direction} LIMIT $${parameters.length - 1} OFFSET $${parameters.length}`,
      parameters,
    );
    return { items: rows.rows.map(toTask), total: total.rows[0]?.total ?? 0 };
  }
  async listCursor(query: CursorListQuery): Promise<readonly Task[]> {
    const { clauses, parameters } = filters(query);
    const direction = query.order === "asc" ? "ASC" : "DESC";
    if (query.position) {
      parameters.push(query.position.createdAt, query.position.id);
      clauses.push(
        `(created_at,id) ${query.order === "asc" ? ">" : "<"} ($${parameters.length - 1}::timestamptz,$${parameters.length})`,
      );
    }
    parameters.push(query.limit + 1);
    const result = await this.pool.query<TaskRow>(
      `SELECT * FROM tasks ${clauses.length ? `WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at ${direction},id ${direction} LIMIT $${parameters.length}`,
      parameters,
    );
    return result.rows.map(toTask);
  }
  updateContent(
    id: string,
    patch: TaskContentPatch,
    now: string,
  ): Promise<Task | null> {
    return withTransaction(this.pool, (client) =>
      update(client, id, patch, now),
    );
  }
  async delete(id: string): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM tasks WHERE id=$1 RETURNING id",
      [id],
    );
    return result.rowCount === 1;
  }
  async complete(id: string, completedAt: string): Promise<Task | null> {
    const result = await this.pool.query<TaskRow>(
      `UPDATE tasks SET status='completed',completed_at=COALESCE(completed_at,GREATEST($1::timestamptz,updated_at,created_at)),updated_at=CASE WHEN status='todo' THEN GREATEST($1::timestamptz,updated_at,created_at) ELSE updated_at END WHERE id=$2 RETURNING *`,
      [completedAt, id],
    );
    return result.rows[0] ? toTask(result.rows[0]) : null;
  }
  bulkCreate(inputs: readonly CreateTaskRecord[]): Promise<readonly Task[]> {
    return withTransaction(this.pool, (client) =>
      insertTasks(client, inputs.map(newTask)),
    );
  }
  bulkUpdate(inputs: BulkUpdateInput, now: string): Promise<readonly Task[]> {
    return withTransaction(this.pool, async (client) => {
      const ids = inputs.map((input) => input.id).sort();
      const locked = await client.query<{ id: string }>(
        "SELECT id FROM tasks WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",
        [ids],
      );
      const found = new Set(locked.rows.map((row) => row.id));
      const details = inputs.flatMap((entry, index) =>
        found.has(entry.id)
          ? []
          : [{ path: `${index}.id`, message: "Task not found" }],
      );
      if (details.length)
        throw new AppError("NOT_FOUND", "Some tasks were not found", {
          details,
        });
      const items: Task[] = [];
      for (const entry of inputs) {
        const task = await update(client, entry.id, entry.patch, now);
        if (!task) throw AppError.notFound();
        items.push(task);
      }
      return items;
    });
  }
  importTasks(tasks: AsyncIterable<BackupTask>): Promise<number> {
    return withTransaction(
      this.pool,
      async (client) => {
        let chunk: BackupTask[] = [];
        let imported = 0;
        for await (const task of tasks) {
          chunk.push(task);
          if (chunk.length === 500) {
            await insertTasks(client, chunk);
            await insertChildren(client, chunk);
            imported += chunk.length;
            chunk = [];
          }
        }
        if (chunk.length) {
          await insertTasks(client, chunk);
          await insertChildren(client, chunk);
          imported += chunk.length;
        }
        return imported;
      },
      { retries: 0 },
    );
  }
  async *exportTasks(): AsyncIterable<BackupTask> {
    const client = await this.pool.connect();
    let active = false;
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      active = true;
      await client.query(
        "DECLARE task_export NO SCROLL CURSOR FOR SELECT * FROM tasks ORDER BY created_at ASC,id ASC",
      );
      for (;;) {
        const batch = await client.query<TaskRow>(
          "FETCH FORWARD 500 FROM task_export",
        );
        if (!batch.rows.length) break;
        const children = await client.query<SubtaskRow>(
          "SELECT * FROM subtasks WHERE task_id=ANY($1::text[]) ORDER BY created_at ASC,id ASC",
          [batch.rows.map((row) => row.id)],
        );
        const byParent = new Map<string, ReturnType<typeof toSubtask>[]>();
        for (const row of children.rows) {
          const list = byParent.get(row.task_id) ?? [];
          list.push(toSubtask(row));
          byParent.set(row.task_id, list);
        }
        for (const row of batch.rows) {
          const task = toTask(row);
          const subtasks = byParent.get(row.id);
          yield subtasks?.length ? { ...task, subtasks } : task;
        }
      }
      await client.query("COMMIT");
      active = false;
    } finally {
      try {
        if (active) await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    }
  }
}
