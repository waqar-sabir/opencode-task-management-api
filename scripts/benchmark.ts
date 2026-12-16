import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { performance } from "node:perf_hooks";

import { pino } from "pino";
import { Pool } from "pg";

import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import {
  checkDatabase,
  closeDatabase,
  createDatabasePool,
} from "../src/db/connection.js";
import { migrate } from "../src/db/migrations.js";
import {
  normalizeForSearch,
  PostgresTaskRepository,
} from "../src/db/postgres-task-repository.js";

const TASK_COUNT = 10_000;
const SAMPLE_SIZE = 300;
const CRUD_BUDGET_MS = 100;
const LIST_BUDGET_MS = 200;

interface Sample {
  readonly label: string;
  readonly budgetMs: number;
  readonly durations: number[];
}

function percentile(sorted: number[], fraction: number): number {
  const index = Math.min(
    sorted.length - 1,
    Math.ceil(fraction * sorted.length) - 1,
  );
  return sorted[index] ?? 0;
}

async function measure(
  sample: Sample,
  action: () => Promise<void>,
): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await action();
  }

  for (let i = 0; i < SAMPLE_SIZE; i += 1) {
    const started = performance.now();
    await action();
    sample.durations.push(performance.now() - started);
  }
}

function report(samples: Sample[]): boolean {
  const header = [
    "Operation".padEnd(24),
    "n".padStart(5),
    "p50".padStart(9),
    "p95".padStart(9),
    "max".padStart(9),
    "budget".padStart(9),
    "result".padStart(8),
  ].join(" ");

  console.log(header);
  console.log("-".repeat(header.length));

  let passed = true;

  for (const sample of samples) {
    const sorted = [...sample.durations].sort((a, b) => a - b);
    const p50 = percentile(sorted, 0.5);
    const p95 = percentile(sorted, 0.95);
    const max = sorted[sorted.length - 1] ?? 0;
    const withinBudget = p95 <= sample.budgetMs;
    passed &&= withinBudget;

    console.log(
      [
        sample.label.padEnd(24),
        String(sorted.length).padStart(5),
        `${p50.toFixed(1)}ms`.padStart(9),
        `${p95.toFixed(1)}ms`.padStart(9),
        `${max.toFixed(1)}ms`.padStart(9),
        `${sample.budgetMs}ms`.padStart(9),
        (withinBudget ? "PASS" : "FAIL").padStart(8),
      ].join(" "),
    );
  }

  return passed;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const schema = `benchmark_${randomUUID().replace(/-/g, "")}`;
  const admin = new Pool({ connectionString: config.databaseUrl, max: 1 });
  await admin.query(`CREATE SCHEMA "${schema}"`);

  const pool = createDatabasePool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl,
    max: config.databasePoolMax,
    options: `-c search_path=${schema}`,
  });

  const seededIds: string[] = [];
  const seededTodoIds: string[] = [];
  const base = Date.parse("2026-01-01T00:00:00.000Z");

  try {
    await migrate(pool);

    const seedStarted = performance.now();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (let i = 0; i < TASK_COUNT; i += 1) {
        const id = randomUUID();
        const title = `Benchmark task ${String(i).padStart(5, "0")}`;
        const description = `Synthetic description for benchmark item ${i}`;
        const createdAt = new Date(base + i * 1000).toISOString();
        const completed = i % 10 === 0;
        const completedAt = completed ? createdAt : null;

        await client.query(
          `
          INSERT INTO tasks
            (id, title, description, search_title, search_description,
             status, created_at, updated_at, completed_at, priority, due_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        `,
          [
            id,
            title,
            description,
            normalizeForSearch(title),
            normalizeForSearch(description),
            completed ? "completed" : "todo",
            createdAt,
            createdAt,
            completedAt,
            ["low", "medium", "high"][i % 3],
            i % 4 === 0
              ? new Date(Date.UTC(2027, 0, 1 + (i % 30))).toISOString()
              : null,
          ],
        );

        seededIds.push(id);
        if (!completed) {
          seededTodoIds.push(id);
        }
      }
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const childIds = seededIds.filter((_, index) => index % 10 === 0);
    await pool.query(
      `INSERT INTO subtasks(id,task_id,title,created_at,updated_at)
      SELECT id,"taskId",'Synthetic benchmark checklist',now(),now()
      FROM jsonb_to_recordset($1::jsonb) AS s(id text,"taskId" text)`,
      [
        JSON.stringify(
          childIds.map((taskId) => ({ id: randomUUID(), taskId })),
        ),
      ],
    );
    const seedMs = performance.now() - seedStarted;

    console.log(
      `Seeded ${TASK_COUNT.toLocaleString()} tasks in ${seedMs.toFixed(0)} ms (schema ${schema})`,
    );
    console.log();

    const logger = pino({ level: "silent" });
    const repository = new PostgresTaskRepository(pool);
    const app = createApp({
      repository,
      logger,
      rateLimit: { enabled: false, max: 600, windowMs: 60000 },
      healthCheck: () => checkDatabase(pool),
    });

    const server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => {
        resolve(listening);
      });
    });

    const address = server.address();
    if (typeof address !== "object" || address === null) {
      throw new Error("Benchmark server did not expose a port");
    }
    const origin = `http://127.0.0.1:${address.port}`;

    const expectOk = async (response: Response, expected: number[]) => {
      if (!expected.includes(response.status)) {
        throw new Error(
          `Unexpected ${response.status} from ${response.url}: ${await response.text()}`,
        );
      }
      await response.arrayBuffer();
    };

    const detailSample: Sample = {
      label: "GET /tasks/:id",
      budgetMs: CRUD_BUDGET_MS,
      durations: [],
    };
    const listSample: Sample = {
      label: "GET /tasks",
      budgetMs: LIST_BUDGET_MS,
      durations: [],
    };
    const deepListSample: Sample = {
      label: "GET /tasks?page=400",
      budgetMs: LIST_BUDGET_MS,
      durations: [],
    };
    const searchSample: Sample = {
      label: "GET /tasks?q=09999",
      budgetMs: LIST_BUDGET_MS,
      durations: [],
    };
    const filterSample: Sample = {
      label: "GET /tasks?status=todo",
      budgetMs: LIST_BUDGET_MS,
      durations: [],
    };
    const createSample: Sample = {
      label: "POST /tasks",
      budgetMs: CRUD_BUDGET_MS,
      durations: [],
    };
    const updateSample: Sample = {
      label: "PATCH /tasks/:id",
      budgetMs: CRUD_BUDGET_MS,
      durations: [],
    };
    const completeSample: Sample = {
      label: "POST /tasks/:id/complete",
      budgetMs: CRUD_BUDGET_MS,
      durations: [],
    };
    const deleteSample: Sample = {
      label: "DELETE /tasks/:id",
      budgetMs: CRUD_BUDGET_MS,
      durations: [],
    };

    const cursorSample: Sample = {
      label: "GET cursor deep page",
      budgetMs: LIST_BUDGET_MS,
      durations: [],
    };
    let detailCursor = 0;
    let updateCursor = 0;
    let completeCursor = 0;
    const createdIds: string[] = [];

    try {
      await measure(detailSample, async () => {
        const id = seededIds[detailCursor % seededIds.length] as string;
        detailCursor += 1;
        await expectOk(await fetch(`${origin}/api/v1/tasks/${id}`), [200]);
      });

      await measure(listSample, async () => {
        await expectOk(await fetch(`${origin}/api/v1/tasks`), [200]);
      });

      await measure(deepListSample, async () => {
        await expectOk(await fetch(`${origin}/api/v1/tasks?page=400`), [200]);
      });

      await measure(searchSample, async () => {
        await expectOk(await fetch(`${origin}/api/v1/tasks?q=09999`), [200]);
      });

      await measure(filterSample, async () => {
        await expectOk(
          await fetch(`${origin}/api/v1/tasks?status=todo`),
          [200],
        );
      });

      // Reach a deep page by keyset traversal, then measure that fixed position.
      let cursor: string | null = null;
      for (let i = 0; i < 90; i++) {
        const params = new URLSearchParams({
          pagination: "cursor",
          limit: "100",
        });
        if (cursor) params.set("cursor", cursor);
        const response = await fetch(`${origin}/api/v1/tasks?${params}`);
        if (!response.ok) throw new Error("Cursor benchmark failed");
        cursor = ((await response.json()) as { nextCursor: string | null })
          .nextCursor;
      }
      const deepParams = new URLSearchParams({
        pagination: "cursor",
        limit: "100",
        cursor: cursor!,
      });
      await measure(cursorSample, async () => {
        await expectOk(
          await fetch(`${origin}/api/v1/tasks?${deepParams}`),
          [200],
        );
      });

      await measure(createSample, async () => {
        const response = await fetch(`${origin}/api/v1/tasks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: `Benchmark create ${randomUUID()}` }),
        });
        if (response.status !== 201) {
          throw new Error(
            `Unexpected ${response.status} from create: ${await response.text()}`,
          );
        }
        const body = (await response.json()) as { id: string };
        createdIds.push(body.id);
      });

      await measure(updateSample, async () => {
        const id = seededIds[updateCursor % seededIds.length] as string;
        updateCursor += 1;
        const response = await fetch(`${origin}/api/v1/tasks/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description: `Updated ${randomUUID()}` }),
        });
        await expectOk(response, [200]);
      });

      await measure(completeSample, async () => {
        const id = seededTodoIds[
          completeCursor % seededTodoIds.length
        ] as string;
        completeCursor += 1;
        const response = await fetch(`${origin}/api/v1/tasks/${id}/complete`, {
          method: "POST",
        });
        await expectOk(response, [200]);
      });

      await measure(deleteSample, async () => {
        const id = createdIds.pop() as string;
        const response = await fetch(`${origin}/api/v1/tasks/${id}`, {
          method: "DELETE",
        });
        await expectOk(response, [204]);
      });
      const bulkDurations: number[] = [];
      for (let i = 0; i < 30; i++) {
        const started = performance.now();
        const response = await fetch(`${origin}/api/v1/tasks/bulk`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            Array.from({ length: 100 }, (_, index) => ({
              title: `Bulk benchmark ${index}`,
            })),
          ),
        });
        if (response.status !== 201) throw new Error("Bulk benchmark failed");
        const batch = (await response.json()) as { items: { id: string }[] };
        if (i >= 5) bulkDurations.push(performance.now() - started);
        await pool.query("DELETE FROM tasks WHERE id=ANY($1::text[])", [
          batch.items.map((item) => item.id),
        ]);
      }
      bulkDurations.sort((a, b) => a - b);
      console.log(
        `Bulk create (100 tasks): p95 ${percentile(bulkDurations, 0.95).toFixed(1)} ms (reported, no new budget)`,
      );
      const directory = await mkdtemp(join(tmpdir(), "task-benchmark-"));
      const path = join(directory, "backup.ndjson");
      let peakRss = process.memoryUsage().rss;
      const memoryTimer = setInterval(() => {
        peakRss = Math.max(peakRss, process.memoryUsage().rss);
      }, 10);
      try {
        const start = performance.now();
        const response = await fetch(`${origin}/api/v1/tasks/export`);
        if (!response.ok || !response.body)
          throw new Error("Export benchmark failed");
        await pipeline(
          Readable.fromWeb(response.body),
          createWriteStream(path, { mode: 0o600 }),
        );
        const exportMs = performance.now() - start;
        const size = (await stat(path)).size;
        // This pool points exclusively to the generated benchmark schema.
        await pool.query("TRUNCATE tasks CASCADE");
        const importStart = performance.now();
        const init: RequestInit & { duplex: "half" } = {
          method: "POST",
          headers: { "Content-Type": "application/x-ndjson" },
          body: createReadStream(path) as unknown as RequestInit["body"],
          duplex: "half",
        };
        const restored = await fetch(`${origin}/api/v1/tasks/import`, init);
        if (
          restored.status !== 201 ||
          ((await restored.json()) as { imported: number }).imported !==
            TASK_COUNT
        )
          throw new Error("Import benchmark failed");
        const restoredChildren = await pool.query<{ total: number }>(
          "SELECT COUNT(*)::int AS total FROM subtasks",
        );
        if (restoredChildren.rows[0]?.total !== childIds.length)
          throw new Error("Subtask backup round-trip failed");
        console.log(
          `Restored ${childIds.length} durable subtasks with their parent tasks.`,
        );
        console.log(
          `NDJSON round-trip ${TASK_COUNT} tasks / ${size} bytes: export ${exportMs.toFixed(0)} ms, import ${(performance.now() - importStart).toFixed(0)} ms, observed process RSS peak ${(peakRss / 1024 / 1024).toFixed(1)} MiB (includes benchmark client)`,
        );
        await pool.query("ANALYZE tasks");
        const plans = await pool.query<{ "QUERY PLAN": string }>(
          "EXPLAIN SELECT * FROM tasks WHERE priority='high' ORDER BY created_at DESC,id DESC LIMIT 20",
        );
        console.log(
          "Priority query plan:",
          plans.rows.map((row) => row["QUERY PLAN"]).join(" | "),
        );
        const duePlan = await pool.query<{ "QUERY PLAN": string }>(
          "EXPLAIN SELECT * FROM tasks WHERE due_at >= '2027-01-11'::timestamptz AND due_at <= '2027-01-12'::timestamptz",
        );
        console.log(
          "Due-date query plan:",
          duePlan.rows.map((row) => row["QUERY PLAN"]).join(" | "),
        );
      } finally {
        clearInterval(memoryTimer);
        await rm(directory, { recursive: true, force: true });
      }
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }

    const passed = report([
      detailSample,
      listSample,
      deepListSample,
      cursorSample,
      searchSample,
      filterSample,
      createSample,
      updateSample,
      completeSample,
      deleteSample,
    ]);

    console.log();
    console.log(
      passed
        ? "All operations are within the SPEC.md performance budgets."
        : "One or more operations exceeded the SPEC.md performance budgets.",
    );
    process.exitCode = passed ? 0 : 1;
  } finally {
    await closeDatabase(pool);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
