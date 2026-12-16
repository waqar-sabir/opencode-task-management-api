import { describe, expect, it } from "vitest";
import { toLocalInput, fromLocalInput } from "./dates";
import { validateTaskForm } from "./validation";
describe("local due date editing", () => {
  it("converts local minutes to UTC without timezone assumptions", () => {
    const local = "2027-01-02T09:30";
    expect(toLocalInput(fromLocalInput(local))).toBe(local);
  });
  it("handles cleared or invalid dates", () => {
    expect(toLocalInput(null)).toBe("");
    expect(toLocalInput("bad")).toBe("");
    expect(fromLocalInput("")).toBeNull();
    expect(() => fromLocalInput("bad")).toThrow();
    expect(
      validateTaskForm({ title: "Task", description: "", dueAt: "bad" }),
    ).toHaveProperty("dueAt");
  });
});
