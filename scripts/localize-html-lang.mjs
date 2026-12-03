// 언어별 공개 페이지(out/en.html, out/en/**.html …)의 <html lang>을 그 언어로 바꾼다.
//
// 왜 빌드 후처리인가: 정적 export의 루트 layout은 요청 경로를 모르므로 모든 HTML이 같은
// lang="ko"로 구워진다. 언어마다 루트 layout을 따로 두려면 앱 전체 라우트를 route group으로
// 옮겨야 해서, 결과 HTML의 속성 하나만 고친다. 클라이언트에선 LocaleProvider가 같은 값을 설정한다.
// 접두사 언어 목록은 frontend/src/lib/seo.ts의 PREFIXED_LOCALES와 같아야 한다.
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LOCALES = ["en", "es", "ja", "zh"];
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "frontend", "out");
const ROOT_TAG = /<html lang="ko"/;

function htmlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return htmlFiles(full);
    return name.endsWith(".html") ? [full] : [];
  });
}

let changed = 0;
for (const locale of LOCALES) {
  const files = [path.join(out, `${locale}.html`), ...htmlFiles(path.join(out, locale))];
  for (const file of files) {
    const html = readFileSync(file, "utf8");
    if (!ROOT_TAG.test(html)) {
      throw new Error(`<html lang="ko"> not found in ${path.relative(out, file)} — check the root layout`);
    }
    writeFileSync(file, html.replace(ROOT_TAG, `<html lang="${locale}"`));
    changed += 1;
  }
}
console.log(`localize-html-lang: set <html lang> on ${changed} files`);
