import type { NextRequest } from "next/server";

import { deleteAttachment, readAttachment } from "@/server/attachments";
import { userFromApiKey } from "@/server/apikeys";
import { HttpError } from "@/server/errors";
import { userFromRequest } from "@/server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function userOf(request: NextRequest) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  return bearer ? await userFromApiKey(bearer) : await userFromRequest(request);
}

function fail(error: unknown) {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  console.error("[attachments]", error);
  return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const user = await userOf(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  try {
    const { row, data, inline } = await readAttachment(user.id, id);
    const name = encodeURIComponent(row.filename);
    return new Response(new Uint8Array(data), {
      headers: {
        "Content-Type": inline ? row.mime : "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const user = await userOf(request);
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!request.headers.get("authorization") && origin && new URL(origin).host !== host) {
    return Response.json({ error: "Cross-site request blocked." }, { status: 403 });
  }
  try {
    await deleteAttachment(user.id, id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error);
  }
}
