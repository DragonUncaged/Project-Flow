import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";

import { SESSION_COOKIE, userFromSessionToken } from "@/server/auth";
import type { UserRow } from "@/server/mappers";

/** Signed-in user for Server Components and layouts. */
export async function currentUser(): Promise<UserRow | null> {
  const store = await cookies();
  return await userFromSessionToken(store.get(SESSION_COOKIE)?.value);
}

export async function userFromRequest(request: NextRequest): Promise<UserRow | null> {
  return await userFromSessionToken(request.cookies.get(SESSION_COOKIE)?.value);
}

function isHttps(request: NextRequest) {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim() === "https";
  return request.nextUrl.protocol === "https:";
}

export function setSessionCookie(
  request: NextRequest,
  response: NextResponse,
  session: { token: string; expires: Date },
) {
  response.cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(request),
    path: "/",
    expires: session.expires,
  });
}

export function clearSessionCookie(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
}
