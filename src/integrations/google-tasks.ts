/**
 * Google Tasks connector.
 *
 * Pull-syncs tasks from the Google Tasks API using a stored cursor (nextPageToken)
 * and pushes task events back to Google Tasks. Connector logic never imports
 * task services or repositories — it only normalizes provider task data into the
 * connector task shape and back again.
 *
 * Configuration (decrypted by the caller) is supplied through the constructor,
 * so this module knows nothing about `src/config.ts` or environment variables.
 * An injectable `fetch`-like function makes unit tests network-free.
 */

import type {
  Connector,
  ConnectorEvent,
  ConnectorTask,
  IntegrationHealth,
  IntegrationStatus,
} from "./connector.js";
import {
  ConnectorError,
  ConnectorRateLimitedError,
  ConnectorUnauthorizedError,
} from "./connector.js";

export {
  ConnectorError,
  ConnectorRateLimitedError,
  ConnectorUnauthorizedError,
};

export type GoogleTasksConfig = {
  /** OAuth 2.0 access token for the user's Google account. */
  accessToken: string;
  /** Google Tasks task list id (defaults to "@default"). */
  taskListId?: string;
};

/** Minimal Google Tasks task representation returned by the API. */
type GoogleTask = {
  readonly id: string;
  readonly title: string;
  readonly notes?: string;
  readonly status: "needsAction" | "completed";
  readonly updated: string;
  readonly position?: string;
};

/** List response from the Google Tasks API. */
type GoogleTaskListResponse = {
  readonly items?: readonly GoogleTask[];
  readonly nextPageToken?: string;
};

const GOOGLE_TASKS_BASE = "https://tasks.googleapis.com/tasks/v1";
const DEFAULT_TASK_LIST = "@default";

function googleStatus(status: GoogleTask["status"]): "todo" | "completed" {
  return status === "completed" ? "completed" : "todo";
}

/** Convert a Google Tasks task into the connector task shape. */
function normalizeTask(task: GoogleTask): ConnectorTask {
  return {
    externalId: task.id,
    title: task.title,
    description: task.notes ?? "",
    status: googleStatus(task.status),
    updatedAt: task.updated,
  };
}

export class GoogleTasksConnector implements Connector {
  readonly provider = "google-tasks";

  private readonly config: GoogleTasksConfig;
  private readonly fetch: typeof globalThis.fetch;
  private readonly taskListId: string;

  constructor(config: GoogleTasksConfig, fetch?: typeof globalThis.fetch) {
    this.config = config;
    this.fetch = fetch ?? globalThis.fetch;
    this.taskListId = config.taskListId ?? DEFAULT_TASK_LIST;
  }

  isConfigured(): boolean {
    return this.config.accessToken.length > 0;
  }

  async health(): Promise<IntegrationHealth> {
    try {
      await this.listTasks(undefined, 1);
      const status: IntegrationStatus = this.isConfigured()
        ? "configured"
        : "disabled";
      return {
        status,
        lastSync: new Date().toISOString(),
        lastCursor: null,
        lastError: null,
      };
    } catch (error) {
      return {
        status: "error",
        lastSync: null,
        lastCursor: null,
        lastError: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Pull-sync tasks from Google Tasks using the stored cursor (page token).
   * Returns tasks plus the nextPageToken as the cursor.
   */
  async pullSync(cursor?: string | null): Promise<{
    readonly tasks: readonly ConnectorTask[];
    readonly nextCursor: string | null;
  }> {
    const { tasks, nextPageToken } = await this.listTasks(
      cursor ?? undefined,
      100,
    );
    return {
      tasks: tasks.map(normalizeTask),
      nextCursor: nextPageToken ?? null,
    };
  }

  /**
   * Push task events to Google Tasks. Currently supports creating tasks
   * (event type "task.created") and completing them ("task.completed").
   * Unsupported event types are logged as no-ops.
   */
  async pushEvents(events: readonly ConnectorEvent[]): Promise<void> {
    for (const event of events) {
      if (event.type === "task.created") {
        await this.createTask(event.payload as ConnectorTask);
      } else if (event.type === "task.completed") {
        await this.completeTask(
          (event.payload as { externalId: string }).externalId,
        );
      }
      // Unknown event types are no-ops: a provider event type we don't handle
      // must never block delivery of later events. Delivery failures throw so
      // the outbox dispatcher can retry or dead-letter the event.
    }
  }

  /* ---------- HTTP ---------- */

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const url = `${GOOGLE_TASKS_BASE}${path}`;
    const response = await this.fetch(url, {
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      ...init,
    });

    if (response.status === 401 || response.status === 403) {
      throw new ConnectorUnauthorizedError(
        this.provider,
        `Google Tasks rejected credentials (${response.status})`,
      );
    }

    if (response.status === 429) {
      throw new ConnectorRateLimitedError(
        this.provider,
        `Google Tasks rate limit exceeded (${response.status})`,
      );
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new ConnectorError(
        this.provider,
        `Google Tasks request failed (${response.status}): ${body}`,
      );
    }

    if (response.status === 204) {
      return undefined;
    }

    return response.json();
  }

  private async listTasks(
    pageToken: string | undefined,
    maxResults: number,
  ): Promise<{
    readonly tasks: readonly GoogleTask[];
    readonly nextPageToken?: string;
  }> {
    const params = new URLSearchParams({ maxResults: String(maxResults) });
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const body = (await this.request(
      `/lists/${this.taskListId}/tasks?${params}`,
    )) as GoogleTaskListResponse;

    return {
      tasks: body.items ?? [],
      nextPageToken: body.nextPageToken,
    };
  }

  private async createTask(task: ConnectorTask): Promise<void> {
    await this.request(`/lists/${this.taskListId}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title: task.title,
        notes: task.description,
        status: task.status === "completed" ? "completed" : "needsAction",
      }),
    });
  }

  private async completeTask(externalId: string): Promise<void> {
    await this.request(`/lists/${this.taskListId}/tasks/${externalId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "completed" }),
    });
  }
}
