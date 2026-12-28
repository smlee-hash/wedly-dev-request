// 개발 요청 앱의 서버 통로가 로그인 없이 열리지 않는지 실제로 불러 본다. 노션·DB·부모 앱은 가짜다.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadTs } from "../scripts/load-ts-module.mjs";

process.env.NOTION_TOKEN = "시험용";
process.env.NOTION_DATABASE_ID = "11111111222233334444555555555555";
const OWN_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const VERIFY_URL = "https://wedly-erp-production.up.railway.app/api/dev-request-ticket/verify";

const touched = { db: 0 };
globalThis.__touched = touched;
const stubs = {
  "@/lib/prisma": `export const prisma = { devRequestImage: {
    create: async () => { globalThis.__touched.db += 1; return { id: "img1" }; },
    findMany: async () => { globalThis.__touched.db += 1; return []; },
  } };`,
};
const main = await loadTs("app/api/dev-request/route.ts", { stubs });
const upload = await loadTs("app/api/dev-request/upload/route.ts", { stubs });

const realFetch = globalThis.fetch;
const realNow = Date.now;
const realError = console.error;
afterEach(() => { globalThis.fetch = realFetch; Date.now = realNow; console.error = realError; touched.db = 0; });

let serial = 0;
/** 모양만 맞는 표. 진짜인지는 부모 앱(가짜)이 답한다. 매번 다른 표라 앞 시험의 기억을 쓰지 않는다. */
function ticket(over = {}) {
  const payload = { v: 1, iss: "wedly-erp", sub: `u${(serial += 1)}`, exp: Math.floor(Date.now() / 1000) + 300, ...over };
  return `${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${"s".repeat(43)}`;
}
/** 바깥으로 나간 요청을 적고, 부모 앱과 노션 흉내를 낸다. */
function fakeOutside({ parent, page } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", init, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    if (String(url) === VERIFY_URL) {
      return parent ? parent() : Response.json({ success: true, data: { app: "wedly-erp", name: "홍길동" } });
    }
    if (String(url).includes("/v1/pages/") && (init.method ?? "GET") === "GET") {
      return Response.json(page ?? { parent: { database_id: "11111111-2222-3333-4444-555555555555" }, properties: { 앱: { select: { name: "wedly-erp" } } } });
    }
    return Response.json({ id: OWN_ID, results: [], properties: { 카테고리: {}, "요청 페이지": {} } });
  };
  return calls;
}
const request = (method, { auth, body, query = "" } = {}) => new Request(`https://dev-request.example/api/dev-request${query}`, {
  method,
  headers: { ...(auth === undefined ? {} : { Authorization: auth }), ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) },
  body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
});
function file() {
  const form = new FormData();
  form.append("images", new File(["x"], "a.png", { type: "image/png" }));
  return form;
}
const DOORS = [
  ["목록 보기", (auth) => main.GET(request("GET", { auth, query: "?app=wedly-erp" }))],
  ["등록", (auth) => main.POST(request("POST", { auth, body: { title: "제목", content: "내용" } }))],
  ["고치기", (auth) => main.PATCH(request("PATCH", { auth, body: { id: OWN_ID, status: "완료" } }))],
  ["지우기", (auth) => main.DELETE(request("DELETE", { auth, body: { id: OWN_ID } }))],
  ["파일 올리기", (auth) => upload.POST(request("POST", { auth, body: file() }))],
];

test("표가 없거나 모양이 틀리면 통로가 모두 401 이고 바깥을 부르지 않는다", async () => {
  const bad = [undefined, "", "Bearer ", "Bearer abc", `Basic ${ticket()}`, `Bearer ${ticket({ iss: "other-app" })}`,
    `Bearer ${ticket({ iss: "__proto__" })}`, `Bearer ${ticket({ iss: "constructor" })}`, `Bearer ${ticket({ iss: 1 })}`,
    `Bearer ${ticket({ exp: "내일" })}`, `Bearer bnVsbA.${"s".repeat(43)}`];
  for (const [name, call] of DOORS) {
    for (const auth of bad) {
      const calls = fakeOutside();
      const res = await call(auth);
      assert.equal(res.status, 401, `${name} ${auth}`);
      const body = await res.json();
      assert.equal(body.success, false);
      assert.match(body.error, /로그인/);
      assert.deepEqual(calls, [], name);
    }
  }
  assert.deepEqual(touched, { db: 0 });
});

test("부모 앱이 아니라고 하면 401, 확인하지 못하면 503 이고 노션·DB 를 건드리지 않는다", async () => {
  console.error = () => {};
  const answers = [
    [401, () => Response.json({ success: false }, { status: 401 })],
    [503, () => Response.json({ success: false }, { status: 503 })],
    [503, () => new Response(null, { status: 307, headers: { Location: "/login" } })],
    [503, () => new Response("<html></html>")],
    [503, () => Response.json({ success: true })],
    [503, () => Response.json({ success: true, data: { app: "wedly-hive-collab", name: "홍길동" } })],
    [503, () => { throw new Error("끊김"); }],
  ];
  for (const [name, call] of DOORS) {
    for (const [status, parent] of answers) {
      const calls = fakeOutside({ parent });
      assert.equal((await call(`Bearer ${ticket()}`)).status, status, name);
      assert.deepEqual(calls.map((c) => c.url), [VERIFY_URL], name);
      assert.equal(calls[0].init.redirect, "manual");
    }
  }
  assert.deepEqual(touched, { db: 0 });
});

test("로그인한 사람은 통로를 지금처럼 쓴다", async () => {
  for (const [name, call] of DOORS) {
    fakeOutside();
    const res = await call(`Bearer ${ticket()}`);
    assert.equal(res.status, 200, name);
    assert.equal((await res.json()).success, true, name);
  }
  assert.equal(touched.db, 1);
});

test("주소에 다른 앱을 적어도 자기 앱 요청만 읽는다", async () => {
  for (const [query, page] of [["?app=wedly-hive-collab", null], ["", null], ["?page=고객", "고객"]]) {
    const calls = fakeOutside();
    await main.GET(request("GET", { auth: `Bearer ${ticket()}`, query }));
    const mine = { property: "앱", select: { equals: "wedly-erp" } };
    assert.deepEqual(calls.at(-1).body.filter, page ? { and: [mine, { property: "세부 페이지", rich_text: { equals: page } }] } : mine);
  }
});

test("등록할 때 앱과 요청자는 확인된 값으로 적는다", async () => {
  const calls = fakeOutside();
  await main.POST(request("POST", { auth: `Bearer ${ticket()}`, body: { title: "제목", content: "내용", app: "wedly-hive-collab", requester: "대표님", page: "고객" } }));
  const created = calls.find((c) => c.url.endsWith("/v1/pages")).body;
  assert.equal(created.properties["앱"].select.name, "wedly-erp");
  assert.equal(created.properties["요청자"].rich_text[0].text.content, "홍길동");
  assert.equal(created.properties["세부 페이지"].rich_text[0].text.content, "고객");
  assert.doesNotMatch(JSON.stringify(created), /대표님/);
});

test("다른 앱 요청·다른 게시판 글·이상한 번호는 고치지도 지우지도 못한다", async () => {
  const db = "11111111-2222-3333-4444-555555555555";
  const pages = [
    { parent: { database_id: db }, properties: { 앱: { select: { name: "wedly-hive-collab" } } } },
    { parent: { database_id: db }, properties: { 앱: { select: null } } },
    { parent: { database_id: "99999999-2222-3333-4444-555555555555" }, properties: { 앱: { select: { name: "wedly-erp" } } } },
    { parent: { type: "workspace" }, properties: {} },
  ];
  const auth = `Bearer ${ticket()}`;
  const tries = [...pages.map((page) => [OWN_ID, page]), ["../databases/1", undefined], ["1", undefined], [{ x: 1 }, undefined]];
  for (const [id, page] of tries) {
    for (const [method, call] of [["PATCH", main.PATCH], ["DELETE", main.DELETE]]) {
      const calls = fakeOutside({ page });
      assert.equal((await call(request(method, { auth, body: { id, status: "완료" } }))).status, 404);
      assert.equal(calls.some((c) => c.method === "PATCH"), false);
    }
  }
});

test("같은 표는 1분 동안 다시 묻지 않고, 1분이 지나거나 표가 끝나면 다시 묻는다", async () => {
  const start = realNow();
  const asked = async (auth) => {
    const calls = fakeOutside();
    await main.GET(request("GET", { auth }));
    return calls.filter((c) => c.url === VERIFY_URL).length;
  };
  Date.now = () => start;
  const long = `Bearer ${ticket()}`;
  const short = `Bearer ${ticket({ exp: Math.floor(start / 1000) + 10 })}`;
  assert.deepEqual([await asked(long), await asked(long), await asked(short), await asked(short)], [1, 0, 1, 0]);
  Date.now = () => start + 11_000;
  assert.deepEqual([await asked(long), await asked(short)], [0, 1]);
  Date.now = () => start + 61_000;
  assert.equal(await asked(long), 1);
});

test("개발 요청 통로는 새로 생기는 것까지 모두 로그인 확인으로 시작한다", () => {
  // 유료 AI 를 부르는 통로는 시험에서 불러 보지 않는다. 대신 무엇보다 먼저 로그인을 확인하는지 코드로 본다.
  const root = fileURLToPath(new URL("../app/api/dev-request", import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((name) => /(^|\/)route\.tsx?$/.test(name));
  assert.deepEqual(files.sort(), ["route.ts", "structure/route.ts", "upload/route.ts"]);
  let doors = 0;
  for (const name of files) {
    const source = readFileSync(path.join(root, name), "utf8");
    const exported = source.match(/^export\s+(?!const dynamic = "force-dynamic";$).*$/gm);
    for (const line of exported) {
      assert.match(line, /^export async function (GET|POST|PATCH|DELETE)\(req: Request\) \{$/, `${name}: ${line}`);
      const start = source.slice(source.indexOf(line) + line.length);
      assert.ok(start.startsWith("\n  const login = await requireLogin(req);\n  if (login instanceof NextResponse) return login;\n"), `${name}: ${line}`);
      doors += 1;
    }
  }
  assert.equal(doors, 6);
});
