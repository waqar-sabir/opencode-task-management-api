import type { Subtask, UpdateSubtaskInput } from "../schemas/subtask.js";
export interface SubtaskRepository {
  list(taskId: string): Promise<readonly Subtask[]>;
  create(
    taskId: string,
    id: string,
    title: string,
    now: string,
  ): Promise<Subtask>;
  update(
    taskId: string,
    id: string,
    patch: UpdateSubtaskInput,
    now: string,
  ): Promise<Subtask>;
  delete(taskId: string, id: string): Promise<void>;
}
