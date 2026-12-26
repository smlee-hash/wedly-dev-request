// 부모 화면(ERP)이 요청자 이름을 메시지로 넘기는 통로.
//
// 왜: 이름이 든 주소(?requester=)로 틀을 열면 부모가 이름을 알기 전에는 틀을 못 열어 누를 때마다 서버를 다녀온다.
// 부모가 틀을 이름 없이 먼저 열고, 이 앱이 「준비됨」을 알리면 계정 확인을 마친 이름을 보내 준다.
// 주소로 넘기는 다른 앱(하이브·일루아)은 메시지를 안 보내므로 지금 그대로 `?requester=` 를 쓴다.
export const READY_MESSAGE_TYPE = "wedly-dev-request:ready";
export const REQUESTER_MESSAGE_TYPE = "wedly-dev-request:requester";

/** 부모가 넘긴 sourceUrl 의 출처. http(s) 주소가 아니면 null. */
export function parentOriginOf(sourceUrl: string): string | null {
  try {
    const url = new URL(sourceUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * 틀 안에서 열렸을 때만 부모의 이름 메시지를 듣고 「준비됨」을 알린다. 돌려주는 함수로 그만 듣는다.
 * 바로 위 부모 창이 보낸 것만 받고, sourceUrl 이 있으면 그 출처인 것만 받는다.
 */
export function listenForRequester(
  win: Window,
  sourceUrl: string,
  onRequester: (requester: string) => void,
): () => void {
  if (win.parent === win) return () => {};
  const parentOrigin = parentOriginOf(sourceUrl);
  const listener = (event: MessageEvent) => {
    if (event.source !== win.parent) return;
    if (parentOrigin !== null && event.origin !== parentOrigin) return;
    const data = event.data as { type?: unknown; requester?: unknown } | null;
    if (data?.type !== REQUESTER_MESSAGE_TYPE || typeof data.requester !== "string") return;
    onRequester(data.requester);
  };
  win.addEventListener("message", listener);
  // 「준비됨」에는 자료가 없어 출처를 모르면 * 로 보내도 새어 나갈 것이 없다.
  win.parent.postMessage({ type: READY_MESSAGE_TYPE }, parentOrigin ?? "*");
  return () => win.removeEventListener("message", listener);
}
