import type { BackupTask } from "../schemas/backup.js";
import { randomUUID } from "node:crypto";

import { decodeCursor, encodeCursor } from "./cursor.js";
import type { CursorQuery } from "../schemas/list-tasks.js";
import type { BulkUpdateInput } from "../schemas/task.js";
import { AppError } from "../errors.js";
import type {
  Task,
  TaskListQuery,
  TaskPage,
  TaskRepository,
} from "../repositories/task-repository.js";
import type { CreateTaskInput, UpdateTaskInput } from "../schemas/task.js";

export interface TaskService {
  createTask(input: CreateTaskInput): Promise<Task>;
  getTask(id: string): Promise<Task>;
  listTasks(query: TaskListQuery): Promise<TaskPage>;
  updateTask(id: string, patch: UpdateTaskInput): Promise<Task>;
  listCursor(query: CursorQuery): Promise<{
    items: readonly Task[];
    limit: number;
    nextCursor: string | null;
    hasMore: boolean;
  }>;
  bulkCreate(inputs: CreateTaskInput[]): Promise<readonly Task[]>;
  bulkUpdate(inputs: BulkUpdateInput): Promise<readonly Task[]>;
  importTasks(tasks: AsyncIterable<BackupTask>): Promise<number>;
  exportTasks(): AsyncIterable<BackupTask>;
  deleteTask(id: string): Promise<void>;
  completeTask(id: string): Promise<Task>;
}

/**
 * Framework-free task rules. Takes and returns plain objects only; the
 * repository is the sole dependency.
 */
export function createTaskService(repository: TaskRepository): TaskService {
  return {
    async createTask(input) {
      const now = new Date().toISOString();
      return repository.create({
        id: randomUUID(),
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueAt: input.dueAt,
        createdAt: now,
        updatedAt: now,
      });
    },

    async listCursor(query) {
      const rows = await repository.listCursor({
        ...query,
        position: decodeCursor(query),
      });
      const items = rows.slice(0, query.limit);
      const last = items.at(-1);
      const hasMore = rows.length > query.limit;
      return {
        items,
        limit: query.limit,
        hasMore,
        nextCursor: hasMore && last ? encodeCursor(query, last) : null,
      };
    },
    async bulkCreate(inputs) {
      const now = new Date().toISOString();
      return repository.bulkCreate(
        inputs.map((input) => ({
          ...input,
          id: randomUUID(),
          createdAt: now,
          updatedAt: now,
        })),
      );
    },
    bulkUpdate: (inputs) =>
      repository.bulkUpdate(inputs, new Date().toISOString()),
    importTasks: (tasks) => repository.importTasks(tasks),
    exportTasks: () => repository.exportTasks(),
    async getTask(id) {
      const task = await repository.findById(id);
      if (!task) {
        throw AppError.notFound();
      }
      return task;
    },

    async listTasks(query) {
      return repository.list(query);
    },

    async updateTask(id, patch) {
      const updated = await repository.updateContent(
        id,
        patch,
        new Date().toISOString(),
      );

      if (!updated) {
        throw AppError.notFound();
      }

      return updated;
    },

    async deleteTask(id) {
      const deleted = await repository.delete(id);
      if (!deleted) {
        throw AppError.notFound();
      }
    },

    async completeTask(id) {
      const completed = await repository.complete(id, new Date().toISOString());

      if (!completed) {
        throw AppError.notFound();
      }

      return completed;
    },
  };
}
