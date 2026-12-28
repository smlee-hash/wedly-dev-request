// 이 앱의 자료 통로를 열기 전에 로그인을 확인한다.
//
// 화면이 실어 보낸 표를 그 표를 만든 부모 앱 서버에 되묻는다. 부모 앱이 지금 계정 상태(승인·삭제·비밀번호 변경)로 답한다.
// 이 앱은 비밀값도 계정도 갖지 않는다. 확인하지 못하면 언제나 막는다.
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { parentServerOf } from "./parent-apps";

export interface LoginUser {
  /** 표를 준 앱. 이 앱의 요청만 보고 고칠 수 있다. */
  app: string;
  name: string;
}

/** 표의 겉모양만 본다. 진짜인지는 부모 앱만 안다. */
const BEARER = /^Bearer ([A-Za-z0-9_-]{1,900})\.([A-Za-z0-9_-]{43})$/;
const VERIFY_TIMEOUT_MS = 5_000;
/** 화면이 요청을 이어 보낼 때마다 되묻지 않게 확인한 답을 잠깐 기억한다. 승인 취소가 늦게 먹히는 시간이기도 하다. */
const REMEMBER_MS = 60_000;
const REMEMBER_MAX = 500;
const remembered = new Map<string, { user: LoginUser; until: number }>();

const denied = (status: 401 | 503) => NextResponse.json({
  success: false,
  error: status === 401
    ? "로그인을 확인하지 못했어요. WEDLY 앱 화면을 새로고침한 뒤 개발 요청을 다시 열어 주세요."
    : "지금 로그인을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
}, { status });

function readTicket(header: string | null): { value: string; app: string; server: string; expiresAt: number } | null {
  const parts = BEARER.exec(header ?? "");
  if (!parts) return null;
  let claims: { iss?: unknown; exp?: unknown } | null;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as typeof claims;
  } catch {
    return null;
  }
  const server = parentServerOf(claims?.iss);
  if (!server || !Number.isSafeInteger(claims?.exp)) return null;
  return { value: `${parts[1]}.${parts[2]}`, app: claims?.iss as string, server, expiresAt: (claims?.exp as number) * 1000 };
}

/** 로그인한 사람이면 그 사람을, 아니면 그대로 돌려줄 거절 응답을 준다. 통로마다 맨 앞에서 부른다. */
export async function requireLogin(req: Request): Promise<LoginUser | NextResponse> {
  const ticket = readTicket(req.headers.get("authorization"));
  if (!ticket) return denied(401);

  const key = createHash("sha256").update(ticket.value).digest("hex");
  const known = remembered.get(key);
  if (known && known.until > Date.now()) return known.user;
  remembered.delete(key);

  let why: string;
  try {
    // no-store — Next 14 는 fetch 답을 저장해 두고 다시 쓴다. 로그인 확인은 매번 새로 물어야 한다.
    const res = await fetch(`${ticket.server}/api/dev-request-ticket/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ticket.value}` },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (res.status === 401) return denied(401);
    if (res.status === 200) {
      const { success, data } = (await res.json()) as { success?: unknown; data?: { app?: unknown; name?: unknown } };
      if (success === true && data?.app === ticket.app && typeof data.name === "string" && data.name) {
        const user: LoginUser = { app: ticket.app, name: data.name };
        if (remembered.size >= REMEMBER_MAX) remembered.clear();
        remembered.set(key, { user, until: Math.min(Date.now() + REMEMBER_MS, ticket.expiresAt) });
        return user;
      }
    }
    why = `HTTP ${res.status}`;
  } catch (err) {
    why = String(err);
  }
  console.error(`[require-login] ${ticket.app} 에 로그인을 확인하지 못함: ${why}`);
  return denied(503);
}
