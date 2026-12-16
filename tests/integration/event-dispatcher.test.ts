import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Connector } from "../../src/integrations/connector.js";
import { EventDispatcher } from "../../src/integrations/event-dispatcher.js";
import { withTransaction } from "../../src/db/transactions.js";
import { createTestDatabase, type TestDatabase } from "../helpers/database.js";

let database: TestDatabase | undefined;
beforeEach(async () => {
  database = await createTestDatabase();
});
afterEach(async () => {
  await database?.close();
  database = undefined;
});

function setup() {
  if (!database) throw new Error("Test database not initialized");
  const pushEvents = vi
    .fn<Connector["pushEvents"]>()
    .mockResolvedValue(undefined);
  const connector: Connector = {
    provider: "google-tasks",
    isConfigured: () => true,
    health: async () => ({
      status: "configured",
      lastSync: null,
      lastCursor: null,
      lastError: null,
    }),
    pullSync: async () => ({ tasks: [], nextCursor: null }),
    pushEvents,
  };
  return {
    pool: database.pool,
    dispatcher: new EventDispatcher(connector.provider),
    connector,
    pushEvents,
  };
}

describe("integration event dispatch", () => {
  it("retries a failed delivery and clears the previous error after success", async () => {
    const { pool, dispatcher, connector, pushEvents } = setup();
    await dispatcher.enqueue(pool, "task.created", { title: "Retry me" });
    pushEvents.mockRejectedValueOnce(new Error("temporary outage"));
    expect(await dispatcher.dispatch(connector, pool)).toEqual({
      dispatched: 0,
      deadLetter: 0,
    });
    const failed = await pool.query(
      "SELECT status, attempts, last_error FROM integration_events",
    );
    expect(failed.rows).toEqual([
      { status: "failed", attempts: 1, last_error: "temporary outage" },
    ]);
    expect(await dispatcher.dispatch(connector, pool)).toEqual({
      dispatched: 1,
      deadLetter: 0,
    });
    expect(
      (await pool.query("SELECT status, last_error FROM integration_events"))
        .rows,
    ).toEqual([{ status: "sent", last_error: null }]);
    await dispatcher.dispatch(connector, pool);
    expect(pushEvents).toHaveBeenCalledTimes(2);
  });

  it("dead-letters repeated failures at the configured attempt limit", async () => {
    const { pool, dispatcher, connector, pushEvents } = setup();
    await dispatcher.enqueue(pool, "task.created", {});
    pushEvents.mockRejectedValue(new Error("provider unavailable"));
    await dispatcher.dispatch(connector, pool, { maxAttempts: 2 });
    expect(
      await dispatcher.dispatch(connector, pool, { maxAttempts: 2 }),
    ).toEqual({ dispatched: 0, deadLetter: 1 });
    expect(
      (await pool.query("SELECT status, attempts FROM integration_events"))
        .rows,
    ).toEqual([{ status: "dead_letter", attempts: 2 }]);
    await dispatcher.dispatch(connector, pool, { maxAttempts: 2 });
    expect(pushEvents).toHaveBeenCalledTimes(2);
  });

  it("holds claims through delivery so overlapping dispatches skip locked events", async () => {
    const { pool, dispatcher, connector, pushEvents } = setup();
    await dispatcher.enqueue(pool, "task.created", {});
    let releaseDelivery!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releaseDelivery = resolve;
    });
    pushEvents.mockImplementationOnce(async () => {
      markStarted();
      await blocked;
    });
    const first = dispatcher.dispatch(connector, pool);
    try {
      await started;
      expect(await dispatcher.dispatch(connector, pool)).toEqual({
        dispatched: 0,
        deadLetter: 0,
      });
    } finally {
      releaseDelivery();
      await first;
    }
    expect(pushEvents).toHaveBeenCalledTimes(1);
    expect(
      (await pool.query("SELECT status FROM integration_events")).rows,
    ).toEqual([{ status: "sent" }]);
  });

  it("propagates database failures without automatically repeating provider delivery", async () => {
    const { pool, dispatcher, connector, pushEvents } = setup();
    await dispatcher.enqueue(pool, "task.created", {});
    await pool.query(`
      CREATE FUNCTION reject_sent_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.status = 'sent' THEN
          RAISE EXCEPTION 'simulated serialization failure' USING ERRCODE = '40001';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER reject_sent BEFORE UPDATE ON integration_events
      FOR EACH ROW EXECUTE FUNCTION reject_sent_update();
    `);
    await expect(dispatcher.dispatch(connector, pool)).rejects.toMatchObject({
      code: "40001",
    });
    expect(pushEvents).toHaveBeenCalledTimes(1);
    expect(
      (await pool.query("SELECT status FROM integration_events")).rows,
    ).toEqual([{ status: "pending" }]);
  });

  it("respects provider isolation and batch limits", async () => {
    const { pool, dispatcher, connector, pushEvents } = setup();
    await new EventDispatcher("other").enqueue(pool, "task.created", {});
    await dispatcher.enqueue(pool, "task.created", {});
    await dispatcher.enqueue(pool, "task.created", {});
    expect(
      await dispatcher.dispatch(connector, pool, { batchSize: 1 }),
    ).toEqual({ dispatched: 1, deadLetter: 0 });
    expect(pushEvents).toHaveBeenCalledTimes(1);
    expect(
      (
        await pool.query(
          "SELECT status FROM integration_events WHERE provider = 'other'",
        )
      ).rows,
    ).toEqual([{ status: "pending" }]);
  });

  it("rolls back enqueued events with the caller's business transaction", async () => {
    const { pool, dispatcher } = setup();
    await expect(
      withTransaction(pool, async (client) => {
        await dispatcher.enqueue(client, "task.created", {});
        throw new Error("business operation failed");
      }),
    ).rejects.toThrow("business operation failed");
    expect((await pool.query("SELECT * FROM integration_events")).rows).toEqual(
      [],
    );
  });
});
