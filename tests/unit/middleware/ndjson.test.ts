import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stageImport } from "../../../src/middleware/ndjson.js";
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ndjson-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const record = {
  id: "11111111-1111-4111-8111-111111111111",
  title: "Task 😀",
  description: "",
  priority: "medium",
  dueAt: null,
  status: "todo",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  completedAt: null,
};
function source(text: string) {
  return Readable.from([Buffer.from(text)]);
}
describe("NDJSON staging", () => {
  it("uses private permissions and cleans up after successful consumption", async () => {
    const bytes = Buffer.from(JSON.stringify(record));
    const split = bytes.indexOf(Buffer.from("😀")) + 1;
    const staged = await stageImport(
      Readable.from([bytes.subarray(0, split), bytes.subarray(split)]),
      { bytes: 10000, records: 10 },
      root,
    );
    const [directory] = await readdir(root);
    const path = join(root, directory!);
    expect((await stat(path)).mode & 0o777).toBe(0o700);
    expect((await stat(join(path, "records.ndjson"))).mode & 0o777).toBe(0o600);
    const tasks = [];
    for await (const task of staged.records()) tasks.push(task);
    expect(tasks).toEqual([record]);
    await staged.cleanup();
    expect(await readdir(root)).toEqual([]);
  });
  it("rejects byte limits and removes temporary data", async () => {
    await expect(
      stageImport(
        source(JSON.stringify(record)),
        { bytes: 10, records: 10 },
        root,
      ),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(await readdir(root)).toEqual([]);
  });
  it("rejects record limits and removes temporary data", async () => {
    await expect(
      stageImport(
        source(JSON.stringify(record)),
        { bytes: 10000, records: 0 },
        root,
      ),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(await readdir(root)).toEqual([]);
  });
  it("cleans up a failed or disconnected input stream", async () => {
    async function* disconnected() {
      yield Buffer.from(JSON.stringify(record) + "\n");
      throw new Error("Disconnected");
    }
    await expect(
      stageImport(
        Readable.from(disconnected()),
        { bytes: 10000, records: 10 },
        root,
      ),
    ).rejects.toThrow("Disconnected");
    expect(await readdir(root)).toEqual([]);
  });
  it.each([Buffer.from([0xff]), Buffer.from([0xf0, 0x9f])])(
    "rejects malformed UTF-8 and cleans up",
    async (bytes) => {
      await expect(
        stageImport(
          Readable.from([bytes]),
          { bytes: 10000, records: 10 },
          root,
        ),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      expect(await readdir(root)).toEqual([]);
    },
  );
});
