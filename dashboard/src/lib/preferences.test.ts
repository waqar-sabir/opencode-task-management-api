import { describe, expect, it, vi } from "vitest";
import {
  defaultPreferences,
  readPreferences,
  writePreferences,
  orderTasks,
  moveTask,
  PREFERENCES_KEY,
} from "./preferences";
import { makeTask } from "../test/fixtures";
describe("browser display preferences", () => {
  it("defaults on missing, malformed, or unsupported data", () => {
    expect(readPreferences()).toEqual(defaultPreferences());
    for (const raw of [
      "{",
      "null",
      "[]",
      '{"version":2}',
      '{"version":1,"theme":"invalid","order":"wrong","presets":null}',
    ]) {
      localStorage.setItem(PREFERENCES_KEY, raw);
      expect(readPreferences()).toEqual(defaultPreferences());
    }
  });
  it("allowlists preferences and excludes search text or task content", () => {
    const preferences = {
      ...defaultPreferences(),
      theme: "dark" as const,
      order: ["id"],
      presets: [{ name: "Legacy view" }],
      q: "Private search",
      title: "Private task",
    };
    expect(writePreferences(preferences)).toBe(true);
    expect(localStorage.getItem(PREFERENCES_KEY)).not.toContain("Private");
    expect(readPreferences()).toEqual({
      ...defaultPreferences(),
      theme: "dark",
      order: ["id"],
    });
  });
  it("sanitizes stored order and caps collection size", () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        theme: "light",
        order: [null, "", 42, "x".repeat(129), "a", "a", "b"],
      }),
    );
    expect(readPreferences()).toMatchObject({
      theme: "light",
      order: ["a", "b"],
    });
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        order: Array.from({ length: 10001 }, (_, i) => String(i)),
      }),
    );
    expect(readPreferences().order).toHaveLength(10000);
    expect(readPreferences()).not.toHaveProperty("presets");
  });
  it("handles blocked storage without throwing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Blocked");
    });
    expect(readPreferences()).toEqual(defaultPreferences());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Quota");
    });
    expect(writePreferences(defaultPreferences())).toBe(false);
  });
  it("reorders only visible IDs, retaining API order for unranked items", () => {
    const tasks = [
      makeTask({ id: "a" }),
      makeTask({ id: "b" }),
      makeTask({ id: "c" }),
    ];
    expect(orderTasks(tasks, ["b"]).map((task) => task.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(moveTask(tasks, "a", "c", ["hidden", "b"])).toEqual([
      "b",
      "c",
      "a",
      "hidden",
    ]);
    expect(moveTask(tasks, "missing", "c", ["hidden"])).toEqual(["hidden"]);
    expect(moveTask(tasks, "a", "missing", [])).toEqual([]);
    expect(moveTask(tasks, "a", "a", [])).toEqual([]);
    expect(tasks.map((task) => task.id)).toEqual(["a", "b", "c"]);
  });
});
