// The site with uploads turned on, pointed at the stand-ins (stand-in-database.mjs, pipeline/local_reader.py).
// Start those two first. Run: node web/tests/stand-in-site.mjs   (http://localhost:3200)
import path from "node:path";

// Not real keys: the stand-ins accept only these.
Object.assign(process.env, {
  AMPLIFY_BACKEND_URL: "http://localhost:4100",
  READER_URL: "http://localhost:4200",
  READER_KEY: "local-key",
  UPLOAD_MAX_PER_DAY: process.env.UPLOAD_MAX_PER_DAY ?? "20",
  UPLOAD_MAX_SCANNED: process.env.UPLOAD_MAX_SCANNED ?? "60",
});
process.chdir(path.resolve(import.meta.dirname, ".."));
// "start" runs the finished build (npm run build first), anything else the dev server.
process.argv.splice(2, Infinity, process.argv[2] === "start" ? "start" : "dev", "-p", "3200");
await import("../node_modules/next/dist/bin/next");
