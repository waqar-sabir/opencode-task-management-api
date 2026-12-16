import { randomUUID } from "node:crypto";
import { pino } from "pino";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { PostgresTaskRepository } from "../../src/db/postgres-task-repository.js";
import type { Task } from "../../src/schemas/task.js";
import { createTestDatabase, type TestDatabase } from "../helpers/database.js";

let database: TestDatabase | undefined;
let repository: PostgresTaskRepository;
let app: ReturnType<typeof createApp>;
beforeEach(async () => {
  database = await createTestDatabase();
  repository = new PostgresTaskRepository(database.pool);
  app = createApp({
    repository,
    logger: pino({ level: "silent" }),
    healthCheck: () => undefined,
  });
});
afterEach(async () => {
  await database?.close();
  database = undefined;
});
const base = "/api/v1/tasks";
async function create(title = "Task", fields: Record<string, unknown> = {}) {
  const result = await request(app)
    .post(base)
    .send({ title, ...fields });
  expect(result.status).toBe(201);
  return result.body as Task;
}
function savedTask(overrides: Partial<Task> = {}): Task {
  return {
    id: randomUUID(),
    title: "Restored",
    description: "😀 whole record",
    priority: "high",
    dueAt: "2027-01-01T00:00:00.000Z",
    status: "completed",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
    completedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}
function importFile(value: string) {
  return request(app)
    .post(`${base}/import`)
    .set("Content-Type", "application/x-ndjson")
    .send(value);
}

describe("metadata", () => {
  it("defaults metadata and accepts zoned due dates", async () => {
    expect(await create()).toMatchObject({ priority: "medium", dueAt: null });
    const task = await create("Dated", {
      priority: "high",
      dueAt: "2027-01-01T05:00:00+05:00",
    });
    expect(task).toMatchObject({
      priority: "high",
      dueAt: "2027-01-01T00:00:00.000Z",
    });
    expect(
      (
        await request(app)
          .patch(`${base}/${task.id}`)
          .send({ priority: "low", dueAt: null })
      ).body,
    ).toMatchObject({ priority: "low", dueAt: null });
  });
  it.each([
    { priority: "urgent" },
    { priority: null },
    { dueAt: "tomorrow" },
    { dueAt: "2027-01-01T01:00:00" },
  ])("rejects invalid metadata %o", async (fields) => {
    expect(
      (
        await request(app)
          .post(base)
          .send({ title: "Task", ...fields })
      ).status,
    ).toBe(400);
  });
  it("filters inclusive due bounds together with status, priority and search", async () => {
    await create("Needle", { priority: "high", dueAt: "2027-01-01T00:00:00Z" });
    await create("Needle", { priority: "low", dueAt: "2027-01-01T00:00:00Z" });
    await create("Needle", { priority: "high" });
    const page = await request(app).get(base).query({
      q: "needle",
      status: "todo",
      priority: "high",
      dueAfter: "2027-01-01T00:00:00Z",
      dueBefore: "2027-01-01T00:00:00Z",
    });
    expect(page.status).toBe(200);
    expect(page.body.total).toBe(1);
    expect(
      (
        await request(app).get(base).query({
          dueAfter: "2028-01-01T00:00:00Z",
          dueBefore: "2027-01-01T00:00:00Z",
        })
      ).status,
    ).toBe(400);
  });
});

describe("cursor pagination", () => {
  async function seed() {
    for (let i = 0; i < 5; i++)
      await repository.create({
        id: randomUUID(),
        title: `Task ${i}`,
        description: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      });
  }
  it.each(["asc", "desc"])(
    "traverses tied timestamps in %s order",
    async (order) => {
      await seed();
      const ids: string[] = [];
      let cursor: string | null = null;
      do {
        const result = await request(app)
          .get(base)
          .query({
            pagination: "cursor",
            order,
            limit: 2,
            ...(cursor ? { cursor } : {}),
          });
        expect(result.status).toBe(200);
        expect(result.body).not.toHaveProperty("total");
        ids.push(...result.body.items.map((task: Task) => task.id));
        cursor = result.body.nextCursor;
        expect(result.body.hasMore).toBe(cursor !== null);
      } while (cursor);
      expect(ids).toHaveLength(5);
      expect(new Set(ids).size).toBe(5);
      expect(ids).toEqual(
        [...ids].sort((a, b) =>
          order === "asc" ? a.localeCompare(b) : b.localeCompare(a),
        ),
      );
    },
  );
  it("continues after deletion of the boundary and skips new earlier rows", async () => {
    await seed();
    const first = await request(app)
      .get(base)
      .query({ pagination: "cursor", order: "asc", limit: 2 });
    const last = first.body.items[1] as Task;
    await repository.delete(last.id);
    await repository.create({
      id: randomUUID(),
      title: "Earlier",
      description: "",
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-01T00:00:00.000Z",
    });
    const next = await request(app).get(base).query({
      pagination: "cursor",
      order: "asc",
      limit: 100,
      cursor: first.body.nextCursor,
    });
    expect(next.status).toBe(200);
    expect(next.body.items).toHaveLength(3);
  });
  it("binds tokens to filters and direction", async () => {
    await seed();
    const first = await request(app)
      .get(base)
      .query({ pagination: "cursor", limit: 1 });
    for (const extra of [
      { q: "changed" },
      { status: "todo" },
      { priority: "high" },
      { order: "asc" },
    ]) {
      expect(
        (
          await request(app)
            .get(base)
            .query({
              pagination: "cursor",
              cursor: first.body.nextCursor,
              ...extra,
            })
        ).status,
      ).toBe(400);
    }
  });
  it.each([
    { page: 1 },
    { sort: "title" },
    { sort: "updatedAt" },
    { cursor: "!!!" },
    { cursor: "e30" },
    { dueAfter: "2028-01-01T00:00:00Z", dueBefore: "2027-01-01T00:00:00Z" },
  ])("rejects incompatible or malformed cursor queries %o", async (query) => {
    expect(
      (
        await request(app)
          .get(base)
          .query({ pagination: "cursor", ...query })
      ).status,
    ).toBe(400);
  });
  it("handles an empty list and combines cursor filters", async () => {
    expect(
      (await request(app).get(base).query({ pagination: "cursor" })).body,
    ).toEqual({ items: [], limit: 20, hasMore: false, nextCursor: null });
    await create("Needle", { priority: "high", dueAt: "2027-01-01T00:00:00Z" });
    await create("Different");
    const result = await request(app).get(base).query({
      pagination: "cursor",
      q: "needle",
      priority: "high",
      status: "todo",
      dueBefore: "2028-01-01T00:00:00Z",
    });
    expect(result.body.items).toHaveLength(1);
  });
});

describe("bulk operations", () => {
  it("creates and updates metadata in input order", async () => {
    const created = await request(app)
      .post(`${base}/bulk`)
      .send([{ title: "First" }, { title: "Second", priority: "high" }]);
    expect(created.status).toBe(201);
    expect(created.body.items.map((task: Task) => task.title)).toEqual([
      "First",
      "Second",
    ]);
    const ids = created.body.items.map((task: Task) => task.id) as string[];
    const updated = await request(app)
      .patch(`${base}/bulk`)
      .send([
        { id: ids[1], patch: { title: "Second changed", dueAt: null } },
        { id: ids[0], patch: { priority: "low" } },
      ]);
    expect(updated.status).toBe(200);
    expect(updated.body.items.map((task: Task) => task.id)).toEqual([
      ids[1],
      ids[0],
    ]);
  });
  it.each([
    { batch: [] },
    { batch: [{ title: "Valid" }, { title: " " }] },
    { batch: Array.from({ length: 101 }, () => ({ title: "Task" })) },
  ])("rejects invalid batches without writes", async ({ batch }) => {
    expect((await request(app).post(`${base}/bulk`).send(batch)).status).toBe(
      400,
    );
    expect((await request(app).get(base)).body.total).toBe(0);
  });
  it("accepts 100 entries but still enforces the JSON byte cap", async () => {
    expect(
      (
        await request(app)
          .post(`${base}/bulk`)
          .send(Array.from({ length: 100 }, () => ({ title: "Task" })))
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`${base}/bulk`)
          .send(
            Array.from({ length: 100 }, () => ({
              title: "Task",
              description: "x".repeat(2000),
            })),
          )
      ).status,
    ).toBe(413);
  });
  it("rolls back earlier updates when a later database update fails", async () => {
    const first = await create("First"),
      second = await create("Second");
    await database!.pool.query(
      `CREATE FUNCTION reject_bad_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.title='Bad' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_bad_update BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION reject_bad_update();`,
    );
    const result = await request(app)
      .patch(`${base}/bulk`)
      .send([
        { id: first.id, patch: { title: "Changed" } },
        { id: second.id, patch: { title: "Bad" } },
      ]);
    expect(result.status).toBe(500);
    expect((await repository.findById(first.id))?.title).toBe("First");
  });
  it("rolls back a batch with missing IDs and reports the failing index", async () => {
    const task = await create("Original");
    const result = await request(app)
      .patch(`${base}/bulk`)
      .send([
        { id: task.id, patch: { title: "Changed" } },
        { id: randomUUID(), patch: { title: "Missing" } },
      ]);
    expect(result.status).toBe(404);
    expect(result.body.error.details[0].path).toBe("1.id");
    expect((await repository.findById(task.id))?.title).toBe("Original");
  });
  it("rejects duplicate update IDs and an empty patch", async () => {
    const task = await create();
    const entries = [
      { id: task.id, patch: { title: "A" } },
      { id: task.id, patch: { title: "B" } },
    ];
    expect(
      (await request(app).patch(`${base}/bulk`).send(entries)).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`${base}/bulk`)
          .send([{ id: task.id, patch: {} }])
      ).status,
    ).toBe(400);
  });
  it("rolls back database failures in a bulk create", async () => {
    await database!.pool.query(
      `CREATE FUNCTION reject_bad_task() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.title='Bad' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END; $$; CREATE TRIGGER reject_bad_task BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION reject_bad_task();`,
    );
    expect(
      (
        await request(app)
          .post(`${base}/bulk`)
          .send([{ title: "Good" }, { title: "Bad" }])
      ).status,
    ).toBe(500);
    expect((await request(app).get(base)).body.total).toBe(0);
  });
});

describe("NDJSON restore and export", () => {
  it("preserves every field and recomputes search columns", async () => {
    const task = savedTask();
    expect((await importFile(JSON.stringify(task) + "\n")).body).toEqual({
      imported: 1,
    });
    expect(await repository.findById(task.id)).toEqual(task);
    const exported = await request(app).get(`${base}/export`);
    expect(exported.status).toBe(200);
    expect(exported.headers["content-type"]).toContain("application/x-ndjson");
    expect(JSON.parse(exported.text.trim())).toEqual(task);
    expect(
      (await request(app).get(base).query({ q: "whole" })).body.total,
    ).toBe(1);
  });
  it("keeps restored future timestamps consistent when editing and completing", async () => {
    const task = savedTask({
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-02T00:00:00.000Z",
      status: "todo",
      completedAt: null,
    });
    expect((await importFile(JSON.stringify(task))).status).toBe(201);
    const edited = await request(app)
      .patch(`${base}/${task.id}`)
      .send({ title: "Edited" });
    expect(edited.status).toBe(200);
    expect(edited.body.updatedAt).toBe(task.updatedAt);
    const completed = await request(app).post(`${base}/${task.id}/complete`);
    expect(completed.status).toBe(200);
    expect(completed.body.completedAt).toBe(task.updatedAt);
    expect(completed.body.updatedAt).toBe(task.updatedAt);
  });
  it("exports in a consistent snapshot with bounded batches", async () => {
    const first = await create("First");
    const stream = repository.exportTasks()[Symbol.asyncIterator]();
    try {
      expect((await stream.next()).value?.id).toBe(first.id);
      await create("Later");
      expect((await stream.next()).done).toBe(true);
    } finally {
      await stream.return?.();
    }
  });
  it("round-trips between isolated schemas and handles multiple chunks", async () => {
    const tasks = Array.from({ length: 501 }, () =>
      savedTask({ id: randomUUID() }),
    );
    expect(
      (await importFile(tasks.map((task) => JSON.stringify(task)).join("\r\n")))
        .body,
    ).toEqual({ imported: 501 });
    const exported = await request(app).get(`${base}/export`);
    const other = await createTestDatabase();
    try {
      const otherApp = createApp({
        repository: new PostgresTaskRepository(other.pool),
        logger: pino({ level: "silent" }),
        healthCheck: () => undefined,
      });
      expect(
        (
          await request(otherApp)
            .post(`${base}/import`)
            .set("Content-Type", "application/x-ndjson")
            .send(exported.text)
        ).body,
      ).toEqual({ imported: 501 });
      const again = await request(otherApp).get(`${base}/export`);
      expect(again.text).toBe(exported.text);
    } finally {
      await other.close();
    }
  });
  it("rejects conflicting IDs without partial import", async () => {
    const existing = await create();
    const earlier = savedTask();
    const conflict = savedTask({ id: existing.id });
    expect(
      (
        await importFile(
          JSON.stringify(earlier) + "\n" + JSON.stringify(conflict),
        )
      ).status,
    ).toBe(409);
    expect(await repository.findById(earlier.id)).toBeNull();
    expect(await repository.findById(existing.id)).toEqual(existing);
  });
  it("rolls back earlier chunks if the final import chunk conflicts", async () => {
    const existing = await create();
    const tasks = Array.from({ length: 500 }, () => savedTask());
    tasks.push(savedTask({ id: existing.id }));
    expect(
      (await importFile(tasks.map((task) => JSON.stringify(task)).join("\n")))
        .status,
    ).toBe(409);
    expect((await request(app).get(base)).body.total).toBe(1);
  });
  it.each(["", "\n", "{broken", JSON.stringify({ title: "Private title" })])(
    "rejects invalid content without writing: %s",
    async (text) => {
      const result = await importFile(text);
      expect(result.status).toBe(400);
      expect(result.body.error.message).not.toContain("Private title");
      expect((await request(app).get(base)).body.total).toBe(0);
    },
  );
  it("validates the final line before opening a transaction", async () => {
    const result = await importFile(JSON.stringify(savedTask()) + "\n{");
    expect(result.status).toBe(400);
    expect(result.body.error.details[0].path).toBe("line.2");
    expect((await request(app).get(base)).body.total).toBe(0);
  });
  it("rejects duplicate file IDs, invalid states, and oversized lines", async () => {
    const task = savedTask();
    expect(
      (await importFile(JSON.stringify(task) + "\n" + JSON.stringify(task)))
        .status,
    ).toBe(400);
    expect(
      (await importFile(JSON.stringify({ ...task, completedAt: null }))).status,
    ).toBe(400);
    expect(
      (await importFile(JSON.stringify({ ...task, title: " padded " }))).status,
    ).toBe(400);
    expect((await importFile(" ".repeat(262145))).status).toBe(413);
  });
  it("enforces NDJSON media type and rejects encodings", async () => {
    expect(
      (await request(app).post(`${base}/import`).send(savedTask())).status,
    ).toBe(415);
    expect(
      (
        await importFile(JSON.stringify(savedTask())).set(
          "Content-Encoding",
          "gzip",
        )
      ).status,
    ).toBe(415);
  });
  it("accepts canonical route aliases and UTF-8, rejects other charsets", async () => {
    expect(
      (
        await request(app)
          .post(`${base}/import/`)
          .set("Content-Type", "application/x-ndjson; charset=utf-8")
          .send(JSON.stringify(savedTask()))
      ).status,
    ).toBe(201);
    expect(
      (
        await request(app)
          .post(`${base}/import`)
          .set("Content-Type", "application/x-ndjson; charset=latin1")
          .send(JSON.stringify(savedTask()))
      ).status,
    ).toBe(415);
  });
  it("exports an empty database as an empty NDJSON file", async () => {
    const result = await request(app).get(`${base}/export`);
    expect(result.status).toBe(200);
    expect(result.text).toBe("");
  });
});
