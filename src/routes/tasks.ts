import { once } from "node:events";
import { stageImport } from "../middleware/ndjson.js";
import { Router, type Request } from "express";

import { AppError } from "../errors.js";
import {
  listTasksQuerySchema,
  cursorQuerySchema,
} from "../schemas/list-tasks.js";
import {
  emptyQuerySchema,
  bulkCreateSchema,
  bulkUpdateSchema,
  createTaskSchema,
  taskIdSchema,
  updateTaskSchema,
} from "../schemas/task.js";
import type { TaskService } from "../services/tasks.js";

/** Reject any body on endpoints that are defined as bodyless by the spec. */
function rejectRequestBody(request: Request): void {
  const contentLength = request.headers["content-length"];
  const hasDeclaredBody =
    (contentLength !== undefined && contentLength !== "0") ||
    request.headers["transfer-encoding"] !== undefined;

  if (hasDeclaredBody || request.body !== undefined) {
    throw AppError.validation("This endpoint does not accept a request body");
  }
}

export function createTaskRouter(service: TaskService): Router {
  const router = Router();

  router.post("/bulk", async (request, response) => {
    emptyQuerySchema.parse(request.query);
    const items = await service.bulkCreate(
      bulkCreateSchema.parse(request.body),
    );
    response.status(201).json({ items });
  });
  router.patch("/bulk", async (request, response) => {
    emptyQuerySchema.parse(request.query);
    const items = await service.bulkUpdate(
      bulkUpdateSchema.parse(request.body),
    );
    response.json({ items });
  });
  router.post("/import", async (request, response) => {
    emptyQuerySchema.parse(request.query);
    const staged = await stageImport(request);
    try {
      // Stop before opening a transaction when the client has already disconnected.
      if (response.destroyed) return;
      const imported = await service.importTasks(staged.records());
      response.status(201).json({ imported });
    } finally {
      await staged.cleanup();
    }
  });
  router.get("/export", async (request, response) => {
    rejectRequestBody(request);
    emptyQuerySchema.parse(request.query);
    const controller = new AbortController();
    const closed = () => controller.abort();
    response.once("close", closed);
    try {
      response.type("application/x-ndjson");
      for await (const task of service.exportTasks()) {
        if (controller.signal.aborted) break;
        if (!response.write(JSON.stringify(task) + "\n")) {
          await once(response, "drain", { signal: controller.signal });
        }
      }
      if (!response.destroyed) response.end();
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      response.off("close", closed);
    }
  });

  router.post("/", async (request, response) => {
    const input = createTaskSchema.parse(request.body);
    const task = await service.createTask(input);

    response.status(201).location(`/api/v1/tasks/${task.id}`).json(task);
  });

  router.get("/", async (request, response) => {
    if (request.query.pagination === "cursor") {
      response.json(
        await service.listCursor(cursorQuerySchema.parse(request.query)),
      );
      return;
    }
    const query = listTasksQuerySchema.parse(request.query);
    const page = await service.listTasks(query);

    response.json({
      items: page.items,
      page: query.page,
      limit: query.limit,
      total: page.total,
    });
  });

  router.get("/:id", async (request, response) => {
    const id = taskIdSchema.parse(request.params.id);
    const task = await service.getTask(id);

    response.json(task);
  });

  router.patch("/:id", async (request, response) => {
    const id = taskIdSchema.parse(request.params.id);
    const patch = updateTaskSchema.parse(request.body);
    const task = await service.updateTask(id, patch);

    response.json(task);
  });

  router.delete("/:id", async (request, response) => {
    rejectRequestBody(request);
    const id = taskIdSchema.parse(request.params.id);
    await service.deleteTask(id);

    response.status(204).end();
  });

  router.post("/:id/complete", async (request, response) => {
    rejectRequestBody(request);
    const id = taskIdSchema.parse(request.params.id);
    const task = await service.completeTask(id);

    response.json(task);
  });

  return router;
}
