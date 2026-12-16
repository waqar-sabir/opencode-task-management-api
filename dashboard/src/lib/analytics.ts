import type { Task } from "../api/types";
export type TaskFact = Pick<
  Task,
  "id" | "priority" | "status" | "createdAt" | "completedAt" | "dueAt"
>;
export interface DayMetric {
  day: string;
  label: string;
  created: number;
  completed: number;
  rate: number;
  due: number;
}
export interface Analytics {
  total: number;
  completed: number;
  byPriority: Record<Task["priority"], number>;
  cohorts: DayMetric[];
  dueDays: DayMetric[];
}
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function days(now: Date, count: number, start: number): DayMetric[] {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + start + index,
      12,
    );
    return {
      day: dayKey(date),
      label: date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
      created: 0,
      completed: 0,
      rate: 0,
      due: 0,
    };
  });
}
export function summarize(
  facts: readonly TaskFact[],
  now = new Date(),
): Analytics {
  const cohorts = days(now, 14, -13),
    dueDays = days(now, 28, 0);
  const cohortMap = new Map(cohorts.map((day) => [day.day, day])),
    dueMap = new Map(dueDays.map((day) => [day.day, day]));
  const byPriority: Analytics["byPriority"] = { low: 0, medium: 0, high: 0 };
  let completed = 0;
  for (const task of facts) {
    byPriority[task.priority]++;
    if (task.status === "completed") completed++;
    const cohort = cohortMap.get(dayKey(new Date(task.createdAt)));
    if (cohort) {
      cohort.created++;
      if (task.status === "completed") cohort.completed++;
    }
    if (task.dueAt && task.status !== "completed") {
      const due = dueMap.get(dayKey(new Date(task.dueAt)));
      if (due) due.due++;
    }
  }
  cohorts.forEach((day) => {
    day.rate = day.created
      ? Math.round((100 * day.completed) / day.created)
      : 0;
  });
  return { total: facts.length, completed, byPriority, cohorts, dueDays };
}
