# WEDLY 개발 요청 앱 — 프로젝트 개발 규칙

<!-- BEGIN:wedly-design-core -->
## WEDLY 디자인 공통 규칙 (전 앱 통일 — 2026-12-28 NO.1107)

- **값(색·글꼴·간격·카드 외곽·상태 박스)의 정본은 전역 `wedly-design-system` 스킬이다.** 값을 이 문서에 복사하지 말고 정본을 참조한다. 주 파랑(accent)은 `#006AFF` (2026-08-23 사장님 확정, 전 매체 통일).
- **새 화면은 ERP `/design-system` 의 「위들리 적용판」을 고정 입구로만 가져온다.** 디자인 키트가 바뀌어도 입구 이름은 그대로라, `@wedly/ui-shared` 핀만 올리면 새 적용판을 받는다.
  - 감싸개: 루트 레이아웃 `<body>` 안을 `import { WedlyDesignProvider } from "@wedly/ui-shared/design"` 로 한 번 감싼다. 알림(Toaster)이 들어 있으니 앱에 따로 두지 않는다. 루트 레이아웃은 서버 부품으로 둔다.
  - 스타일: 전역 CSS 맨 위 `@import "@wedly/ui-shared/design/styles.css";` 한 줄(Tailwind 가 들어 있어 `@import "tailwindcss"` 는 뺀다).
  - 표식: `<html data-wedly-design="wedly">`.
  - 부품: `@wedly/ui-shared/design/<역할>` (예: `design/data-table`).
  - 키트 내부 경로(`@wedly/ui-shared/boardui/*`·`@wedly/ui-shared/sources/*`)는 직접 가져오지 않는다. 유료(Pro) 원본은 wedly-erp 밖으로 옮기지 않는다.
- **이 앱의 상태:** Tailwind v3.4 라 위 고정 입구를 아직 연결하지 않았다. 글꼴과 색 이름 38종(`wedly-design-tokens.ts`)만 먼저 맞췄다. Tailwind v4 로 옮길 때 위 네 가지를 함께 연결한다.
- **글꼴:** 영문·숫자 Inter, 한글 Pretendard Variable. 앱이 직접 내려 주고 바깥 글꼴 주소(CDN)는 쓰지 않는다. `lib/design-foundation.test.mjs` 가 빌드 때 확인한다.
- **raw Tailwind 컬러 스케일(`bg-red-500`, `text-green-600` 등)·임의 hex 금지** — WEDLY 토큰 클래스(`wedly-*`)만 사용. UI 코드 변경 후 커밋 직전에 검사하고, 이번에 더하거나 고친 줄이 결과에 있으면 "완료" 선언 금지:

```bash
grep -rnE "(bg|text|border|from|to)-(green|amber|red|sky|blue|indigo|violet|pink|gray|slate|zinc|orange|yellow|lime|emerald|teal|cyan|rose|fuchsia)-(50|100|200|300|400|500|600|700|800|900)" app/ 2>/dev/null
```

- **카드·깊이 표준 v2 (2026-08-23)**: 외곽 `rounded-2xl` + `border border-wedly-bd` + 층 그림자 `shadow-[0_1px_2px_rgba(10,34,68,0.05),0_6px_18px_rgba(10,34,68,0.08)]` / 내부 카드 `rounded-xl` + 회색 층 `bg-wedly-bg-gray/70`(흰 위 흰 금지) / 상태 박스는 원형 아이콘(의미색 채움)+본문 t2 / 탭은 알약(pill)만. 상세·실물은 정본 스킬과 ERP `/design-system` 화면
- **상태 박스**: 성공 `bg-wedly-bg-green`+`text-wedly-green-ink`+`border-wedly-bd-green` · 경고 `bg-wedly-bg-yellow`+`text-wedly-t1` · 에러 `bg-wedly-bg-red`+`text-wedly-red-ink`+`border-wedly-bd-red`. 연한 바탕 위 글자는 `-ink` 색을 쓴다(노랑 바탕만 `t1`).
- 화면을 만들거나 고칠 때는 `wedly-ui-hierarchy` 스킬(위계·구조 절차)을 함께 적용한다.
<!-- END:wedly-design-core -->

## 로그인 확인 (2026-12-28)

- **`app/api/dev-request` 아래 통로는 모두 맨 앞에서 `requireLogin(req)` 를 부른다.** 앱 이름과 요청자는 화면이 보낸 값이 아니라 `requireLogin` 이 돌려준 값을 쓴다.
- 화면에서 이 통로를 부를 때는 `fetch` 대신 `loginFetch`(`lib/parent-ticket.ts`)를 쓴다.
- 표를 주는 앱을 늘리려면 그 앱에 표 통로를 먼저 배포하고 `lib/parent-apps.ts` 에 주소를 한 줄 더한다. 흐름은 `docs/superpowers/specs/2026-12-28-dev-request-login-design.md`.
