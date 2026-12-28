// 화면이 부모 앱에서 로그인 표를 받아 요청에 싣는지 본다. 창과 서버는 가짜다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadTs } from "../scripts/load-ts-module.mjs";

const { createLoginFetch, LOGIN_NEEDED_MESSAGE, TICKET_REQUEST_TYPE, TICKET_TYPE } = await loadTs("lib/parent-ticket.ts");
const ERP = "https://wedly-erp-production.up.railway.app";
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** 틀 창 흉내. reply 가 있으면 부모가 표를 달라는 말에 그대로 답한다. */
function fakeFrame({ reply, embedded = true } = {}) {
  const listeners = new Set();
  const asked = [];
  const timers = new Map();
  let timerId = 0;
  const win = {
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    setInterval: (fn) => { timers.set((timerId += 1), fn); return timerId; },
    setTimeout: (fn) => { timers.set((timerId += 1), fn); return timerId; },
    clearInterval: (id) => timers.delete(id),
    clearTimeout: (id) => timers.delete(id),
  };
  const deliver = (event) => { for (const fn of [...listeners]) fn(event); };
  const parent = {
    postMessage: (data, target) => {
      asked.push({ data, target });
      const answer = reply?.(asked.length);
      if (answer) queueMicrotask(() => deliver({ source: parent, origin: ERP, data: answer }));
    },
  };
  win.parent = embedded ? parent : win;
  return { win, parent, asked, timers, listeners, deliver };
}
/** 서버 흉내. 받은 표를 적고 차례대로 답한다. */
function fakeServer(...statuses) {
  const seen = [];
  const fetchImpl = async (input, init) => {
    seen.push({ input, auth: new Headers(init.headers).get("authorization"), init });
    return Response.json({ success: true }, { status: statuses.shift() ?? 200 });
  };
  return { seen, fetchImpl };
}
const given = (ticket, expiresIn = 300) => ({ type: TICKET_TYPE, ticket, expiresIn });

test("표를 받아 요청에 싣고, 남은 시간이 넉넉하면 다시 받지 않는다", async () => {
  const frame = fakeFrame({ reply: () => given("t1") });
  const server = fakeServer();
  const loginFetch = createLoginFetch(frame.win, server.fetchImpl);
  await Promise.all([loginFetch("/a"), loginFetch("/b", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })]);
  await loginFetch("/c");
  assert.deepEqual(server.seen.map((s) => s.auth), ["Bearer t1", "Bearer t1", "Bearer t1"]);
  assert.equal(new Headers(server.seen[1].init.headers).get("content-type"), "application/json");
  assert.deepEqual(frame.asked, [{ data: { type: TICKET_REQUEST_TYPE }, target: "*" }]);
  assert.equal(frame.timers.size, 0);
  assert.equal(frame.listeners.size, 0);
});

test("곧 끝날 표는 새로 받는다", async () => {
  const frame = fakeFrame({ reply: (n) => given(`t${n}`, 30) });
  const server = fakeServer();
  const loginFetch = createLoginFetch(frame.win, server.fetchImpl);
  await loginFetch("/a");
  await loginFetch("/a");
  assert.deepEqual(server.seen.map((s) => s.auth), ["Bearer t1", "Bearer t2"]);
});

test("서버가 표를 거절하면 새 표로 한 번만 다시 보낸다", async () => {
  const frame = fakeFrame({ reply: (n) => given(`t${n}`) });
  const server = fakeServer(401, 401, 200);
  const res = await createLoginFetch(frame.win, server.fetchImpl)("/a");
  assert.equal(res.status, 401);
  assert.deepEqual(server.seen.map((s) => s.auth), ["Bearer t1", "Bearer t2"]);
});

test("틀이 아닌 곳에서 열거나 부모가 표를 못 주면 서버를 부르지 않고 안내를 돌려준다", async () => {
  for (const frame of [fakeFrame({ embedded: false }), fakeFrame({ reply: () => given(null, 0) })]) {
    const server = fakeServer();
    const res = await createLoginFetch(frame.win, server.fetchImpl)("/a");
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { success: false, error: LOGIN_NEEDED_MESSAGE });
    assert.equal(server.seen.length, 0);
  }
});

test("모르는 주소나 부모가 아닌 창이 준 표는 쓰지 않는다", async () => {
  const frame = fakeFrame();
  const server = fakeServer();
  const pending = createLoginFetch(frame.win, server.fetchImpl)("/a");
  for (const origin of ["https://evil.example", "https://wedly.kr.evil.example", "https://evilwedly.kr", "http://consultant.wedly.kr"]) {
    frame.deliver({ source: frame.parent, origin, data: given("나쁜 표") });
  }
  frame.deliver({ source: {}, origin: ERP, data: given("나쁜 표") });
  frame.deliver({ source: frame.parent, origin: ERP, data: null });
  await settle();
  assert.equal(server.seen.length, 0);
  // 컨설턴트가 쓰는 회사 도메인은 받는다.
  frame.deliver({ source: frame.parent, origin: "https://consultant.wedly.kr", data: given("t1") });
  await pending;
  assert.deepEqual(server.seen.map((s) => s.auth), ["Bearer t1"]);
});

test("부모가 늦게 준비돼도 되풀이해 묻고, 끝내 답이 없으면 안내한다", async () => {
  const frame = fakeFrame({ reply: (n) => (n === 3 ? given("t1") : null) });
  const server = fakeServer();
  const pending = createLoginFetch(frame.win, server.fetchImpl)("/a");
  const [again] = [...frame.timers.values()];
  again();
  again();
  assert.equal((await pending).status, 200);
  assert.equal(frame.asked.length, 3);

  const silent = fakeFrame();
  const waiting = createLoginFetch(silent.win, fakeServer().fetchImpl)("/a");
  const [, giveUp] = [...silent.timers.values()];
  giveUp();
  assert.equal((await waiting).status, 401);
  assert.equal(silent.timers.size, 0);
});

test("화면은 개발 요청 통로를 로그인 표를 싣는 함수로만 부른다", () => {
  const root = fileURLToPath(new URL("../app", import.meta.url));
  const screens = readdirSync(root, { recursive: true }).filter((name) => name.endsWith(".tsx"));
  let calls = 0;
  for (const name of screens) {
    const source = readFileSync(path.join(root, name), "utf8");
    // 통로 주소가 적힌 자리마다 바로 앞의 함수 이름을 본다(주소가 조건식 안에 있어도 같은 문장이다).
    for (const [statement] of source.matchAll(/[^;]*?["'`]\/api\/dev-request[^;]*/g)) {
      assert.match(statement, /\bloginFetch\(/, `${name}: ${statement.trim().slice(0, 80)}`);
      assert.doesNotMatch(statement, /(?<![\w.])fetch\(/, `${name}: ${statement.trim().slice(0, 80)}`);
      calls += 1;
    }
  }
  assert.ok(calls >= 6, `통로를 부르는 자리 ${calls}곳`);
});
