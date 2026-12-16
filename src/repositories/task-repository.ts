import type { BackupTask } from "../schemas/backup.js";
import type {
  BulkUpdateInput,
  Task,
  TaskPriority,
  UpdateTaskInput,
} from "../schemas/task.js";
export type { Task } from "../schemas/task.js";
export type TaskStatus = Task["status"];
export interface CreateTaskRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly priority?: TaskPriority;
  readonly dueAt?: string | null;
}
export type TaskContentPatch = UpdateTaskInput;
export type TaskSortField = "createdAt" | "updatedAt" | "title";
export type SortOrder = "asc" | "desc";
export interface TaskFilters {
  readonly q?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly dueAfter?: string;
  readonly dueBefore?: string;
}
export interface TaskListQuery extends TaskFilters {
  readonly page: number;
  readonly limit: number;
  readonly sort: TaskSortField;
  readonly order: SortOrder;
}
export interface CursorPosition {
  readonly createdAt: string;
  readonly id: string;
}
export interface CursorListQuery extends TaskFilters {
  readonly limit: number;
  readonly order: SortOrder;
  readonly position?: CursorPosition;
}
export interface TaskPage {
  readonly items: readonly Task[];
  readonly total: number;
}
/** Storage interface: no HTTP, SQL, driver or filesystem dependencies. */
export interface TaskRepository {
  create(input: CreateTaskRecord): Promise<Task>;
  findById(id: string): Promise<Task | null>;
  list(query: TaskListQuery): Promise<TaskPage>;
  listCursor(query: CursorListQuery): Promise<readonly Task[]>;
  updateContent(
    id: string,
    patch: TaskContentPatch,
    now: string,
  ): Promise<Task | null>;
  delete(id: string): Promise<boolean>;
  complete(id: string, completedAt: string): Promise<Task | null>;
  bulkCreate(inputs: readonly CreateTaskRecord[]): Promise<readonly Task[]>;
  bulkUpdate(inputs: BulkUpdateInput, now: string): Promise<readonly Task[]>;
  importTasks(tasks: AsyncIterable<BackupTask>): Promise<number>;
  exportTasks(): AsyncIterable<BackupTask>;
}
