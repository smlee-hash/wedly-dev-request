// 공용 린트 꾸러미(@wedly/eslint-plugin)의 규칙이 이 앱의 린트 설정(.eslintrc, ESLint 8)에서 정말 도는지 확인한다 — NO.700 「공용 묶음에 넣은 규칙이 모든 앱·공용 화면에서 돌아감(앱별 확인)」.
// probe 는 이 앱의 진짜 설정으로 규칙마다 일부러 틀린 글을 린트하고, 걸린 규칙이 꾸러미의 규칙 객체 그 자체인지까지 본다.
// 설정에서 plugin:@wedly/legacy-recommended 를 빼거나 같은 이름의 사본 규칙을 쓰면 이 시험이 실패한다. 빌드(build 스크립트)가 npm run lint(동결 검사) 바로 다음에 돌린다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { probe } from "@wedly/eslint-plugin/probe";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const RULES = ["require-disable-reason", "require-disable-expiry", "no-shared-deep-import", "no-double-cast", "no-weak-assertion", "no-console"];

test("공용 린트 꾸러미가 개발 요청 앱 린트 설정에 연결돼 있다 — 규칙 여섯 개가 모두 꾸러미의 규칙으로 오류가 된다", async () => {
  const results = await probe(new ESLint({ cwd: ROOT }), { cwd: ROOT, code: "lib/_lint_probe.ts", test: "lib/_lint_probe.test.mjs" });
  assert.deepEqual(
    results.map((r) => ({ rule: r.rule, caught: r.caught, copy: r.copy, ignored: r.ignored, error: r.error })),
    RULES.map((rule) => ({ rule, caught: true, copy: false, ignored: false, error: null })),
  );
});
