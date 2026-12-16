import { randomUUID } from "node:crypto";
import { pino } from "pino";
import request from "supertest";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { PostgresTaskRepository } from "../../src/db/postgres-task-repository.js";
import { PostgresSubtaskRepository } from "../../src/db/postgres-subtask-repository.js";
import { createTestDatabase, type TestDatabase } from "../helpers/database.js";
let database: TestDatabase | undefined;
let app: ReturnType<typeof createApp>;
let parent: string;
const base = "/api/v1/tasks";
beforeEach(async () => {
  database = await createTestDatabase();
  app = createApp({
    repository: new PostgresTaskRepository(database.pool),
    subtaskRepository: new PostgresSubtaskRepository(database.pool),
    logger: pino({ level: "silent" }),
    healthCheck: () => undefined,
  });
  parent = (await request(app).post(base).send({ title: "Parent" })).body.id;
});
afterEach(async () => {
  await database?.close();
  database = undefined;
});
describe("durable subtasks", () => {
  it("creates, lists, renames, checks, reopens and deletes a subtask", async () => {
    const path = `${base}/${parent}/subtasks`;
    const created = await request(app).post(path).send({ title: "  Child  " });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      taskId: parent,
      title: "Child",
      completed: false,
    });
    expect(created.headers.location).toBe(`${path}/${created.body.id}`);
    expect((await request(app).get(path)).body.items).toEqual([created.body]);
    const patched = await request(app)
      .patch(`${path}/${created.body.id}`)
      .send({ title: "Renamed", completed: true });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ title: "Renamed", completed: true });
    expect(
      (
        await request(app)
          .patch(`${path}/${created.body.id}`)
          .send({ completed: false })
      ).body.completed,
    ).toBe(false);
    expect(
      (await request(app).delete(`${path}/${created.body.id}`)).status,
    ).toBe(204);
    expect((await request(app).get(path)).body.items).toEqual([]);
    expect(
      (await request(app).delete(`${path}/${created.body.id}`)).status,
    ).toBe(404);
  });
  it("keeps parent completion independent and cascades parent deletion", async () => {
    const path = `${base}/${parent}/subtasks`;
    const child = (await request(app).post(path).send({ title: "Open" })).body;
    expect((await request(app).post(`${base}/${parent}/complete`)).status).toBe(
      200,
    );
    expect(
      (
        await request(app)
          .patch(`${path}/${child.id}`)
          .send({ completed: true })
      ).status,
    ).toBe(200);
    await request(app).delete(`${base}/${parent}`);
    expect((await database!.pool.query("SELECT * FROM subtasks")).rows).toEqual(
      [],
    );
    expect((await request(app).get(path)).status).toBe(404);
  });
  it("rejects invalid bodies, IDs, queries, and cross-parent access", async () => {
    const path = `${base}/${parent}/subtasks`;
    for (const body of [
      { title: " " },
      { title: "x".repeat(201) },
      { title: "Child", completed: true },
      { title: "Child", id: randomUUID() },
    ])
      expect((await request(app).post(path).send(body)).status).toBe(400);
    const child = (
      await request(app)
        .post(path)
        .send({ title: "😀".repeat(200) })
    ).body;
    expect(
      (await request(app).patch(`${path}/${child.id}`).send({})).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(`${path}/${child.id}`)
          .send({ completed: "yes" })
      ).status,
    ).toBe(400);
    expect((await request(app).get(`${path}?extra=1`)).status).toBe(400);
    expect(
      (await request(app).get(path).send({ unexpected: true })).status,
    ).toBe(400);
    expect((await request(app).get(`${base}/invalid/subtasks`)).status).toBe(
      400,
    );
    expect(
      (await request(app).get(`${base}/${randomUUID()}/subtasks`)).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`${base}/${randomUUID()}/subtasks`)
          .send({ title: "Child" })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`${base}/${randomUUID()}/subtasks/${child.id}`)
          .send({ completed: true })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`${path}/${child.id}`)
          .send({ unexpected: true })
      ).status,
    ).toBe(400);
  });
  it("enforces the 50-child cap under concurrent creates", async () => {
    const repo = new PostgresSubtaskRepository(database!.pool);
    const now = new Date().toISOString();
    for (let i = 0; i < 49; i++)
      await repo.create(parent, randomUUID(), `Child ${i}`, now);
    const path = `${base}/${parent}/subtasks`;
    const results = await Promise.all([
      request(app).post(path).send({ title: "One" }),
      request(app).post(path).send({ title: "Two" }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect((await request(app).get(path)).body.items).toHaveLength(50);
  });
  it("preserves subtasks across database reconnection and backup/restore", async () => {
    const path = `${base}/${parent}/subtasks`;
    await request(app).post(path).send({ title: "Persistent" });
    const exported = await request(app).get(`${base}/export`);
    expect(JSON.parse(exported.text).subtasks[0].title).toBe("Persistent");
    await database!.reconnect();
    const children = await new PostgresSubtaskRepository(database!.pool).list(
      parent,
    );
    expect(children).toHaveLength(1);
    await database!.pool.query("DELETE FROM tasks");
    app = createApp({
      repository: new PostgresTaskRepository(database!.pool),
      subtaskRepository: new PostgresSubtaskRepository(database!.pool),
      logger: pino({ level: "silent" }),
      healthCheck: () => undefined,
    });
    expect(
      (
        await request(app)
          .post(`${base}/import`)
          .set("Content-Type", "application/x-ndjson")
          .send(exported.text)
      ).status,
    ).toBe(201);
    expect((await request(app).get(path)).body.items).toEqual(children);
  });
  it("validates backup child membership and rolls back child ID conflicts", async () => {
    const path = `${base}/${parent}/subtasks`;
    await request(app).post(path).send({ title: "Existing" });
    const record = JSON.parse((await request(app).get(`${base}/export`)).text);
    const otherId = randomUUID();
    const conflicting = {
      ...record,
      id: otherId,
      subtasks: record.subtasks.map((child: Record<string, unknown>) => ({
        ...child,
        taskId: otherId,
      })),
    };
    expect(
      (
        await request(app)
          .post(`${base}/import`)
          .set("Content-Type", "application/x-ndjson")
          .send(JSON.stringify(conflicting))
      ).status,
    ).toBe(409);
    expect((await request(app).get(`${base}/${otherId}`)).status).toBe(404);
    conflicting.subtasks[0].taskId = parent;
    expect(
      (
        await request(app)
          .post(`${base}/import`)
          .set("Content-Type", "application/x-ndjson")
          .send(JSON.stringify(conflicting))
      ).status,
    ).toBe(400);
  });
});
