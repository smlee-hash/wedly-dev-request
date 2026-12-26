#!/usr/bin/env node
// WEDLY 린트 동결(기준선) 검사 — 자립형 스크립트. 외부 꾸러미에 기대지 않는다.
// 이 파일은 `wedly-lint-freeze init` 이 저장소의 scripts/ 에 써 넣는다. 원본은 설정 저장소 core/lint-freeze/ 에 있다.
//
// 하는 일: `eslint -f json` 결과를 「파일·규칙별 오류 개수」로 줄여 `.wedly-lint-baseline.json`(기준선)과 견준다.
//   - 어느 칸이라도 기준선보다 늘면 칸을 쉬운 말로 적고 종료 코드 1 (빌드가 멈춘다).
//   - 줄어든 것은 통과한다. 기준선을 줄이는 길: `node scripts/wedly-lint-baseline.mjs --update`
//   - `--update` 도 어느 칸을 늘리지는 못한다(늘어나면 거부) — 새 오류를 기준선에 묻는 길을 막는다.
//
// 쓰는 법:
//   node scripts/wedly-lint-baseline.mjs                  전체 검사 (npm run lint 가 부른다)
//   node scripts/wedly-lint-baseline.mjs --files a.ts b.ts  바뀐 파일만 검사
//   node scripts/wedly-lint-baseline.mjs --init           기준선 처음 만들기(이미 있으면 거부)
//   node scripts/wedly-lint-baseline.mjs --update         기준선 줄이기(늘어나면 거부)
//   --json 을 붙이면 사람이 아닌 도구용 JSON 한 줄로 낸다.
// 종료 코드: 0 통과 / 1 새 오류 또는 거부 / 2 기준선 없음·사용법 오류 / 3 eslint 를 돌리지 못함(검사 못 함)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = path.join(ROOT, ".wedly-lint-baseline.json");
const BASELINE_NAME = ".wedly-lint-baseline.json";
const TIMEOUT_MS = 900000;

const argv = process.argv.slice(2);
const flags = new Set();
const files = [];
let inFiles = false;
for (const arg of argv) {
  if (arg === "--files") {
    inFiles = true;
  } else if (arg.startsWith("--")) {
    inFiles = false;
    flags.add(arg);
  } else if (inFiles) {
    // 지금 폴더 기준으로 준 경로도 저장소 뿌리 기준 경로로 맞춘다(기준선 키와 같은 모양)
    files.push(path.relative(ROOT, path.resolve(process.cwd(), arg)).split(path.sep).join("/"));
  } else {
    console.error(`알 수 없는 인자입니다: ${arg}`);
    process.exit(2);
  }
}
const asJson = flags.has("--json");

function finish(code, payload, lines) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  } else {
    for (const line of lines) console.log(line);
  }
  process.exit(code);
}

function posix(p) {
  return p.split(path.sep).join("/");
}

function findEslint() {
  const bin = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "eslint.cmd" : "eslint");
  if (fs.existsSync(bin)) return { cmd: bin, args: [] };
  return { cmd: "npx", args: ["--no-install", "eslint"] };
}

// eslint 를 돌려 {파일: {규칙: 오류 개수}} 를 만든다. 돌리지 못하면 reason 을 돌려준다.
function currentCounts(onlyFiles) {
  const { cmd, args } = findEslint();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wedly-lint-"));
  const out = path.join(dir, "out.json");
  try {
    // . 탐색은 ESLint 8 overrides 의 추가 확장자도 찾는다. 명시 글롭은 JSX·MJS·CJS까지 보완한다.
    const target = onlyFiles.length > 0 ? onlyFiles.map((file) => file.startsWith("-") ? `./${file}` : file)
      : [".", ...["ts", "tsx", "js", "jsx", "mjs", "cjs"].map((ext) => `**/*.${ext}`)];
    const run = spawnSync(cmd, [...args, "-f", "json", "-o", out, "--no-error-on-unmatched-pattern", ...target], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (run.error) return { reason: `eslint 를 실행하지 못했습니다 — ${run.error.message}` };
    if (!fs.existsSync(out)) {
      const why = `${run.stderr || ""}`.trim().split("\n").slice(-3).join(" ").slice(0, 300);
      return { reason: `eslint 결과가 나오지 않았습니다(종료 ${run.status})${why ? ` — ${why}` : ""}` };
    }
    let results;
    try {
      results = JSON.parse(fs.readFileSync(out, "utf8"));
    } catch {
      return { reason: "eslint 결과를 읽지 못했습니다" };
    }
    const counts = Object.create(null);
    const seen = new Set();
    for (const result of results) {
      const rel = posix(path.relative(ROOT, result.filePath));
      // 디렉터리와 글롭이 같은 파일을 반환해도 오류 수는 파일마다 한 번만 센다.
      if (seen.has(rel)) continue;
      seen.add(rel);
      for (const message of result.messages || []) {
        if (message.severity !== 2) continue;
        const rule = message.ruleId || "parse-error";
        if (!Object.prototype.hasOwnProperty.call(counts, rel)) counts[rel] = Object.create(null);
        counts[rel][rule] = countAt(counts, rel, rule) + 1;
      }
    }
    return { counts };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE)) return { missing: true };
  try {
    const data = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
    if (!data || typeof data.counts !== "object" || data.counts === null) return { broken: true };
    return { counts: sortedCounts(data.counts) };
  } catch {
    return { broken: true };
  }
}

function countAt(counts, file, rule) {
  if (!Object.prototype.hasOwnProperty.call(counts, file)) return 0;
  const rules = counts[file];
  return Object.prototype.hasOwnProperty.call(rules, rule) ? rules[rule] : 0;
}

function sortedCounts(counts) {
  const out = Object.create(null);
  for (const file of Object.keys(counts).sort()) {
    const rules = Object.create(null);
    for (const rule of Object.keys(counts[file]).sort()) {
      if (counts[file][rule] > 0) rules[rule] = counts[file][rule];
    }
    if (Object.keys(rules).length > 0) out[file] = rules;
  }
  return out;
}

function saveBaseline(counts) {
  const data = {
    version: 1,
    tool: "eslint",
    note: "지금 있는 린트 오류를 파일·규칙별 개수로 동결한 기준선입니다. 개수가 늘면 빌드가 멈춥니다. 줄이는 길: node scripts/wedly-lint-baseline.mjs --update",
    counts: sortedCounts(counts),
  };
  fs.writeFileSync(BASELINE, `${JSON.stringify(data, null, 2)}\n`);
}

// 기준선보다 늘어난 칸 목록과, 줄어든 칸 수
function compare(current, baseline, only) {
  const increased = [];
  let decreased = 0;
  const partial = only && only.length > 0;
  for (const file of Object.keys(current).sort()) {
    // 디렉터리·글롭은 ESLint 가 실제 파일로 펼친다. 반환된 결과를 입력 경로와 정확 일치로 거르지 않는다.
    for (const rule of Object.keys(current[file]).sort()) {
      const before = countAt(baseline, file, rule);
      if (current[file][rule] > before) increased.push({ file, rule, before, now: current[file][rule] });
    }
  }
  if (!partial) {
    for (const file of Object.keys(baseline)) {
      for (const rule of Object.keys(baseline[file])) {
        const now = countAt(current, file, rule);
        if (now < baseline[file][rule]) decreased += 1;
      }
    }
  }
  return { increased, decreased };
}

function describe(item) {
  return `${item.file} — 규칙 ${item.rule}: 기준 ${item.before}개 → 지금 ${item.now}개 (새로 ${item.now - item.before}개)`;
}

function cannotRun(reason) {
  finish(3, { ok: false, ran: false, violations: [], reason }, [`린트 검사를 하지 못했습니다 — ${reason}`]);
}

function refuseIncrease(increased, what) {
  const lines = increased.map(describe);
  finish(
    1,
    { ok: false, ran: true, violations: lines, violation_paths: increased.map((item) => item.file), reason: `${what}: 오류가 늘어난 칸이 있습니다` },
    [`${what}: 오류가 늘어난 칸이 ${increased.length}개 있습니다.`, ...lines.map((line) => `  - ${line}`), "새로 생긴 오류를 고친 뒤 다시 하세요. 기준선을 늘리는 것은 허용되지 않습니다."],
  );
}

function main() {
  if (flags.has("--init")) {
    if (fs.existsSync(BASELINE)) {
      finish(1, { ok: false, ran: false, violations: [], reason: "기준선이 이미 있습니다" }, [`기준선(${BASELINE_NAME})이 이미 있습니다. 줄이려면 --update 를 쓰세요.`]);
    }
    const now = currentCounts([]);
    if (!now.counts) cannotRun(now.reason);
    saveBaseline(now.counts);
    const cells = Object.values(now.counts).reduce((sum, rules) => sum + Object.keys(rules).length, 0);
    finish(0, { ok: true, ran: true, violations: [], reason: `기준선을 만들었습니다(${cells}칸)` }, [`기준선을 만들었습니다 — ${Object.keys(now.counts).length}개 파일·${cells}칸 (${BASELINE_NAME})`]);
  }

  const base = loadBaseline();
  if (base.missing) {
    finish(2, { ok: false, ran: false, violations: [], reason: "기준선 파일이 없습니다" }, [`기준선 파일(${BASELINE_NAME})이 없습니다. wedly-lint-freeze init 으로 먼저 만드세요.`]);
  }
  if (base.broken) {
    finish(2, { ok: false, ran: false, violations: [], reason: "기준선 파일을 읽지 못했습니다" }, [`기준선 파일(${BASELINE_NAME})을 읽지 못했습니다. 깨졌다면 git 에서 되돌리세요.`]);
  }

  if (flags.has("--update")) {
    if (files.length > 0) {
      finish(2, { ok: false, ran: false, violations: [], reason: "--update 는 --files 와 함께 쓰지 않습니다" }, ["--update 는 전체 검사로만 합니다(--files 와 함께 쓰지 않습니다)."]);
    }
    const now = currentCounts([]);
    if (!now.counts) cannotRun(now.reason);
    const { increased } = compare(now.counts, base.counts, null);
    if (increased.length > 0) refuseIncrease(increased, "기준선을 다시 쓰지 않았습니다");
    saveBaseline(now.counts);
    finish(0, { ok: true, ran: true, violations: [], reason: "기준선을 줄였습니다" }, [`기준선을 줄여 다시 썼습니다 (${BASELINE_NAME})`]);
  }

  const now = currentCounts(files);
  if (!now.counts) cannotRun(now.reason);
  const { increased, decreased } = compare(now.counts, base.counts, files);
  if (increased.length > 0) refuseIncrease(increased, "린트 동결 검사에 걸렸습니다");
  const tail = decreased > 0 ? ` — 기준보다 줄어든 칸 ${decreased}개(node scripts/wedly-lint-baseline.mjs --update 로 기준선을 줄이세요)` : "";
  finish(0, { ok: true, ran: true, violations: [], reason: "새 오류 없음" }, [`린트 동결 검사 통과 — 새 오류 없음${tail}`]);
}

main();
