import type { Pool, PoolClient } from "pg";

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Forward-only migrations. Version 1 creates the task table and its indexes in
 * PostgreSQL. Version 2 is retained as historical schema compatibility; its
 * table is unused after removal of the external-provider implementation.
 */
export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: "tasks",
    sql: `
      CREATE TABLE tasks (
        id                 text PRIMARY KEY,
        title              text NOT NULL
                           CHECK (char_length(btrim(title)) > 0
                                  AND char_length(title) <= 200),
        description        text NOT NULL DEFAULT ''
                           CHECK (char_length(description) <= 2000),
        search_title       text NOT NULL,
        search_description text NOT NULL,
        status             text NOT NULL DEFAULT 'todo'
                           CHECK (status IN ('todo', 'completed')),
        created_at         timestamptz NOT NULL,
        updated_at         timestamptz NOT NULL,
        completed_at       timestamptz,
        CONSTRAINT tasks_completion_consistent
          CHECK ((status = 'completed') = (completed_at IS NOT NULL))
      );

      CREATE INDEX idx_tasks_created_at
        ON tasks (created_at DESC, id DESC);

      CREATE INDEX idx_tasks_status_created_at
        ON tasks (status, created_at DESC, id DESC);
    `,
  },
  {
    version: 2,
    name: "integration_events",
    sql: `
      CREATE TABLE integration_events (
        id            text PRIMARY KEY,
        provider      text NOT NULL,
        type          text NOT NULL,
        payload       jsonb NOT NULL DEFAULT '{}'::jsonb,
        status        text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'sent', 'failed', 'dead_letter')),
        attempts      integer NOT NULL DEFAULT 0,
        last_error    text,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now()
      );

      CREATE INDEX idx_integration_events_provider_status
        ON integration_events (provider, status, created_at ASC);
    `,
  },
  {
    version: 3,
    name: "task_metadata",
    sql: `
      ALTER TABLE tasks ADD COLUMN priority text NOT NULL DEFAULT 'medium'
        CHECK (priority IN ('low', 'medium', 'high'));
      ALTER TABLE tasks ADD COLUMN due_at timestamptz;
      CREATE INDEX idx_tasks_priority_created_at ON tasks (priority, created_at DESC, id DESC);
      CREATE INDEX idx_tasks_due_at ON tasks (due_at) WHERE due_at IS NOT NULL;
    `,
  },
  {
    version: 4,
    name: "subtasks",
    sql: `
    CREATE TABLE subtasks (
      id text PRIMARY KEY,
      task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title text NOT NULL CHECK (char_length(btrim(title))>0 AND char_length(title)<=200),
      completed boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL CHECK (updated_at>=created_at)
    );
    CREATE INDEX idx_subtasks_task_created ON subtasks(task_id,created_at ASC,id ASC);
  `,
  },
];

type Queryable = Pick<Pool | PoolClient, "query">;

const MIGRATION_LOCK_ID = 727_274;

async function ensureMigrationsTable(database: Queryable): Promise<void> {
  await database.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    integer PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
}

export async function getSchemaVersion(database: Queryable): Promise<number> {
  await ensureMigrationsTable(database);
  const result = await database.query<{ version: string }>(
    "SELECT COALESCE(MAX(version), 0)::text AS version FROM schema_migrations",
  );
  return Number(result.rows[0]?.version ?? 0);
}

/**
 * Apply pending migrations under an advisory lock. Each migration and its
 * version row run in one transaction, so a failure leaves the schema untouched.
 */
export async function migrate(pool: Pool): Promise<number> {
  const latestVersion = migrations.at(-1)?.version ?? 0;
  const client = await pool.connect();

  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await ensureMigrationsTable(client);

    const currentVersion = await getSchemaVersion(client);
    if (currentVersion > latestVersion) {
      throw new Error(
        `Database schema version ${currentVersion} is newer than this build supports (${latestVersion}).`,
      );
    }

    for (const migration of migrations) {
      if (migration.version <= currentVersion) {
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO schema_migrations (version) VALUES ($1)",
          [migration.version],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    return latestVersion;
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]);
    } catch {
      // The connection may already be broken; releasing it is still safe.
    }
    client.release();
  }
}
