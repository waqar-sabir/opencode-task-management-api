import { pino } from "pino";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app.js";
import type { TaskRepository } from "../../../src/repositories/task-repository.js";
const repository = {
  list: async () => ({ items: [], total: 0 }),
} as unknown as TaskRepository;
function app(options: {
  enabled: boolean;
  max: number;
  windowMs: number;
  now: () => number;
}) {
  return createApp({
    repository,
    logger: pino({ level: "silent" }),
    healthCheck: () => undefined,
    rateLimit: options,
  });
}
describe("API rate limits", () => {
  it("limits at the boundary, returns Retry-After, and resets at expiry", async () => {
    let time = 0;
    const api = app({ enabled: true, max: 2, windowMs: 2000, now: () => time });
    expect((await request(api).get("/api/v1/tasks")).status).toBe(200);
    time = 500;
    expect((await request(api).get("/api/v1/tasks")).status).toBe(200);
    const rejected = await request(api).get("/api/v1/tasks");
    expect(rejected.status).toBe(429);
    expect(rejected.headers["retry-after"]).toBe("2");
    expect(rejected.body.error.code).toBe("RATE_LIMITED");
    expect((await request(api).get("/healthz")).status).toBe(200);
    time = 2000;
    expect((await request(api).get("/api/v1/tasks")).status).toBe(200);
  });
  it("keeps apps independent and does not trust spoofed forwarded addresses", async () => {
    const options = { enabled: true, max: 1, windowMs: 1000, now: () => 0 };
    const a = app(options),
      b = app(options);
    expect(
      (
        await request(a)
          .get("/api/v1/tasks")
          .set("X-Forwarded-For", "192.0.2.1")
      ).status,
    ).toBe(200);
    expect(
      (
        await request(a)
          .get("/api/v1/tasks")
          .set("X-Forwarded-For", "192.0.2.2")
      ).status,
    ).toBe(429);
    expect((await request(b).get("/api/v1/tasks")).status).toBe(200);
  });
  it("can be disabled and runs before parsing request bodies", async () => {
    const disabled = app({
      enabled: false,
      max: 1,
      windowMs: 1000,
      now: () => 0,
    });
    for (let i = 0; i < 3; i++)
      expect((await request(disabled).get("/api/v1/tasks")).status).toBe(200);
    const limited = app({
      enabled: true,
      max: 1,
      windowMs: 1000,
      now: () => 0,
    });
    await request(limited).get("/api/v1/tasks");
    expect(
      (
        await request(limited)
          .post("/api/v1/tasks")
          .set("Content-Type", "application/json")
          .send("{")
      ).status,
    ).toBe(429);
  });
});
