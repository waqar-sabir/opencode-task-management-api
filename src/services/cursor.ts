import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { CursorQuery } from "../schemas/list-tasks.js";
import type { CursorPosition } from "../repositories/task-repository.js";
const tokenSchema = z.strictObject({
  v: z.literal(1),
  createdAt: z.iso.datetime({ precision: 3 }),
  id: z.uuid(),
  context: z.string().regex(/^[a-f0-9]{64}$/),
});
function fingerprint(query: CursorQuery): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        query.q || "",
        query.status || "",
        query.priority || "",
        query.dueAfter || "",
        query.dueBefore || "",
        query.order,
      ]),
    )
    .digest("hex");
}
export function decodeCursor(query: CursorQuery): CursorPosition | undefined {
  if (!query.cursor) return undefined;
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(query.cursor)) throw new Error();
    const token = tokenSchema.parse(
      JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")),
    );
    if (token.context !== fingerprint(query)) throw new Error();
    return { createdAt: token.createdAt, id: token.id };
  } catch {
    throw AppError.validation("Invalid cursor or changed query context");
  }
}
export function encodeCursor(
  query: CursorQuery,
  position: CursorPosition,
): string {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      createdAt: position.createdAt,
      id: position.id,
      context: fingerprint(query),
    }),
  ).toString("base64url");
}
