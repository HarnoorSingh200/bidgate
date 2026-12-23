import { promises as fs } from "fs";
import path from "path";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

/* Where waitlist sign-ups are kept.
   On AWS: the "waitlist" table in Amplify's Postgres. The server signs in with its own AWS role;
   the browser key has no access to this table (web/migrations).
   On your own computer: web/.data/waitlist.jsonl, one JSON object per line (ignored by git, it holds emails). */

export interface WaitlistSignup {
  email: string;
  company: string | null;
  source: "home" | "demo";
  joinedAt: string;
}

export async function saveSignup(signup: WaitlistSignup): Promise<void> {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (url) return saveToDatabase(url, signup);
  if (process.env.NODE_ENV === "production") {
    throw new Error("AMPLIFY_BACKEND_URL is not set, so there is nowhere to save the sign-up.");
  }
  return saveToFile(signup);
}

async function saveToDatabase(url: string, signup: WaitlistSignup): Promise<void> {
  const db = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
  // A repeat email is left as it is.
  const { error } = await db.from("waitlist").upsert(
    { email: signup.email, company: signup.company, source: signup.source, joined_at: signup.joinedAt },
    { onConflict: "email", ignoreDuplicates: true },
  );
  if (error) throw new Error(`${error.code}: ${error.message}`);
}

const FILE = path.join(process.cwd(), ".data", "waitlist.jsonl");

// One write at a time, so two people joining together can't both slip past the duplicate check.
let queue: Promise<unknown> = Promise.resolve();

function saveToFile(signup: WaitlistSignup): Promise<void> {
  const job = queue.then(async () => {
    let existing = "";
    try {
      existing = await fs.readFile(FILE, "utf-8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    const already = existing
      .split("\n")
      .filter(Boolean)
      .some((line) => (JSON.parse(line) as WaitlistSignup).email === signup.email);
    if (already) return;
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.appendFile(FILE, `${JSON.stringify(signup)}\n`, "utf-8");
  });
  queue = job.catch(() => undefined);
  return job;
}
