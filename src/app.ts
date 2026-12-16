import express, { type Express, type RequestHandler } from "express";
import type { Logger } from "pino";

import { rateLimit, type RateLimitOptions } from "./middleware/rate-limit.js";
import type { SubtaskRepository } from "./repositories/subtask-repository.js";
import { createSubtaskService } from "./services/subtasks.js";
import { createSubtaskRouter } from "./routes/subtasks.js";
import { AppError } from "./errors.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { requestLogger } from "./middleware/request-logger.js";
import type { TaskRepository } from "./repositories/task-repository.js";
import { createHealthRouter } from "./routes/health.js";
import { createTaskRouter } from "./routes/tasks.js";
import { createTaskService } from "./services/tasks.js";

export interface AppDependencies {
  readonly subtaskRepository?: SubtaskRepository;
  readonly rateLimit?: RateLimitOptions;
  readonly repository: TaskRepository;
  readonly logger: Logger;
  /** Runs the storage probe; throws when PostgreSQL is unavailable. */
  readonly healthCheck: () => void | Promise<void>;
}

/** Writes with a body must be JSON; bodyless actions such as `/complete` are exempt. */
function requireJsonContentType(): RequestHandler {
  return (request, _response, next) => {
    const contentLength = request.headers["content-length"];
    const hasBody =
      (contentLength !== undefined && contentLength !== "0") ||
      request.headers["transfer-encoding"] !== undefined;

    if (!hasBody) {
      next();
      return;
    }

    if (request.is("application/json")) {
      next();
      return;
    }

    next(
      new AppError(
        "UNSUPPORTED_MEDIA_TYPE",
        "Content-Type must be application/json",
      ),
    );
  };
}

/**
 * Build the Express app from injected dependencies. Never opens a port and
 * never touches the database directly.
 */
export function createApp({
  repository,
  logger,
  healthCheck,
  subtaskRepository,
  rateLimit: limiter = { enabled: true, max: 600, windowMs: 60000 },
}: AppDependencies): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(requestLogger(logger));

  app.use("/api/v1", rateLimit(limiter));

  app.use((request, response, next) => {
    if (
      /^\/api\/v1\/tasks\/import\/?$/i.test(request.path) &&
      request.method === "POST"
    ) {
      if (!request.is("application/x-ndjson")) {
        next(
          new AppError(
            "UNSUPPORTED_MEDIA_TYPE",
            "Content-Type must be application/x-ndjson",
          ),
        );
        return;
      }
      const charset = request
        .get("content-type")
        ?.match(/;\s*charset\s*=\s*"?([^;"\s]+)/i)?.[1]
        ?.toLowerCase();
      if (charset && charset !== "utf-8" && charset !== "utf8") {
        next(new AppError("UNSUPPORTED_MEDIA_TYPE", "Import must use UTF-8"));
        return;
      }
      if (
        request.headers["content-encoding"] &&
        request.headers["content-encoding"] !== "identity"
      ) {
        next(
          new AppError(
            "UNSUPPORTED_MEDIA_TYPE",
            "Unsupported request encoding",
          ),
        );
        return;
      }
      next();
      return;
    }
    if (request.method === "POST" || request.method === "PATCH") {
      requireJsonContentType()(request, response, next);
      return;
    }
    next();
  });

  app.use(express.json({ limit: "100kb", strict: true }));

  app.use("/healthz", createHealthRouter(healthCheck));

  if (subtaskRepository)
    app.use(
      "/api/v1/tasks/:id/subtasks",
      createSubtaskRouter(createSubtaskService(subtaskRepository)),
    );
  const service = createTaskService(repository);
  app.use("/api/v1/tasks", createTaskRouter(service));

  app.use(notFoundHandler());
  app.use(errorHandler(logger));

  return app;
}
