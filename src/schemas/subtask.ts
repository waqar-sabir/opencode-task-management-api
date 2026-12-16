import { z } from "zod";
import { codePointLength, taskIdSchema, titleSchema } from "./task.js";
export const createSubtaskSchema = z.strictObject({ title: titleSchema });
export const updateSubtaskSchema = z
  .strictObject({
    title: titleSchema.optional(),
    completed: z.boolean().optional(),
  })
  .refine(
    (value) => value.title !== undefined || value.completed !== undefined,
    "At least one editable field is required",
  );
export const subtaskParamsSchema = z.strictObject({
  id: taskIdSchema,
  subtaskId: taskIdSchema.optional(),
});
const utc = z.iso.datetime({ precision: 3 });
export const subtaskSchema = z
  .strictObject({
    id: taskIdSchema,
    taskId: taskIdSchema,
    title: z
      .string()
      .refine(
        (value) =>
          value === value.trim() &&
          codePointLength(value) > 0 &&
          codePointLength(value) <= 200,
        "Invalid subtask title",
      ),
    completed: z.boolean(),
    createdAt: utc,
    updatedAt: utc,
  })
  .refine(
    (value) => value.updatedAt >= value.createdAt,
    "Invalid subtask timestamps",
  );
export type Subtask = z.infer<typeof subtaskSchema>;
export type CreateSubtaskInput = z.infer<typeof createSubtaskSchema>;
export type UpdateSubtaskInput = z.infer<typeof updateSubtaskSchema>;
