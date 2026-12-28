// 시험 파일(.mjs)이 이 앱의 TS 파일을 그대로 불러오게 돕는다. 이 앱에는 TS 시험 도구가 없다.
// 불러오는 파일과 그 파일이 가져오는 파일(./x·@/x)을 JS 로 바꿔 node_modules/.cache 아래에 두고 불러온다.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CACHE = path.join(ROOT, "node_modules/.cache/wedly-ts-test");
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])([^"'\n]+)\2/g;

function sourceFile(base) {
  const found = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find((file) => /\.tsx?$/.test(file) && existsSync(file));
  if (!found) throw new Error(`TS 파일을 찾지 못했습니다: ${path.relative(ROOT, base)}`);
  return found;
}

/**
 * @param {string} entry 저장소 뿌리에서 본 TS 파일 경로
 * @param {{ stubs?: Record<string, string> }} [options] stubs: 가져오는 이름 → 대신 쓸 JS 코드(DB·바깥 서비스용)
 */
export async function loadTs(entry, { stubs = {} } = {}) {
  mkdirSync(CACHE, { recursive: true });
  const out = mkdtempSync(path.join(CACHE, "run-"));
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
  const done = new Map();

  const emit = (name, code) => {
    const target = path.join(out, `${name.replace(/[^A-Za-z0-9]+/g, "_")}.mjs`);
    writeFileSync(target, code);
    return pathToFileURL(target).href;
  };
  const convert = (file) => {
    if (done.has(file)) return done.get(file);
    const name = path.relative(ROOT, file);
    done.set(file, pathToFileURL(path.join(out, `${name.replace(/[^A-Za-z0-9]+/g, "_")}.mjs`)).href);
    const js = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    return emit(name, js.replace(SPECIFIER, (_all, lead, quote, specifier) => `${lead}${quote}${resolve(specifier, file)}${quote}`));
  };
  const resolve = (specifier, from) => {
    if (Object.hasOwn(stubs, specifier)) {
      if (!done.has(specifier)) done.set(specifier, emit(`stub-${specifier}`, stubs[specifier]));
      return done.get(specifier);
    }
    if (specifier.startsWith("@/")) return convert(sourceFile(path.join(ROOT, specifier.slice(2))));
    if (specifier.startsWith(".")) return convert(sourceFile(path.resolve(path.dirname(from), specifier)));
    // next 는 확장자 없는 하위 경로를 Node 가 바로 찾지 못한다.
    return specifier === "next/server" ? "next/server.js" : specifier;
  };
  return import(convert(sourceFile(path.join(ROOT, entry))));
}
