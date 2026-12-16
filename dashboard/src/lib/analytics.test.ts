import { describe, expect, it } from "vitest";
import { summarize } from "./analytics";
import { makeTask } from "../test/fixtures";
const now = new Date(2026, 11, 16, 12);
const today = new Date(2026, 11, 16, 10).toISOString(),
  tomorrow = new Date(2026, 11, 17, 10).toISOString();
describe("current task analytics", () => {
  it("handles an empty dataset with bounded calendar windows", () => {
    const result = summarize([], now);
    expect(result.total).toBe(0);
    expect(result.cohorts).toHaveLength(14);
    expect(result.dueDays).toHaveLength(28);
    expect(result.byPriority).toEqual({ low: 0, medium: 0, high: 0 });
    expect(result.cohorts.every((day) => day.rate === 0)).toBe(true);
  });
  it("computes creation cohorts, priorities and only open upcoming deadlines", () => {
    const tasks = [
      makeTask({ priority: "high", createdAt: today, dueAt: tomorrow }),
      makeTask({
        priority: "low",
        createdAt: today,
        status: "completed",
        completedAt: today,
        dueAt: tomorrow,
      }),
      makeTask({
        priority: "medium",
        createdAt: "2020-01-01T00:00:00.000Z",
        dueAt: "2020-01-01T00:00:00.000Z",
      }),
      makeTask({ priority: "high", createdAt: today, dueAt: null }),
    ];
    const result = summarize(tasks, now);
    expect(result.total).toBe(4);
    expect(result.completed).toBe(1);
    expect(result.byPriority).toEqual({ high: 2, medium: 1, low: 1 });
    expect(result.cohorts.at(-1)).toMatchObject({
      created: 3,
      completed: 1,
      rate: 33,
    });
    expect(result.dueDays[1]?.due).toBe(1);
  });
});
