import { z } from "zod";
import { taskSchema } from "./task.js";
import { subtaskSchema } from "./subtask.js";
export const backupTaskSchema = taskSchema
  .safeExtend({ subtasks: z.array(subtaskSchema).max(50).optional() })
  .superRefine((task, ctx) => {
    const ids = new Set<string>();
    task.subtasks?.forEach((child, index) => {
      if (child.taskId !== task.id || ids.has(child.id))
        ctx.addIssue({
          code: "custom",
          path: ["subtasks", index],
          message: "Invalid subtask membership or duplicate ID",
        });
      ids.add(child.id);
    });
  });
export type BackupTask = z.infer<typeof backupTaskSchema>;
