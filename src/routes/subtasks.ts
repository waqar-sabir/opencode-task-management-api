import { Router, type Request } from "express";
import { AppError } from "../errors.js";
import { emptyQuerySchema } from "../schemas/task.js";
import {
  createSubtaskSchema,
  subtaskParamsSchema,
  updateSubtaskSchema,
} from "../schemas/subtask.js";
import type { createSubtaskService } from "../services/subtasks.js";
function rejectBody(request: Request): void {
  if (
    (request.headers["content-length"] !== undefined &&
      request.headers["content-length"] !== "0") ||
    request.headers["transfer-encoding"] !== undefined ||
    request.body !== undefined
  )
    throw AppError.validation("This endpoint does not accept a request body");
}

export function createSubtaskRouter(
  service: ReturnType<typeof createSubtaskService>,
): Router {
  const router = Router({ mergeParams: true });
  router.use((request, _response, next) => {
    emptyQuerySchema.parse(request.query);
    next();
  });
  router.get("/", async (request, response) => {
    rejectBody(request);
    const { id } = subtaskParamsSchema.parse(request.params);
    response.json({ items: await service.list(id) });
  });
  router.post("/", async (request, response) => {
    const { id } = subtaskParamsSchema.parse(request.params);
    const task = await service.create(
      id,
      createSubtaskSchema.parse(request.body),
    );
    response
      .status(201)
      .location(`/api/v1/tasks/${id}/subtasks/${task.id}`)
      .json(task);
  });
  router.patch("/:subtaskId", async (request, response) => {
    const { id, subtaskId } = subtaskParamsSchema.parse(request.params);
    response.json(
      await service.update(
        id,
        subtaskId!,
        updateSubtaskSchema.parse(request.body),
      ),
    );
  });
  router.delete("/:subtaskId", async (request, response) => {
    rejectBody(request);
    const { id, subtaskId } = subtaskParamsSchema.parse(request.params);
    await service.delete(id, subtaskId!);
    response.status(204).end();
  });
  return router;
}
