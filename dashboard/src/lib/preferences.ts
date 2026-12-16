import type { Task } from "../api/types";
export const PREFERENCES_KEY = "taskboard.preferences.v1";
export type Theme = "system" | "light" | "dark";
export type PriorityFilter = "all" | Task["priority"];
export interface Preferences {
  version: 1;
  theme: Theme;
  order: string[];
}
export function defaultPreferences(): Preferences {
  return { version: 1, theme: "system", order: [] };
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): value is T {
  return typeof value === "string" && allowed.includes(value as T);
}
export function readPreferences(): Preferences {
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(PREFERENCES_KEY) ?? "null",
    );
    if (!record(raw) || raw.version !== 1) return defaultPreferences();
    const ids = Array.isArray(raw.order)
      ? raw.order.filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && id.length <= 128,
        )
      : [];
    return {
      version: 1,
      theme: oneOf(raw.theme, ["system", "light", "dark"])
        ? raw.theme
        : "system",
      order: [...new Set(ids)].slice(0, 10000),
    };
  } catch {
    return defaultPreferences();
  }
}
/** Allowlist fields explicitly; never serialize task objects or search text. */
export function writePreferences(value: Preferences): boolean {
  try {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        version: 1,
        theme: value.theme,
        order: value.order.slice(0, 10000),
      }),
    );
    return true;
  } catch {
    return false;
  }
}
export function orderTasks(
  tasks: readonly Task[],
  order: readonly string[],
): Task[] {
  const ranks = new Map(order.map((id, index) => [id, index]));
  return [...tasks].sort(
    (a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity),
  );
}
export function moveTask(
  tasks: readonly Task[],
  active: string,
  over: string,
  previous: readonly string[],
): string[] {
  const ids = tasks.map((task) => task.id);
  const from = ids.indexOf(active),
    to = ids.indexOf(over);
  if (from < 0 || to < 0 || from === to) return [...previous];
  ids.splice(to, 0, ...ids.splice(from, 1));
  const visible = new Set(ids);
  return [...ids, ...previous.filter((id) => !visible.has(id))].slice(0, 10000);
}
