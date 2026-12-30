import type { NextRequest } from "next/server";

import { listAttachments, saveAttachment } from "@/server/attachments";
import { userFromApiKey } from "@/server/apikeys";
import { HttpError } from "@/server/errors";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function userOf(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (bearer) return { user: await userFromApiKey(bearer), viaKey: true };
  return { user: await userFromRequest(request), viaKey: false };
}

function fail(error: unknown) {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  console.error("[attachments]", error);
  return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const { user } = await userOf(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  try {
    return Response.json(await listAttachments(user.id, id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error);
  }
}

/** Multipart upload with a `file` field. */
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const { user, viaKey } = await userOf(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  if (!viaKey) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (!origin || new URL(origin).host !== host) {
      return Response.json({ error: "Cross-site request blocked." }, { status: 403 });
    }
  }
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Send a file field." }, { status: 400 });
    return Response.json(await saveAttachment(user.id, id, file));
  } catch (error) {
    return fail(error);
  }
}
