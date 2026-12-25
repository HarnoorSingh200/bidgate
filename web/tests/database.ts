import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

/** A real Postgres in memory with our migrations applied, and the roles Amplify's backend has. */
export async function startDatabase(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;");
  const dir = path.resolve(import.meta.dirname, "../migrations");
  for (const f of fs.readdirSync(dir).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  return db;
}

/** Call a function the way the Data API does: by argument name, as one role. */
export async function rpc(db: PGlite, name: string, args: Record<string, unknown> = {}, role = "service_role"): Promise<unknown> {
  if (!/^[a-z_]+$/.test(name)) throw new Error("bad function name");
  const keys = Object.keys(args);
  if (!keys.every((k) => /^[a-z_]+$/.test(k))) throw new Error("bad argument name");
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    const r = await tx.query<{ v: unknown }>(
      `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as v`,
      values,
    );
    return r.rows[0]?.v ?? null;
  });
}
