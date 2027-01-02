import type { NextRequest } from "next/server";

import { HttpError } from "@/server/errors";
import { verifySlackRequest, type SlackConnection } from "@/server/slack";

const MAX_BODY = 64 * 1024;

/** Reads and verifies a form-encoded request from Slack. */
export async function readSlackRequest(
  request: NextRequest,
  teamOf: (form: URLSearchParams) => string | null,
): Promise<{ conn: SlackConnection; form: URLSearchParams } | Response> {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  const form = new URLSearchParams(raw);
  try {
    const conn = verifySlackRequest(
      {
        timestamp: request.headers.get("x-slack-request-timestamp"),
        signature: request.headers.get("x-slack-signature"),
      },
      raw,
      teamOf(form),
    );
    return { conn, form };
  } catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    return new Response(error instanceof HttpError ? error.message : "Error", { status });
  }
}

/** Slack's response URLs always live on hooks.slack.com; refuse anything else. */
export function isSlackResponseUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "hooks.slack.com";
  } catch {
    return false;
  }
}
