import type { Pool } from "pg";
import { AppError } from "../errors.js";
import type { SubtaskRepository } from "../repositories/subtask-repository.js";
import type { Subtask, UpdateSubtaskInput } from "../schemas/subtask.js";
import { withTransaction } from "./transactions.js";
export interface SubtaskRow {
  id: string;
  task_id: string;
  title: string;
  completed: boolean;
  created_at: Date;
  updated_at: Date;
}
export function toSubtask(row: SubtaskRow): Subtask {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    completed: row.completed,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
export class PostgresSubtaskRepository implements SubtaskRepository {
  constructor(private readonly pool: Pool) {}
  async list(taskId: string): Promise<readonly Subtask[]> {
    return withTransaction(this.pool, async (client) => {
      const parent = await client.query(
        "SELECT id FROM tasks WHERE id=$1 FOR KEY SHARE",
        [taskId],
      );
      if (!parent.rowCount) throw AppError.notFound();
      const rows = await client.query<SubtaskRow>(
        "SELECT * FROM subtasks WHERE task_id=$1 ORDER BY created_at ASC,id ASC",
        [taskId],
      );
      return rows.rows.map(toSubtask);
    });
  }
  create(
    taskId: string,
    id: string,
    title: string,
    now: string,
  ): Promise<Subtask> {
    return withTransaction(this.pool, async (client) => {
      const parent = await client.query(
        "SELECT id FROM tasks WHERE id=$1 FOR UPDATE",
        [taskId],
      );
      if (!parent.rowCount) throw AppError.notFound();
      const count = await client.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM subtasks WHERE task_id=$1",
        [taskId],
      );
      if (count.rows[0]!.count >= 50)
        throw AppError.conflict("A task can have at most 50 subtasks");
      const result = await client.query<SubtaskRow>(
        "INSERT INTO subtasks(id,task_id,title,created_at,updated_at) VALUES($1,$2,$3,$4,$4) RETURNING *",
        [id, taskId, title, now],
      );
      return toSubtask(result.rows[0]!);
    });
  }
  async update(
    taskId: string,
    id: string,
    patch: UpdateSubtaskInput,
    now: string,
  ): Promise<Subtask> {
    const result = await this.pool.query<SubtaskRow>(
      "UPDATE subtasks SET title=COALESCE($1,title),completed=COALESCE($2,completed),updated_at=GREATEST(updated_at,$3::timestamptz) WHERE task_id=$4 AND id=$5 RETURNING *",
      [patch.title, patch.completed, now, taskId, id],
    );
    if (!result.rows[0]) throw AppError.notFound("Subtask not found");
    return toSubtask(result.rows[0]);
  }
  async delete(taskId: string, id: string): Promise<void> {
    const result = await this.pool.query(
      "DELETE FROM subtasks WHERE task_id=$1 AND id=$2",
      [taskId, id],
    );
    if (!result.rowCount) throw AppError.notFound("Subtask not found");
  }
}
