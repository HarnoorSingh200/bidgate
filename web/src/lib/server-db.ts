import { createHash, randomUUID } from "crypto";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

/* Server only: calls the functions in web/migrations, signed with the site's own AWS role. */

export async function callDatabase<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const url = process.env.AMPLIFY_BACKEND_URL;
  if (!url) throw new Error("AMPLIFY_BACKEND_URL is not set.");
  const db = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.code}: ${error.message}`);
  return data as T;
}

const salt = process.env.READER_KEY || randomUUID();

/** A code for "the same visitor, today". It can't be turned back into an address, and changes every day. */
export function visitorCode(headers: Headers, now = new Date()): string {
  const viewer = headers.get("cloudfront-viewer-address")?.replace(/:\d+$/, "");
  // Amplify always sends the header above, and a visitor can't fake it (checked on Dec 25, 2026).
  // This is only a fallback: the last address is a shared proxy, so everyone would share one limit.
  const forwarded = headers.get("x-forwarded-for")?.split(",").map((x) => x.trim()).filter(Boolean).pop();
  let ip = viewer || forwarded || "unknown";
  // One home or phone has a whole block of IPv6 addresses, so count the block.
  if (ip.includes(":") && !ip.includes(".")) ip = expandIpv6(ip).slice(0, 4).join(":");
  return createHash("sha256").update(`${now.toISOString().slice(0, 10)}|${salt}|${ip}`).digest("hex");
}

function expandIpv6(ip: string): string[] {
  const [head, tail] = ip.replace(/^\[|\]$/g, "").split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const middle = tail === undefined ? [] : Array(Math.max(0, 8 - a.length - b.length)).fill("0");
  return [...a, ...middle, ...b].map((x) => x.replace(/^0+(?=.)/, "").toLowerCase());
}
