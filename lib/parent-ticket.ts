// 부모 앱에서 로그인 표를 받아 이 앱 서버로 가는 요청에 싣는다.
//
// 이 화면은 다른 앱 안에 틀로 열려 그 앱의 로그인 쿠키를 읽지 못한다. 그래서 부모 창에 표를 달라고 하고,
// 받은 5분짜리 표를 요청 머리말에 넣는다. 표가 진짜인지는 이 앱 서버가 부모 앱 서버에 되묻는다(require-login.ts).
import { isParentOrigin } from "./parent-apps";

/** 메시지 말은 부모 앱들의 dev-request-ticket-bridge.ts 와 글자까지 같아야 한다. */
export const TICKET_REQUEST_TYPE = "wedly-dev-request:ticket-request";
export const TICKET_TYPE = "wedly-dev-request:ticket";
export const LOGIN_NEEDED_MESSAGE =
  "로그인을 확인하지 못했어요. WEDLY 앱 화면을 새로고침한 뒤 개발 요청을 다시 열어 주세요.";

const ASK_EVERY_MS = 500;
const GIVE_UP_MS = 10_000;
/** 가는 길에 끝나 버리지 않게, 이만큼 남았으면 새 표를 받는다. */
const SPARE_MS = 30_000;

interface HeldTicket {
  value: string;
  freshUntil: number;
}

/** 부모 창에 표를 달라고 한다. 부모가 아직 듣기 전일 수 있어 되풀이해 묻는다. 못 받으면 null. */
function askParent(win: Window): Promise<HeldTicket | null> {
  if (win.parent === win) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (held: HeldTicket | null) => {
      win.clearInterval(asking);
      win.clearTimeout(givingUp);
      win.removeEventListener("message", onMessage);
      resolve(held);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== win.parent || !isParentOrigin(event.origin)) return;
      const data = event.data as { type?: unknown; ticket?: unknown; expiresIn?: unknown } | null;
      if (data?.type !== TICKET_TYPE) return;
      if (typeof data.ticket !== "string" || typeof data.expiresIn !== "number") return finish(null);
      finish({ value: data.ticket, freshUntil: Date.now() + data.expiresIn * 1000 - SPARE_MS });
    };
    // 물어보는 말에는 자료가 없어 어느 주소로 가도 새어 나갈 것이 없다.
    const ask = () => win.parent.postMessage({ type: TICKET_REQUEST_TYPE }, "*");
    win.addEventListener("message", onMessage);
    const asking = win.setInterval(ask, ASK_EVERY_MS);
    const givingUp = win.setTimeout(() => finish(null), GIVE_UP_MS);
    ask();
  });
}

/** 로그인 표를 실어 보내는 fetch. 표를 못 받으면 서버를 부르지 않고 서버의 401 과 같은 모양으로 답한다. */
export function createLoginFetch(
  win: Window,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): (input: string, init?: RequestInit) => Promise<Response> {
  let held: HeldTicket | null = null;
  let asking: Promise<HeldTicket | null> | null = null;

  const ticketOtherThan = async (rejected?: string): Promise<string | null> => {
    if (!held || held.value === rejected || held.freshUntil <= Date.now()) {
      asking ??= askParent(win).finally(() => { asking = null; });
      held = await asking;
    }
    return held?.value ?? null;
  };
  const send = (ticket: string, input: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${ticket}`);
    return fetchImpl(input, { ...init, headers });
  };

  return async (input, init) => {
    const ticket = await ticketOtherThan();
    if (ticket) {
      const res = await send(ticket, input, init);
      if (res.status !== 401) return res;
      // 비밀번호를 바꾼 뒤처럼 표만 옛것일 수 있어 새 표로 한 번만 다시 보낸다.
      const renewed = await ticketOtherThan(ticket);
      if (renewed) return send(renewed, input, init);
    }
    return Response.json({ success: false, error: LOGIN_NEEDED_MESSAGE }, { status: 401 });
  };
}

let shared: ReturnType<typeof createLoginFetch> | null = null;
/** 화면 전체가 표 하나를 함께 쓴다. */
export const loginFetch: ReturnType<typeof createLoginFetch> = (input, init) => {
  shared ??= createLoginFetch(window);
  return shared(input, init);
};
