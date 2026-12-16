import { z } from "zod";

/** Count Unicode code points rather than UTF-16 code units. */
export function codePointLength(value: string): number {
  return Array.from(value).length;
}
export const titleSchema = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => codePointLength(value) >= 1, "Title must not be empty")
  .refine(
    (value) => codePointLength(value) <= 200,
    "Title must be at most 200 characters",
  );
export const descriptionSchema = z
  .string()
  .refine(
    (value) => codePointLength(value) <= 2000,
    "Description must be at most 2000 characters",
  );
export const prioritySchema = z.enum(["low", "medium", "high"]);
export const zonedTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const content = {
  title: titleSchema,
  description: descriptionSchema,
  priority: prioritySchema,
  dueAt: zonedTimestampSchema.nullable(),
};
export const createTaskSchema = z.strictObject({
  ...content,
  description: descriptionSchema.default(""),
  priority: prioritySchema.default("medium"),
  dueAt: zonedTimestampSchema.nullable().default(null),
});
export const updateTaskSchema = z
  .strictObject(content)
  .partial()
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    "At least one editable field is required",
  );
export const taskIdSchema = z.uuid();
const utc = z.iso.datetime({ precision: 3 });
export const taskSchema = z
  .strictObject({
    id: taskIdSchema,
    title: titleSchema.refine((value) => value.length > 0),
    description: descriptionSchema,
    priority: prioritySchema,
    dueAt: utc.nullable(),
    status: z.enum(["todo", "completed"]),
    createdAt: utc,
    updatedAt: utc,
    completedAt: utc.nullable(),
  })
  .superRefine((task, context) => {
    if (
      task.updatedAt < task.createdAt ||
      (task.status === "completed") !== (task.completedAt !== null) ||
      (task.completedAt !== null &&
        (task.completedAt < task.createdAt ||
          task.completedAt > task.updatedAt))
    ) {
      context.addIssue({
        code: "custom",
        message: "Inconsistent task timestamps or completion state",
      });
    }
  });
export const bulkCreateSchema = z.array(createTaskSchema).min(1).max(100);
export const bulkUpdateSchema = z
  .array(z.strictObject({ id: taskIdSchema, patch: updateTaskSchema }))
  .min(1)
  .max(100)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, index) => {
      if (seen.has(entry.id))
        ctx.addIssue({
          code: "custom",
          path: [index, "id"],
          message: "Duplicate task ID",
        });
      seen.add(entry.id);
    });
  });
export type Task = z.infer<typeof taskSchema>;
export type TaskPriority = z.infer<typeof prioritySchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type BulkUpdateInput = z.infer<typeof bulkUpdateSchema>;

export const emptyQuerySchema = z.strictObject({});
