import { randomUUID } from "node:crypto";
import type { SubtaskRepository } from "../repositories/subtask-repository.js";
import type {
  CreateSubtaskInput,
  UpdateSubtaskInput,
} from "../schemas/subtask.js";
export function createSubtaskService(repository: SubtaskRepository) {
  return {
    list: (taskId: string) => repository.list(taskId),
    create: (taskId: string, input: CreateSubtaskInput) =>
      repository.create(
        taskId,
        randomUUID(),
        input.title,
        new Date().toISOString(),
      ),
    update: (taskId: string, id: string, patch: UpdateSubtaskInput) =>
      repository.update(taskId, id, patch, new Date().toISOString()),
    delete: (taskId: string, id: string) => repository.delete(taskId, id),
  };
}
