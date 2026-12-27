// WEDLY 디자인 기초(글꼴·색 이름·안내문)가 이 앱에서 빠지지 않았는지 보는 0원 시험 — NO.1107.
// 빌드(build 스크립트)가 린트 다음에 돌린다. 화면을 띄우지 않고 파일 글자만 읽는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const PRETENDARD_CSS = "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
const TOKENS = [
  "navy", "accent", "red", "green", "orange", "gold", "purple", "teal", "pink",
  "accent-ink", "accent-hover", "accent-active", "green-ink", "red-ink", "red-hover", "red-active",
  "gold-ink", "purple-ink", "teal-ink", "pink-ink", "t1", "t2", "t3", "muted",
  "bg-blue", "bg-green", "bg-red", "bg-yellow", "bg-purple", "bg-teal", "bg-pink", "bg-gray", "bg-sidebar", "bg-page",
  "bd", "bd-blue", "bd-green", "bd-red",
].map((name) => `wedly-${name}`);

function styleSources(directory) {
  return readdirSync(path.join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return styleSources(file);
    return /\.(?:css|tsx)$/.test(entry.name) ? [file] : [];
  });
}

test("영문·숫자는 Inter, 한글은 Pretendard Variable 을 앱이 직접 내려 준다", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /import \{ Inter \} from "next\/font\/google"/);
  assert.match(layout, /variable: "--font-inter"/);
  assert.match(layout, /<html[^>]*className=\{inter\.variable\}/);
  assert.ok(layout.includes(`import "${PRETENDARD_CSS}"`), "Pretendard 가변 글꼴 조각 CSS 가 연결되지 않았습니다.");
  assert.doesNotMatch(layout, /Noto_Sans_KR/);
  assert.ok(createRequire(import.meta.url).resolve(PRETENDARD_CSS), "pretendard 꾸러미가 설치되지 않았습니다.");
  assert.match(read("package.json"), /"dependencies": \{[^}]*"pretendard":/, "pretendard 는 배포본에도 남는 dependencies 에 둡니다.");
});

test("화면 글꼴을 바깥 주소에서 받지 않는다", () => {
  const outside = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net[^"')\s]*pretendard|unpkg\.com[^"')\s]*pretendard/i;
  assert.deepEqual(styleSources("app").filter((file) => outside.test(read(file))), []);
});

test("Tailwind 설정이 WEDLY 색 이름 38종과 글꼴 순서를 쓴다", () => {
  const tokens = read("wedly-design-tokens.ts");
  const canonical = tokens.slice(tokens.indexOf("WEDLY_COLORS = {"), tokens.indexOf("} as const;"));
  const found = [...canonical.matchAll(/^ {2}"(wedly-[a-z0-9-]+)": "#[0-9A-F]{6}",$/gm)].map((match) => match[1]);
  assert.deepEqual(found.sort(), [...TOKENS].sort());

  const legacy = tokens.slice(tokens.indexOf("LEGACY_BACKGROUND_COLORS = {"));
  assert.doesNotMatch(legacy, /#[0-9A-Fa-f]{6}/, "옛 바탕색 이름은 값을 따로 적지 않고 정본 이름을 가리킵니다.");
  assert.match(legacy, /"var\(--font-inter\)"[\s\S]*"Pretendard Variable"/, "Inter 다음에 Pretendard 순서여야 합니다.");

  const config = read("tailwind.config.ts");
  assert.match(config, /\.\.\.WEDLY_COLORS/);
  assert.match(config, /\.\.\.LEGACY_BACKGROUND_COLORS/);
  assert.match(config, /sans: WEDLY_FONT_SANS/);
});

test("연한 바탕 위 글자는 진한 색 이름(-ink)이나 본문색을 쓴다", () => {
  // 새 바탕색은 전보다 진해서 옛 글자색을 그대로 두면 딱지·안내 글자가 흐려진다(NO.1107 배지 부품에서 실제로 빠졌던 자리).
  const token = /(?<![\w-])((?:[a-z-]+:)*)(bg-(?:wedly-)?bg-(?:blue|green|red|yellow|purple)|text-\[#[0-9A-Fa-f]{6}\]|text-wedly-(?:accent|green|red|purple|orange|gold))(?!\/)(?![\w-])/g;
  const pale = (part) => {
    const found = [...part.matchAll(token)];
    const washed = new Set(found.filter((match) => match[2].startsWith("bg-")).map((match) => match[1]));
    return found.some((match) => match[2].startsWith("text-") && washed.has(match[1]));
  };
  const wrong = ["app", "components"].filter((directory) => existsSync(path.join(ROOT, directory))).flatMap(styleSources)
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) => read(file).split("\n").flatMap((line, index) => {
      const parts = line.includes("bg:") && line.includes("color:") ? [line] : [...line.matchAll(/(["'`])([^"'`]*)\1/g)].map((match) => match[2])
        // 안쪽에 따옴표가 든 백틱 글은 ${…} 를 걷어 낸 바깥 글자도 본다.
        .concat([...line.matchAll(/`((?:[^`$]|\$\{[^}]*\}|\$)*)`/g)].map((match) => match[1].replace(/\$\{[^}]*\}/g, " ")));
      return parts.some(pale) ? [`${file}:${index + 1}`] : [];
    }));
  assert.deepEqual(wrong, []);
});

test("앱 안내문이 새 화면의 고정 입구를 알려 준다", () => {
  const block = /<!-- BEGIN:wedly-design-core -->[\s\S]*<!-- END:wedly-design-core -->/.exec(read("AGENTS.md"))?.[0] ?? "";
  for (const phrase of ["@wedly/ui-shared/design/styles.css", "@wedly/ui-shared/design/<역할>", "WedlyDesignProvider", 'data-wedly-design="wedly"', "Pretendard Variable"]) {
    assert.ok(block.includes(phrase), `AGENTS.md 디자인 규칙에 「${phrase}」 안내가 없습니다.`);
  }
  assert.equal(read("CLAUDE.md").trim(), "@AGENTS.md");
});
