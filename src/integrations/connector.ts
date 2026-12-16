/**
 * Connector contract for external provider integrations.
 *
 * Integrations connect external task and messaging providers (GitHub, Google Tasks,
 * Slack, Notion, MCP servers, and n8n) without changing the task API. Connector logic
 * never imports task services or repositories.
 *
 * Each connector is an independent module that:
 *   - Reads validated configuration and secrets through its own entry point;
 *   - Normalizes provider task data into the task model and back again;
 *   - Pulls syncs external tasks using a stored cursor;
 *   - Pushes task events to the provider through a transactional outbox;
 *   - Never destabilizes the task core — a provider outage never makes task CRUD
 *     unavailable.
 */

export type IntegrationStatus = "configured" | "syncing" | "error" | "disabled";

export type IntegrationHealth = {
  readonly status: IntegrationStatus;
  readonly lastSync: string | null;
  readonly lastCursor: string | null;
  readonly lastError: string | null;
};

/**
 * A task record in the task model shape. This is deliberately decoupled from the
 * task repository/task service types so connectors never import them.
 */
export type ConnectorTask = {
  readonly externalId: string;
  readonly title: string;
  readonly description: string;
  readonly status: "todo" | "completed";
  readonly updatedAt: string | null;
};

/**
 * An outbound event a connector must deliver to its provider. Kept deliberately
 * plain so connectors never import from `src/integrations/event-dispatcher`.
 */
export type ConnectorEvent = {
  readonly id: string;
  readonly type: string;
  readonly payload: unknown;
};

/**
 * Every connector implements this contract. Methods return plain data and never
 * import from `src/services` or `src/repositories`.
 */
export interface Connector {
  /** Provider name shown in logs and health reports. */
  readonly provider: string;

  /** Validate connector config and return whether it is usable. */
  isConfigured(): boolean;

  /** Report per-integration health without affecting task health. */
  health(): Promise<IntegrationHealth>;

  /** Pull-sync external tasks using a stored cursor. */
  pullSync(cursor?: string | null): Promise<{
    readonly tasks: readonly ConnectorTask[];
    readonly nextCursor: string | null;
  }>;

  /** Push task events to the provider through the transactional outbox. */
  pushEvents(events: readonly ConnectorEvent[]): Promise<void>;
}

/** Base error for connector failures. */
export class ConnectorError extends Error {
  readonly provider: string;
  constructor(provider: string, message: string, cause?: unknown) {
    super(message);
    this.name = "ConnectorError";
    this.provider = provider;
    this.cause = cause;
  }
}

/** Thrown when a provider returns a rate-limit response. */
export class ConnectorRateLimitedError extends ConnectorError {
  constructor(provider: string, message: string, cause?: unknown) {
    super(provider, message, cause);
    this.name = "ConnectorRateLimitedError";
  }
}

/** Thrown when connector credentials are missing or invalid. */
export class ConnectorUnauthorizedError extends ConnectorError {
  constructor(provider: string, message: string, cause?: unknown) {
    super(provider, message, cause);
    this.name = "ConnectorUnauthorizedError";
  }
}
