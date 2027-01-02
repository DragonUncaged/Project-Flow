import type { NextRequest } from "next/server";

import { handleCommand } from "@/server/slack";

import { readSlackRequest } from "../shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The `/projectflow` slash command. Slack waits up to 3 seconds for this reply. */
export async function POST(request: NextRequest) {
  const verified = await readSlackRequest(request, (form) => form.get("team_id"));
  if (verified instanceof Response) return verified;
  const reply = await handleCommand(verified.conn, verified.form);
  return Response.json(reply);
}
