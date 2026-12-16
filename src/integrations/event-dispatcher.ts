/**
 * Event dispatcher backed by a transactional outbox table.
 *
 * Provider events are written to the `integration_events` table in the same
 * transaction as the business change they describe, so an event is never lost
 * when the rest of the system fails midway through a sync.
 *
 * Dispatch claims pending events with `FOR UPDATE SKIP LOCKED`, retries on
 * failure, and moves repeatedly failing events to a dead-letter queue.
 */

import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { withTransaction } from "../db/transactions.js";
import type { Connector } from "./connector.js";

export type EventStatus = "pending" | "sent" | "failed" | "dead_letter";

export type OutboxEvent = {
  readonly id: string;
  readonly provider: string;
  readonly type: string;
  readonly payload: unknown;
  readonly status: EventStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type DispatchResult = {
  readonly dispatched: number;
  readonly deadLetter: number;
};

type Queryable = Pick<Pool | PoolClient, "query">;

export class EventDispatcher {
  readonly provider: string;

  constructor(provider: string) {
    this.provider = provider;
  }

  /**
   * Enqueue an event on a connection that is part of the caller's transaction.
   * The caller must hold `database` within a transaction so the event and the
   * business change commit or roll back together.
   */
  async enqueue(
    database: Queryable,
    type: string,
    payload: unknown,
  ): Promise<void> {
    await database.query(
      `INSERT INTO integration_events (id, provider, type, payload)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), this.provider, type, JSON.stringify(payload)],
    );
  }

  /**
   * Claim pending events for this provider, attempt delivery through the
   * connector, and mark them sent, failed, or dead-lettered.
   */
  async dispatch(
    connector: Connector,
    pool: Pool,
    options: {
      readonly batchSize?: number;
      readonly maxAttempts?: number;
    } = {},
  ): Promise<DispatchResult> {
    const batchSize = options.batchSize ?? 100;
    const maxAttempts = options.maxAttempts ?? 5;

    return withTransaction(
      pool,
      async (database) => {
        let dispatched = 0;
        let deadLetter = 0;

        // Claim pending events without blocking other dispatchers.
        const claimed = await database.query<{
          id: string;
          provider: string;
          type: string;
          payload: unknown;
          status: EventStatus;
          attempts: number;
          last_error: string | null;
          created_at: string;
          updated_at: string;
        }>(
          `SELECT id, provider, type, payload, status, attempts, last_error, created_at, updated_at
       FROM integration_events
       WHERE provider = $1 AND status IN ('pending', 'failed') AND attempts < $3
       ORDER BY created_at ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
          [this.provider, batchSize, maxAttempts],
        );

        for (const row of claimed.rows) {
          const event: OutboxEvent = {
            id: row.id,
            provider: row.provider,
            type: row.type,
            payload: row.payload,
            status: row.status,
            attempts: row.attempts,
            lastError: row.last_error,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
          try {
            await connector.pushEvents([event]);
          } catch (error) {
            const lastError =
              error instanceof Error ? error.message : String(error);
            const nextAttempts = event.attempts + 1;

            if (nextAttempts >= maxAttempts) {
              await database.query(
                `UPDATE integration_events
             SET status = 'dead_letter', attempts = $1, last_error = $2, updated_at = now()
             WHERE id = $3`,
                [nextAttempts, lastError, event.id],
              );
              deadLetter += 1;
            } else {
              await database.query(
                `UPDATE integration_events
             SET status = 'failed', attempts = $1, last_error = $2, updated_at = now()
             WHERE id = $3`,
                [nextAttempts, lastError, event.id],
              );
            }
            continue;
          }
          await database.query(
            `UPDATE integration_events
         SET status = 'sent', last_error = NULL, updated_at = now()
         WHERE id = $1`,
            [event.id],
          );
          dispatched += 1;
        }

        return { dispatched, deadLetter };
      },
      { retries: 0 },
    );
  }
}
