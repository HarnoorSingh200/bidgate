// A stand-in for the deployed database, for trying uploads on your own computer:
// our real migrations in an in-memory Postgres, answering POST /rest/rpc/<function>.
// Run: node web/tests/stand-in-database.mjs   (listens on http://localhost:4100)
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
await db.exec(
  "create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;",
);
const dir = path.resolve(import.meta.dirname, "../migrations");
for (const f of fs.readdirSync(dir).sort()) await db.exec(fs.readFileSync(path.join(dir, f), "utf8"));

async function call(fn, args) {
  const keys = Object.keys(args).filter((k) => /^[a-z_]+$/.test(k));
  const values = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  const list = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
  const result = await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return tx.query(`select public.${fn}(${list}) as v`, values);
  });
  return result.rows[0]?.v ?? null;
}

const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const send = (status, value) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const match = /^\/rest\/rpc\/([a-z_]+)$/.exec(new URL(req.url, "http://x").pathname);
  if (!match) return send(404, { code: "404", message: `not in the stand-in: ${req.method} ${req.url}` });
  try {
    const args = JSON.parse(body || "{}");
    const value = await call(match[1], args);
    console.log(match[1], JSON.stringify(args).slice(0, 160));
    send(200, value);
  } catch (err) {
    console.error(match[1], err.message);
    send(400, { code: err.code ?? "XX000", message: err.message });
  }
});
server.listen(4100, () => console.log("Stand-in database on http://localhost:4100"));
