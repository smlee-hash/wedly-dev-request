import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { resolvePublicBaseUrl, isInternalHost, imageExtForMime } from "@/lib/public-base-url";
import { requireLogin } from "@/lib/require-login";

export const dynamic = "force-dynamic";

const NOTION_TOKEN = process.env.NOTION_TOKEN;
const NOTION_API = "https://api.notion.com/v1";
const DATABASE_ID = process.env.NOTION_DATABASE_ID || "93ae3ac1e9c64c879ec166ccc7fb1444";

let propertiesEnsured = false;

async function ensureDatabaseProperties() {
  if (propertiesEnsured) return;
  try {
    const res = await fetch(`${NOTION_API}/databases/${DATABASE_ID}`, {
      headers: { Authorization: `Bearer ${NOTION_TOKEN}`, "Notion-Version": "2022-06-28" },
    });
    const db = await res.json();
    const updates: Record<string, unknown> = {};

    if (!db.properties?.["카테고리"]) {
      updates["카테고리"] = {
        select: {
          options: [
            { name: "신규 기능", color: "blue" },
            { name: "기능 개선", color: "yellow" },
            { name: "버그 수정", color: "red" },
            { name: "UI·UX", color: "pink" },
            { name: "데이터", color: "green" },
            { name: "기타", color: "gray" },
          ],
        },
      };
    }

    if (!db.properties?.["요청 페이지"]) {
      updates["요청 페이지"] = { url: {} };
    }

    if (Object.keys(updates).length > 0) {
      await fetch(`${NOTION_API}/databases/${DATABASE_ID}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${NOTION_TOKEN}`,
          "Content-Type": "application/json",
          "Notion-Version": "2022-06-28",
        },
        body: JSON.stringify({ properties: updates }),
      });
    }

    propertiesEnsured = true;
  } catch { /* ignore */ }
}

const PAGE_ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const plainId = (id: unknown) => String(id ?? "").replace(/-/g, "").toLowerCase();

/** 이 게시판에 있는, 로그인한 앱의 요청인지. 번호만 알면 남의 앱 요청이나 다른 노션 글까지 고칠 수 있어 먼저 확인한다. */
async function isOwnRequest(id: unknown, app: string): Promise<boolean> {
  if (typeof id !== "string" || !PAGE_ID.test(id)) return false;
  const res = await fetch(`${NOTION_API}/pages/${id}`, {
    headers: { Authorization: `Bearer ${NOTION_TOKEN}`, "Notion-Version": "2022-06-28" },
    cache: "no-store",
  });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`노션 글을 확인하지 못했습니다 (HTTP ${res.status})`);
  const page = await res.json();
  return plainId(page.parent?.database_id) === plainId(DATABASE_ID) && page.properties?.["앱"]?.select?.name === app;
}
const notFound = () =>
  NextResponse.json({ success: false, error: "요청을 찾을 수 없어요. 목록을 새로고침해 주세요." }, { status: 404 });

// GET: 로그인한 앱의 요청 목록 조회 (?page=xxx 로 필터링)
export async function GET(req: Request) {
  const login = await requireLogin(req);
  if (login instanceof NextResponse) return login;
  if (!NOTION_TOKEN) {
    return NextResponse.json({ success: false, error: "NOTION_TOKEN 미설정" }, { status: 500 });
  }

  const { searchParams } = new URL(req.url);
  const pageFilter = searchParams.get("page");

  try {
    const conditions: Record<string, unknown>[] = [{ property: "앱", select: { equals: login.app } }];
    if (pageFilter) conditions.push({ property: "세부 페이지", rich_text: { equals: pageFilter } });

    const body: Record<string, unknown> = {
      filter: conditions.length === 1 ? conditions[0] : { and: conditions },
      sorts: [{ property: "요청일시", direction: "descending" }],
      page_size: 50,
    };

    const res = await fetch(`${NOTION_API}/databases/${DATABASE_ID}/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify(body),
    });

    const data = await res.json();
    const items = await Promise.all(
      (data.results || []).map(async (page: Record<string, unknown>) => {
        const props = page.properties as Record<string, Record<string, unknown>>;
        let content = "";
        try {
          const blocksRes = await fetch(`${NOTION_API}/blocks/${page.id}/children?page_size=50`, {
            headers: { Authorization: `Bearer ${NOTION_TOKEN}`, "Notion-Version": "2022-06-28" },
          });
          const blocksData = await blocksRes.json();
          content = (blocksData.results || [])
            .filter((b: Record<string, unknown>) => b.type === "paragraph")
            .map((b: Record<string, unknown>) => {
              const rt = (b as Record<string, Record<string, unknown>>).paragraph?.rich_text as Array<{ plain_text: string }> | undefined;
              return rt?.map((t) => t.plain_text).join("") || "";
            })
            .filter(Boolean)
            .join("\n");
        } catch { /* 블록 조회 실패 시 빈 내용 */ }

        let requesterName = (props["요청자"]?.rich_text as Array<{ plain_text: string }>)?.[0]?.plain_text || "";
        const lines = content.split("\n");
        if (!requesterName) {
          const requesterLine = lines.find((l: string) => l.startsWith("요청자:") || l.startsWith("요청자 :"));
          if (requesterLine) requesterName = requesterLine.replace(/^요청자\s*:\s*/, "").trim();
        }
        const cleanContent = lines
          .filter((l: string) => {
            const t = l.trim();
            if (t.startsWith("***") && t.endsWith("***")) return false;
            if (t.startsWith("요청자:") || t.startsWith("요청자 :")) return false;
            if (t === "---") return false;
            return true;
          })
          .join("\n")
          .replace(/^\n+|\n+$/g, "");

        return {
          id: page.id,
          title: (props["페이지"]?.title as Array<{ plain_text: string }>)?.[0]?.plain_text || "",
          content: cleanContent,
          priority: (props["우선 순위"]?.select as { name: string })?.name || "",
          status: (props["진행상태"]?.status as { name: string })?.name || "",
          category: (props["카테고리"]?.select as { name: string })?.name || "",
          app: (props["앱"]?.select as { name: string })?.name || "",
          page: (props["세부 페이지"]?.rich_text as Array<{ plain_text: string }>)?.[0]?.plain_text || "",
          no: props["NO"]?.number as number || 0,
          createdTime: props["요청일시"]?.created_time as string || "",
          requester: requesterName,
          sourceUrl: (props["요청 페이지"]?.url as string) || "",
        };
      })
    );

    return NextResponse.json({ success: true, data: items });
  } catch (err) {
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}

// POST: 새 요청 등록
export async function POST(req: Request) {
  const login = await requireLogin(req);
  if (login instanceof NextResponse) return login;
  if (!NOTION_TOKEN) {
    return NextResponse.json({ success: false, error: "NOTION_TOKEN 미설정" }, { status: 500 });
  }

  const { title, content, priority, category, page, imageIds, fileIds, sourceUrl } = await req.json();

  if (!title || !content) {
    return NextResponse.json({ success: false, error: "제목과 내용은 필수입니다" }, { status: 400 });
  }

  // 앱과 요청자는 화면이 보낸 값이 아니라 로그인에서 확인한 값으로 적는다.
  const { app, name: requesterName } = login;
  // 노션에 박는 이미지/파일 주소의 공개 베이스 URL — 절대 localhost(내부주소)가 들어가면 안 된다(NO.48).
  // 예전엔 req.url 호스트(Railway 내부 localhost:8080)가 박혀 노션에서 이미지가 깨졌다.
  // RAILWAY_PUBLIC_DOMAIN(헤더 무관·항상 정확)을 우선 신뢰하고 모든 후보에서 내부주소는 건너뛴다(헬퍼 단위테스트로 보장).
  const baseUrl = resolvePublicBaseUrl({
    envBase: process.env.PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_BASE_URL,
    railwayPublicDomain: process.env.RAILWAY_PUBLIC_DOMAIN,
    forwardedHost: req.headers.get("x-forwarded-host"),
    forwardedProto: req.headers.get("x-forwarded-proto"),
    reqUrl: req.url,
  });
  // 그래도 공개 주소를 못 구했으면(전부 내부주소) 로그로 남긴다 — 노션 이미지 깨짐을 운영로그에서 추적 가능.
  if (!baseUrl || isInternalHost(baseUrl)) {
    console.warn(`[dev-request] 공개 baseUrl 미확보 — 노션 이미지가 깨질 수 있음. baseUrl="${baseUrl}" RAILWAY_PUBLIC_DOMAIN=${process.env.RAILWAY_PUBLIC_DOMAIN || "(unset)"}`);
  }

  try {
    await ensureDatabaseProperties();

    const queryRes = await fetch(`${NOTION_API}/databases/${DATABASE_ID}/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({
        sorts: [{ property: "NO", direction: "descending" }],
        page_size: 1,
      }),
    });
    const queryData = await queryRes.json();
    const lastNo = (queryData.results?.[0]?.properties?.NO?.number as number) || 0;
    const newNo = lastNo + 1;

    const formattedContent = `${content}\n\n---\n요청자: ${requesterName}`;

    const properties: Record<string, unknown> = {
      "페이지": { title: [{ text: { content: title } }] },
      "우선 순위": { select: { name: priority || "보통" } },
      "카테고리": { select: { name: category || "기타" } },
      "NO": { number: newNo },
      "요청자": { rich_text: [{ text: { content: requesterName } }] },
      "앱": { select: { name: app } },
    };
    if (page) properties["세부 페이지"] = { rich_text: [{ text: { content: page } }] };
    if (sourceUrl) properties["요청 페이지"] = { url: sourceUrl };

    const children: Record<string, unknown>[] = formattedContent.split("\n").filter(Boolean).map((line: string) => ({
      object: "block",
      type: "paragraph",
      paragraph: {
        rich_text: [{ type: "text", text: { content: line } }],
      },
    }));

    const hasImages = imageIds && Array.isArray(imageIds) && imageIds.length > 0;
    const hasFiles = fileIds && Array.isArray(fileIds) && fileIds.length > 0;

    if (hasImages || hasFiles) {
      children.push({ object: "block", type: "divider", divider: {} });
    }

    if (hasImages) {
      // 노션 image 블록은 URL이 이미지 확장자로 끝나야 인정한다 → 사진 종류(mimeType)를 조회해 확장자를 붙인다.
      let extById = new Map<string, string>();
      try {
        const recs = await prisma.devRequestImage.findMany({
          where: { id: { in: imageIds as string[] } },
          select: { id: true, mimeType: true },
        });
        extById = new Map(recs.map((r) => [r.id, imageExtForMime(r.mimeType)]));
      } catch { /* 조회 실패 시 기본 png 로 폴백 */ }
      for (const id of imageIds) {
        const ext = extById.get(id) || "png";
        children.push({
          object: "block",
          type: "image",
          image: { type: "external", external: { url: `${baseUrl}/api/images/${id}.${ext}` } },
        });
      }
    }

    if (hasFiles) {
      for (const f of fileIds as { id: string; name: string }[]) {
        // 원래 파일명을 ?name= 으로 함께 실어 보낸다 → 노션 링크 클릭 시 zip 등이 확장자와 함께 내려받아져 바로 열린다.
        const fileUrl = `${baseUrl}/api/images/${f.id}?name=${encodeURIComponent(f.name || "")}`;
        children.push({
          object: "block",
          type: "paragraph",
          paragraph: {
            rich_text: [{
              type: "text",
              text: { content: `📎 ${f.name}`, link: { url: fileUrl } },
            }],
          },
        });
      }
    }

    const res = await fetch(`${NOTION_API}/pages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({ parent: { database_id: DATABASE_ID }, properties, children }),
    });

    const data = await res.json();
    if (data.object === "error") {
      return NextResponse.json({ success: false, error: data.message }, { status: 400 });
    }

    return NextResponse.json({ success: true, data: { id: data.id, no: newNo } });
  } catch (err) {
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}

// PATCH: 요청 필드 수정 (카테고리, 우선순위, 상태)
export async function PATCH(req: Request) {
  const login = await requireLogin(req);
  if (login instanceof NextResponse) return login;
  if (!NOTION_TOKEN) {
    return NextResponse.json({ success: false, error: "NOTION_TOKEN 미설정" }, { status: 500 });
  }

  const { id, category, priority, status } = await req.json();
  if (!id) {
    return NextResponse.json({ success: false, error: "id는 필수입니다" }, { status: 400 });
  }

  const properties: Record<string, unknown> = {};
  if (category !== undefined) properties["카테고리"] = { select: { name: category } };
  if (priority !== undefined) properties["우선 순위"] = { select: { name: priority } };
  if (status !== undefined) properties["진행상태"] = { status: { name: status } };

  if (Object.keys(properties).length === 0) {
    return NextResponse.json({ success: false, error: "수정할 필드가 없습니다" }, { status: 400 });
  }

  try {
    if (!(await isOwnRequest(id, login.app))) return notFound();
    const res = await fetch(`${NOTION_API}/pages/${id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({ properties }),
    });

    const data = await res.json();
    if (data.object === "error") {
      return NextResponse.json({ success: false, error: data.message }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}

// DELETE: 요청 삭제
export async function DELETE(req: Request) {
  const login = await requireLogin(req);
  if (login instanceof NextResponse) return login;
  if (!NOTION_TOKEN) {
    return NextResponse.json({ success: false, error: "NOTION_TOKEN 미설정" }, { status: 500 });
  }

  const { id } = await req.json();
  if (!id) {
    return NextResponse.json({ success: false, error: "id는 필수입니다" }, { status: 400 });
  }

  try {
    if (!(await isOwnRequest(id, login.app))) return notFound();
    const res = await fetch(`${NOTION_API}/pages/${id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      },
      body: JSON.stringify({ archived: true }),
    });

    const data = await res.json();
    if (data.object === "error") {
      return NextResponse.json({ success: false, error: data.message }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, error: String(err) }, { status: 500 });
  }
}
