import { createReadStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { AppError } from "../errors.js";
import { backupTaskSchema, type BackupTask } from "../schemas/backup.js";
export const IMPORT_MAX_BYTES = 128 * 1024 * 1024;
export const IMPORT_MAX_RECORDS = 10_000;
const MAX_LINE_BYTES = 256 * 1024;
/** Validate completely before exposing records to the transaction. */
export async function stageImport(
  source: Readable,
  limits = { bytes: IMPORT_MAX_BYTES, records: IMPORT_MAX_RECORDS },
  root = tmpdir(),
) {
  const directory = await mkdtemp(join(root, "task-import-"));
  const path = join(directory, "records.ndjson");
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    const file = await open(path, "wx", 0o600);
    let count = 0,
      bytes = 0,
      lineNumber = 0,
      pending = "";
    const ids = new Set<string>();
    const childIds = new Set<string>();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    async function line(value: string) {
      lineNumber++;
      if (value.endsWith("\r")) value = value.slice(0, -1);
      if (Buffer.byteLength(value) > MAX_LINE_BYTES)
        throw new AppError("PAYLOAD_TOO_LARGE", "Import line exceeds 256 KiB");
      if (!value.trim())
        throw AppError.validation("Invalid import", [
          { path: `line.${lineNumber}`, message: "Empty record" },
        ]);
      let raw: unknown;
      try {
        raw = JSON.parse(value);
      } catch {
        throw AppError.validation("Invalid import", [
          { path: `line.${lineNumber}`, message: "Malformed JSON" },
        ]);
      }
      const parsed = backupTaskSchema.safeParse(raw);
      if (
        !parsed.success ||
        parsed.data.title !== (raw as { title?: unknown }).title
      )
        throw AppError.validation("Invalid import", [
          { path: `line.${lineNumber}`, message: "Invalid task record" },
        ]);
      const task = parsed.data;
      if (ids.has(task.id))
        throw AppError.validation("Invalid import", [
          { path: `line.${lineNumber}`, message: "Duplicate task ID" },
        ]);
      if (++count > limits.records)
        throw new AppError("PAYLOAD_TOO_LARGE", "Import has too many records");
      for (const child of task.subtasks ?? []) {
        if (childIds.has(child.id))
          throw AppError.validation("Invalid import", [
            { path: `line.${lineNumber}`, message: "Duplicate subtask ID" },
          ]);
        childIds.add(child.id);
      }
      ids.add(task.id);
      await file.writeFile(JSON.stringify(task) + "\n");
    }
    try {
      for await (const chunk of source.iterator({ destroyOnReturn: false })) {
        const buffer = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk as string);
        bytes += buffer.length;
        if (bytes > limits.bytes)
          throw new AppError("PAYLOAD_TOO_LARGE", "Import exceeds 128 MiB");
        try {
          pending += decoder.decode(buffer, { stream: true });
        } catch {
          throw AppError.validation("Import must contain valid UTF-8");
        }
        let newline: number;
        while ((newline = pending.indexOf("\n")) !== -1) {
          await line(pending.slice(0, newline));
          pending = pending.slice(newline + 1);
        }
        if (Buffer.byteLength(pending) > MAX_LINE_BYTES)
          throw new AppError(
            "PAYLOAD_TOO_LARGE",
            "Import line exceeds 256 KiB",
          );
      }
      try {
        pending += decoder.decode();
      } catch {
        throw AppError.validation("Import must contain valid UTF-8");
      }
      if (pending.length) await line(pending);
      if (!count)
        throw AppError.validation("Import must contain at least one task");
    } finally {
      await file.close();
    }
    async function* records(): AsyncIterable<BackupTask> {
      const input = createReadStream(path);
      const lines = createInterface({ input, crlfDelay: Infinity });
      try {
        for await (const value of lines)
          yield backupTaskSchema.parse(JSON.parse(value));
      } finally {
        lines.close();
        input.destroy();
      }
    }
    return { records, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
