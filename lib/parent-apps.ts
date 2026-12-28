// 개발 요청 화면을 틀(iframe)로 여는 앱들. 로그인은 이 앱들이 확인해 준다.
//
// 이 저장소는 공개돼 있다. 여기 적힌 것은 모두 누구나 여는 주소이고 비밀값이 아니다.
const PARENT_SERVERS: Record<string, string> = {
  "wedly-erp": "https://wedly-erp-production.up.railway.app",
  "wedly-hive-collab": "https://wedly-hive-collab-production-1dce.up.railway.app",
  "wedly-illua-collab": "https://wedly-illua-collab-production.up.railway.app",
  "wedly-report-app": "https://wedly-subsidy-report-app-production.up.railway.app",
  "gyeongjeong-report-app": "https://gyeongjeong-report-app-production.up.railway.app",
  "wedly-corp-consulting": "https://wedly-corp-consulting-app-production.up.railway.app",
};

/** 내 컴퓨터에서 두 앱을 함께 띄워 볼 때만 쓰는 부모 주소. 운영에서는 값이 있어도 읽지 않는다. */
function localParent(): string | undefined {
  return process.env.NODE_ENV === "production" ? undefined : process.env.NEXT_PUBLIC_DEV_PARENT_ORIGIN;
}

/** 그 앱의 로그인을 되물을 서버 주소. 모르는 앱이면 null. */
export function parentServerOf(app: unknown): string | null {
  if (typeof app !== "string" || !Object.hasOwn(PARENT_SERVERS, app)) return null;
  return localParent() ?? PARENT_SERVERS[app];
}

/** 이 주소에서 온 로그인 표를 받아도 되는지. ERP·일루아는 회사 도메인(m·consultant.wedly.kr)으로도 열린다. */
export function isParentOrigin(origin: string): boolean {
  return Object.values(PARENT_SERVERS).includes(origin)
    || /^https:\/\/[a-z0-9-]+\.wedly\.kr$/.test(origin)
    || origin === localParent();
}
