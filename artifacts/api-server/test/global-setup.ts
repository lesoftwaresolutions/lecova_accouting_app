import { execFileSync } from "node:child_process";
import path from "node:path";
import { rmSync } from "node:fs";
import pg from "pg";

/** Resets the dedicated TEST database and applies the current schema. Never touches any other database. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres@localhost:55432/lecova_test";
  if (!/test/i.test(new URL(url).pathname)) throw new Error("Refusing to reset a non-test database");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await client.end();
  const dbDir = path.resolve(__dirname, "../../../lib/db");
  execFileSync("npx", ["drizzle-kit", "push", "--force", "--config", "./drizzle.config.ts"], {
    cwd: dbDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  rmSync("/var/tmp/lecova-test-uploads", { recursive: true, force: true });
}
