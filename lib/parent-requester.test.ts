// 단위 테스트 — `npx tsx lib/parent-requester.test.ts` 로 실행.
// 핵심 보장: 부모 화면(ERP)이 틀을 이름 없이 먼저 열고 계정 확인 뒤 메시지로 이름을 넘긴다. 이 앱은
// 「준비됨」을 부모에게 알리고, 바로 위 부모 창이 sourceUrl 과 같은 출처에서 보낸 이름만 받는다.
// 주소(?requester=)로 이름을 넘기는 다른 앱(하이브·일루아)은 메시지를 안 보내므로 지금 그대로다.
import { listenForRequester, parentOriginOf, READY_MESSAGE_TYPE, REQUESTER_MESSAGE_TYPE } from "./parent-requester";

let pass = 0;
let fail = 0;
function eq(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) {
    pass++;
  } else {
    fail++;
    console.error(`✗ ${name}\n   got:  ${JSON.stringify(got)}\n   want: ${JSON.stringify(want)}`);
  }
}

type Listener = (event: { data: unknown; origin: string; source: unknown }) => void;

function fakeFrame(options: { embedded?: boolean } = {}) {
  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  const parent = {
    postMessage: (message: unknown, targetOrigin: string) => {
      posted.push({ message, targetOrigin });
    },
  };
  const listeners = new Set<Listener>();
  const win: Record<string, unknown> = {
    addEventListener: (type: string, listener: Listener) => {
      if (type === "message") listeners.add(listener);
    },
    removeEventListener: (type: string, listener: Listener) => {
      if (type === "message") listeners.delete(listener);
    },
  };
  // 틀 안이 아니면 window.parent 는 자기 자신이다.
  win.parent = options.embedded === false ? win : parent;
  const send = (data: unknown, origin = "https://erp.example.com", source: unknown = parent) => {
    for (const listener of Array.from(listeners)) listener({ data, origin, source });
  };
  return { win: win as unknown as Window, parent, posted, listeners, send };
}

const SOURCE = "https://erp.example.com/requests/dev";

eq("출처: 주소의 origin", parentOriginOf(SOURCE), "https://erp.example.com");
eq("출처: 빈 주소", parentOriginOf(""), null);
eq("출처: 주소가 아님", parentOriginOf("erp"), null);
eq("출처: http(s) 가 아님", parentOriginOf("javascript:alert(1)"), null);

{
  const frame = fakeFrame();
  const got: string[] = [];
  listenForRequester(frame.win, SOURCE, (name) => got.push(name));
  eq("준비됨을 부모 출처로만 알린다", frame.posted, [
    { message: { type: READY_MESSAGE_TYPE }, targetOrigin: "https://erp.example.com" },
  ]);
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "홍길동" });
  eq("부모가 보낸 이름을 받는다", got, ["홍길동"]);
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "" });
  eq("빈 이름(로그인 풀림)도 그대로 받는다", got, ["홍길동", ""]);
}

{
  const frame = fakeFrame();
  const got: string[] = [];
  listenForRequester(frame.win, SOURCE, (name) => got.push(name));
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "남" }, "https://evil.example.com");
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "남" }, "https://erp.example.com", {});
  frame.send({ type: "other", requester: "남" });
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: 3 });
  frame.send(null);
  frame.send("wedly");
  eq("다른 출처·다른 창·다른 종류·글자가 아닌 이름은 버린다", got, []);
}

{
  const frame = fakeFrame();
  const got: string[] = [];
  listenForRequester(frame.win, "", (name) => got.push(name));
  eq("sourceUrl 이 없으면 준비됨은 * 로(자료 없음)", frame.posted, [
    { message: { type: READY_MESSAGE_TYPE }, targetOrigin: "*" },
  ]);
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "홍길동" }, "https://anything.example.com");
  eq("sourceUrl 이 없으면 부모 창이 보낸 것은 받는다", got, ["홍길동"]);
}

{
  const frame = fakeFrame();
  const got: string[] = [];
  const stop = listenForRequester(frame.win, SOURCE, (name) => got.push(name));
  stop();
  eq("정리하면 듣는 곳이 없다", frame.listeners.size, 0);
  frame.send({ type: REQUESTER_MESSAGE_TYPE, requester: "홍길동" });
  eq("정리한 뒤 온 이름은 안 받는다", got, []);
}

{
  const frame = fakeFrame({ embedded: false });
  const stop = listenForRequester(frame.win, SOURCE, () => {});
  eq("틀 안이 아니면 아무것도 하지 않는다", [frame.posted.length, frame.listeners.size], [0, 0]);
  stop();
}

console.log(`parent-requester: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
