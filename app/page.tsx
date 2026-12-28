"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import UpdatePopup from "./components/UpdatePopup";
import { isAllowedUploadFile, UPLOAD_ACCEPT_ATTR, UPLOAD_HINT_TEXT } from "@/lib/upload-allow";
import { listenForRequester } from "@/lib/parent-requester";
import { loginFetch } from "@/lib/parent-ticket";

type DevRequest = {
  id: string;
  title: string;
  content: string;
  priority: string;
  status: string;
  category: string;
  app: string;
  page: string;
  no: number;
  createdTime: string;
  requester: string;
};

const PRIORITY_COLORS: Record<string, string> = {
  "\uCD5C\uC6B0\uC120": "bg-bg-purple text-wedly-purple-ink",
  "\uB192\uC74C": "bg-bg-red text-wedly-red-ink",
  "\uBCF4\uD1B5": "bg-bg-yellow text-wedly-t1",
  "\uB0AE\uC74C": "bg-bg-green text-wedly-green-ink",
};

const STATUS_BADGE: Record<string, string> = {
  "시작 전": "bg-bg-gray text-wedly-muted",
  "대기중": "bg-bg-gray text-wedly-muted",
  "진행 중": "bg-bg-blue text-wedly-accent-ink",
  "완료": "bg-bg-green text-wedly-green-ink",
};

const CATEGORY_COLORS: Record<string, string> = {
  "신규 기능": "bg-bg-blue text-wedly-accent-ink",
  "기능 개선": "bg-bg-yellow text-wedly-t1",
  "버그 수정": "bg-bg-red text-wedly-red-ink",
  "UI·UX": "bg-bg-purple text-wedly-purple-ink",
  "데이터": "bg-bg-green text-wedly-green-ink",
  "기타": "bg-bg-gray text-wedly-muted",
};

const CATEGORY_OPTIONS = ["신규 기능", "기능 개선", "버그 수정", "UI·UX", "데이터", "기타"];
const PRIORITY_OPTIONS = ["최우선", "높음", "보통", "낮음"];
const STATUS_OPTIONS = ["시작 전", "대기중", "진행 중", "완료"];

const LOAD_FAILED = "요청 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
const SAVE_FAILED = "저장하지 못했어요. 잠시 후 다시 시도해 주세요.";

type FormStep = "input" | "structuring" | "review";

// URL params를 읽는 내부 컴포넌트
function DevRequestContent() {
  const searchParams = useSearchParams();
  // URL params로 앱/요청자/페이지 주입 (iframe 임베드 시 사용)
  const paramApp = searchParams.get("app") || "";
  const paramRequester = searchParams.get("requester") || "";
  const paramPage = searchParams.get("page") || "";
  const paramSourceUrl = searchParams.get("sourceUrl") || "";

  // ERP 는 틀을 이름 없이 먼저 열고 계정 확인 뒤 이름을 메시지로 넘긴다. 받으면 주소의 이름보다 앞선다.
  const [sentRequester, setSentRequester] = useState<string | null>(null);
  useEffect(() => listenForRequester(window, paramSourceUrl, setSentRequester), [paramSourceUrl]);
  const requester = sentRequester ?? paramRequester;

  const [requests, setRequests] = useState<DevRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [step, setStep] = useState<FormStep>("input");
  const [rawContent, setRawContent] = useState("");
  const [structuredTitle, setStructuredTitle] = useState("");
  const [structuredContent, setStructuredContent] = useState("");
  const [priority, setPriority] = useState("보통");
  const [category, setCategory] = useState("기타");
  const [submitting, setSubmitting] = useState(false);
  const [submitResult, setSubmitResult] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<{ file: File; preview: string }[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 첨부 허용 규칙은 서버(upload/route)와 동일한 공용 헬퍼 한 곳에서 판정한다(NO.63 통일).
  const isAllowedFile = (f: File) => isAllowedUploadFile(f.name, f.type);

  const addFiles = useCallback((files: FileList | File[]) => {
    const newFiles = Array.from(files)
      .filter((f) => isAllowedFile(f))
      .slice(0, 5);
    setAttachedFiles((prev) => {
      const combined = [...prev, ...newFiles.map((file) => ({ file, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : "" }))];
      return combined.slice(0, 5);
    });
  }, []);

  const removeFile = useCallback((index: number) => {
    setAttachedFiles((prev) => {
      URL.revokeObjectURL(prev[index].preview);
      return prev.filter((_, i) => i !== index);
    });
  }, []);

  const uploadFiles = async (): Promise<{ files: { id: string; name: string; mimeType: string }[]; skipped: { name: string; reason: string }[] }> => {
    if (attachedFiles.length === 0) return { files: [], skipped: [] };
    const formData = new FormData();
    for (const { file } of attachedFiles) formData.append("images", file);
    const res = await loginFetch("/api/dev-request/upload", { method: "POST", body: formData });
    const json = await res.json();
    // 서버가 정직하게 판정 — 하나도 못 올렸으면 success:false + 사유. 일부만 제외되면 skipped 동반.
    if (!json.success) throw new Error(json.error || "파일 업로드에 실패했어요.");
    return { files: json.data || [], skipped: json.skipped || [] };
  };

  const fetchRequests = useCallback(async () => {
    let failed = "";
    try {
      const res = await loginFetch(paramPage ? `/api/dev-request?${new URLSearchParams({ page: paramPage })}` : "/api/dev-request");
      const json = await res.json();
      if (json.success) setRequests(json.data || []);
      else failed = json.error || LOAD_FAILED;
    } catch { failed = LOAD_FAILED; }
    setLoadError(failed || null);
    setLoading(false);
  }, [paramPage]);

  useEffect(() => { fetchRequests(); }, [fetchRequests]);

  // STEP 1→2: AI 구조화
  const handleStructure = async () => {
    if (!rawContent.trim()) return;
    setStep("structuring");
    setSubmitResult(null);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 60000);
      const res = await loginFetch("/api/dev-request/structure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: rawContent.trim() }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const json = await res.json();
      if (json.success) {
        setStructuredTitle(json.data.title);
        setStructuredContent(json.data.content);
        setPriority(json.data.priority || "보통");
        setCategory(json.data.category || "기타");
        setStep("review");
      } else {
        setStep("input");
        setSubmitResult(json.error || "AI \uC815\uB9AC\uC5D0 \uC2E4\uD328\uD588\uC5B4\uC694. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.");
      }
    } catch (e) {
      setStep("input");
      setSubmitResult((e as Error).name === "AbortError"
        ? "AI \uC815\uB9AC \uC751\uB2F5\uC774 \uB108\uBB34 \uB2A6\uC5B4 \uB04A\uACBC\uC5B4\uC694. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694."
        : "AI \uC815\uB9AC \uC694\uCCAD \uC911 \uB124\uD2B8\uC6CC\uD06C \uC624\uB958\uAC00 \uB0AC\uC5B4\uC694. \uC7A0\uC2DC \uD6C4 \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.");
    }
  };

  // STEP 1→3: AI 없이 바로 확인 화면으로 (제목은 입력 첫 줄에서 자동 제안)
  const handleDirectRegister = () => {
    if (!rawContent.trim()) return;
    const firstLine =
      rawContent.split("\n").map((l) => l.trim()).find((l) => l.length > 0) || "";
    setStructuredTitle(firstLine.slice(0, 60));
    setStructuredContent(rawContent.trim());
    setPriority("보통");
    setCategory("기타");
    setSubmitResult(null);
    setStep("review");
  };

  // STEP 3: 확인 후 등록
  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitResult(null);
    try {
      let uploadedFiles: { id: string; name: string; mimeType: string }[] = [];
      let skippedNote = "";
      if (attachedFiles.length > 0) {
        try {
          const up = await uploadFiles();
          uploadedFiles = up.files;
          if (up.skipped.length > 0) {
            skippedNote = ` (단, ${up.skipped.length}개 파일은 제외됨: ${up.skipped.map((s) => `${s.name} — ${s.reason}`).join(", ")})`;
          }
        } catch (e) {
          setSubmitResult((e as Error).message || "파일 업로드에 실패했습니다. 첨부를 제거 후 다시 시도해주세요.");
          setSubmitting(false);
          return;
        }
      }
      const res = await loginFetch("/api/dev-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: structuredTitle,
          content: structuredContent,
          priority,
          category,
          page: paramPage || "",
          imageIds: uploadedFiles.filter((f) => f.mimeType.startsWith("image/")).map((f) => f.id),
          fileIds: uploadedFiles.filter((f) => !f.mimeType.startsWith("image/")).map((f) => ({ id: f.id, name: f.name })),
          sourceUrl: paramSourceUrl || "",
        }),
      });
      const json = await res.json();
      if (json.success) {
        setSubmitResult("\uB4F1\uB85D \uC644\uB8CC" + skippedNote);
        setRawContent(""); setStructuredTitle(""); setStructuredContent(""); setPriority("보통"); setCategory("기타");
        attachedFiles.forEach((f) => URL.revokeObjectURL(f.preview));
        setAttachedFiles([]);
        setStep("input");
        setShowForm(false);
        fetchRequests();
        setTimeout(() => setSubmitResult(null), 3000);
      } else {
        setSubmitResult(json.error || "\uB178\uC158 \uB4F1\uB85D\uC5D0 \uC2E4\uD328\uD588\uC2B5\uB2C8\uB2E4. \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.");
      }
    } catch {
      setSubmitResult("\uB124\uD2B8\uC6CC\uD06C \uC624\uB958\uAC00 \uBC1C\uC0DD\uD588\uC2B5\uB2C8\uB2E4. \uB2E4\uC2DC \uC2DC\uB3C4\uD574\uC8FC\uC138\uC694.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await loginFetch("/api/dev-request", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = await res.json();
      if (json.success) setRequests((prev) => prev.filter((r) => r.id !== id));
      else setSubmitResult(json.error || SAVE_FAILED);
    } catch { setSubmitResult(SAVE_FAILED); }
  };

  const resetForm = () => {
    setShowForm(false);
    setStep("input");
    setRawContent(""); setStructuredTitle(""); setStructuredContent(""); setPriority("보통"); setCategory("기타");
    attachedFiles.forEach((f) => URL.revokeObjectURL(f.preview));
    setAttachedFiles([]);
  };

  const handleUpdate = async (id: string, field: string, value: string) => {
    try {
      const res = await loginFetch("/api/dev-request", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, [field]: value }),
      });
      const json = await res.json();
      if (json.success) {
        setRequests((prev) => prev.map((r) => r.id === id ? { ...r, [field]: value } : r));
      } else {
        setSubmitResult(json.error || SAVE_FAILED);
      }
    } catch { setSubmitResult(SAVE_FAILED); }
  };

  const appLabel = paramApp || "general";

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <UpdatePopup page={paramPage} />
      <div className="space-y-4">
        <div className="bg-white rounded-2xl border border-wedly-bd p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-[14px] font-bold text-wedly-navy flex items-center gap-2">
                <svg className="w-4 h-4 text-wedly-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" strokeLinecap="round" strokeLinejoin="round" /></svg>
                기능 추가 및 개선 요청
              </h3>
              <p className="text-[12px] text-wedly-muted mt-0.5">기능 추가나 개선사항을 요청합니다</p>
            </div>
            <button onClick={() => setShowForm(!showForm)} className="flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-white bg-wedly-accent rounded-lg hover:bg-wedly-accent/90 transition-colors">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
              새 요청
            </button>
          </div>

          {submitResult && (
            <div className={`px-3 py-2 rounded-lg text-[12px] font-medium mb-3 flex items-center justify-between ${submitResult.includes("\uC644\uB8CC") ? "bg-bg-green text-wedly-green-ink" : "bg-bg-red text-wedly-red-ink"}`}>
              <span>{submitResult}</span>
              {!submitResult.includes("\uC644\uB8CC") && (
                <button onClick={() => setSubmitResult(null)} className="ml-2 text-[11px] underline opacity-70 hover:opacity-100">닫기</button>
              )}
            </div>
          )}

          {showForm && (
            <div className="border border-wedly-bd rounded-xl p-4 space-y-3 mb-4 bg-bg-gray/30">
              {/* STEP 1: 입력 */}
              {step === "input" && (
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
                  className="space-y-3"
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-5 h-5 rounded-full bg-wedly-accent text-white text-[11px] font-bold flex items-center justify-center">1</span>
                    <span className="text-[12px] font-medium text-wedly-navy">요청 내용 입력</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-bg-green text-wedly-green-ink">{appLabel}</span>
                    {paramPage && <span className="text-[11px] text-wedly-muted">{paramPage}</span>}
                    {requester && <span className="text-[11px] text-wedly-muted ml-auto">요청자: {requester}</span>}
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-wedly-t2 mb-1 block">요청 내용</label>
                    <textarea
                      value={rawContent}
                      onChange={(e) => setRawContent(e.target.value)}
                      onPaste={(e) => {
                        const items = e.clipboardData?.items;
                        if (!items) return;
                        const imageFiles: File[] = [];
                        for (let i = 0; i < items.length; i++) {
                          if (items[i].type.startsWith("image/")) {
                            const f = items[i].getAsFile();
                            if (f) imageFiles.push(f);
                          }
                        }
                        if (imageFiles.length > 0) {
                          e.preventDefault();
                          addFiles(imageFiles);
                        }
                      }}
                      placeholder="추가하고 싶은 기능이나 개선사항을 편하게 작성해주세요. 이미지를 드래그하거나 클립보드에서 붙여넣기(Ctrl+V)할 수 있습니다."
                      rows={5}
                      className={`w-full px-3 py-2 text-[13px] border rounded-lg resize-none focus:outline-none focus:border-wedly-accent transition-colors ${dragging ? "border-wedly-accent bg-bg-blue/10" : "border-wedly-bd"}`}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <input ref={fileInputRef} type="file" accept={UPLOAD_ACCEPT_ATTR} multiple className="hidden" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
                    <button type="button" onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-wedly-t2 border border-wedly-bd rounded-lg hover:bg-bg-gray transition-colors">
                      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" /></svg>
                      파일 첨부
                    </button>
                    <span className="text-[11px] text-wedly-muted">{UPLOAD_HINT_TEXT}</span>
                  </div>

                  {attachedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {attachedFiles.map((af, i) => (
                        <div key={i} className="relative group rounded-lg overflow-hidden border border-wedly-bd/50">
                          {af.preview ? (
                            <div className="w-20 h-20">
                              <img src={af.preview} alt="" className="w-full h-full object-cover" />
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-bg-gray">
                              <svg className="w-4 h-4 text-wedly-muted flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                              <span className="text-[11px] text-wedly-t2 max-w-[120px] truncate">{af.file.name}</span>
                            </div>
                          )}
                          <button onClick={() => removeFile(i)} className="absolute top-0.5 right-0.5 w-5 h-5 bg-black/60 text-white rounded-full flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition-opacity">&#10005;</button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button onClick={handleStructure} disabled={!rawContent.trim()} className="px-4 py-2 text-[13px] font-medium text-white bg-wedly-accent rounded-lg hover:bg-wedly-accent/90 disabled:opacity-50 transition-all">
                      AI 구조화 후 등록
                    </button>
                    <button onClick={handleDirectRegister} disabled={!rawContent.trim()} className="px-4 py-2 text-[13px] font-medium text-wedly-accent border border-wedly-accent rounded-lg hover:bg-bg-blue disabled:opacity-50 transition-all">
                      바로 등록
                    </button>
                    <button onClick={resetForm} className="px-4 py-2 text-[13px] text-wedly-muted border border-wedly-bd rounded-lg">취소</button>
                  </div>
                </div>
              )}

              {/* STEP 2: AI 구조화 중 */}
              {step === "structuring" && (
                <div className="py-8 flex flex-col items-center gap-3">
                  <div className="w-8 h-8 border-2 border-wedly-accent border-t-transparent rounded-full animate-spin" />
                  <p className="text-[13px] text-wedly-muted">AI가 요청서를 구조화하고 있습니다...</p>
                </div>
              )}

              {/* STEP 3: 확인 + 등록 */}
              {step === "review" && (
                <>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="w-5 h-5 rounded-full bg-wedly-accent text-white text-[11px] font-bold flex items-center justify-center">2</span>
                    <span className="text-[12px] font-medium text-wedly-navy">요청서 확인</span>
                  </div>
                  <p className="text-[11px] text-wedly-muted mb-2">{appLabel}{paramPage ? ` \u00b7 ${paramPage}` : ""}</p>

                  <div className="mb-1">
                    <label className="text-[12px] font-medium text-wedly-t2 mb-1 block">제목</label>
                    <input
                      type="text"
                      value={structuredTitle}
                      onChange={(e) => setStructuredTitle(e.target.value)}
                      placeholder="요청 제목을 입력하세요"
                      className="w-full px-3 py-2 text-[13px] border border-wedly-bd rounded-lg focus:outline-none focus:border-wedly-accent transition-colors"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="hidden md:block bg-bg-blue/60 rounded-lg border border-wedly-bd p-4 min-h-[320px]">
                      <div className="flex items-center gap-1.5 mb-2">
                        <svg className="w-3.5 h-3.5 text-wedly-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                        <span className="text-[11px] font-semibold text-wedly-accent">미리보기</span>
                      </div>
                      <div className="text-[13px] text-wedly-t1 whitespace-pre-wrap leading-relaxed">{structuredContent}</div>
                    </div>
                    <div className="bg-bg-yellow/60 rounded-lg border border-wedly-bd p-4 min-h-[320px] flex flex-col">
                      <div className="flex items-center gap-1.5 mb-2">
                        <svg className="w-3.5 h-3.5 text-wedly-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                        <span className="text-[11px] font-semibold text-wedly-gold">직접 편집</span>
                      </div>
                      <textarea value={structuredContent} onChange={(e) => setStructuredContent(e.target.value)} className="w-full flex-1 px-3 py-2 text-[13px] border border-wedly-bd bg-white rounded-lg resize-none focus:outline-none focus:border-wedly-gold font-mono min-h-[270px]" />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[12px] font-medium text-wedly-t2 mb-1.5 block">카테고리</label>
                      <div className="flex flex-wrap gap-2">
                        {CATEGORY_OPTIONS.map((c) => (
                          <button
                            key={c}
                            onClick={() => setCategory(c)}
                            className={`px-3 py-1.5 text-[12px] font-medium rounded-lg border transition-colors ${category === c ? CATEGORY_COLORS[c] + " border-current" : "text-wedly-t2 border-wedly-bd hover:bg-bg-gray"}`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="text-[12px] font-medium text-wedly-t2 mb-1.5 block">우선 순위</label>
                      <div className="flex gap-2">
                        {PRIORITY_OPTIONS.map((p) => (
                          <button
                            key={p}
                            onClick={() => setPriority(p)}
                            className={`px-3 py-1.5 text-[12px] font-medium rounded-lg border transition-colors ${priority === p ? PRIORITY_COLORS[p] + " border-current" : "text-wedly-t2 border-wedly-bd hover:bg-bg-gray"}`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  {attachedFiles.length > 0 && (
                    <div>
                      <label className="text-[12px] font-medium text-wedly-t2 mb-1 block">첨부 이미지 ({attachedFiles.length}개)</label>
                      <div className="flex flex-wrap gap-2">
                        {attachedFiles.map((af, i) => (
                          <div key={i} className="w-20 h-20 rounded-lg overflow-hidden border border-wedly-bd/50">
                            <img src={af.preview} alt="" className="w-full h-full object-cover" />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button onClick={handleSubmit} disabled={submitting || !structuredTitle.trim()} className="px-4 py-2 text-[13px] font-medium text-white bg-wedly-accent rounded-lg hover:bg-wedly-accent/90 disabled:opacity-50 transition-all">
                      {submitting ? "등록 중..." : "노션에 등록"}
                    </button>
                    <button onClick={() => setStep("input")} className="px-4 py-2 text-[13px] text-wedly-muted border border-wedly-bd rounded-lg">다시 작성</button>
                    <button onClick={resetForm} className="px-4 py-2 text-[13px] text-wedly-muted border border-wedly-bd rounded-lg">취소</button>
                  </div>
                </>
              )}
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center">
              <div className="w-6 h-6 border-2 border-wedly-accent border-t-transparent rounded-full animate-spin" />
            </div>
          ) : loadError ? (
            <div className="px-3 py-2 rounded-lg text-[12px] font-medium flex items-center justify-between bg-bg-red text-wedly-red-ink">
              <span>{loadError}</span>
              <button onClick={() => { setLoading(true); fetchRequests(); }} className="ml-2 shrink-0 text-[11px] underline opacity-70 hover:opacity-100">다시 시도</button>
            </div>
          ) : requests.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-wedly-muted">등록된 요청이 없습니다</p>
          ) : (
            <>
            <div className="hidden md:block overflow-x-auto rounded-lg border border-wedly-bd">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-bg-gray border-b border-wedly-bd text-[11px] font-semibold text-wedly-t2">
                    <th className="px-3 py-2.5 w-[50px] text-center">NO</th>
                    <th className="px-3 py-2.5">제목</th>
                    <th className="px-3 py-2.5 w-[80px] text-center">앱</th>
                    <th className="px-3 py-2.5 w-[72px] text-center">요청자</th>
                    <th className="px-3 py-2.5 w-[80px] text-center">카테고리</th>
                    <th className="px-3 py-2.5 w-[72px] text-center">우선순위</th>
                    <th className="px-3 py-2.5 w-[72px] text-center">상태</th>
                    <th className="px-3 py-2.5 w-[80px] text-center">요청일</th>
                    <th className="px-3 py-2.5 w-[44px]"></th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => {
                    const isOpen = expandedId === r.id;
                    return (
                      <React.Fragment key={r.id}>
                        <tr
                          onClick={() => setExpandedId(isOpen ? null : r.id)}
                          className={`border-b border-wedly-bd/50 cursor-pointer transition-colors ${isOpen ? "bg-bg-blue/50" : "hover:bg-bg-gray/40"}`}
                        >
                          <td className="px-3 py-2.5 text-[11px] text-wedly-muted font-mono text-center">{r.no}</td>
                          <td className="px-3 py-2.5 text-[13px] font-semibold text-wedly-navy">
                            <div className="flex items-center gap-1.5">
                              <svg className={`w-3 h-3 text-wedly-muted shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} viewBox="0 0 16 16" fill="none"><path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                              {r.title}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-center">
                            {r.app && <span className="font-medium px-1.5 py-0.5 rounded bg-bg-blue text-wedly-accent-ink">{r.app.replace("wedly-", "")}</span>}
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-wedly-t2 text-center">{r.requester}</td>
                          <td className="px-3 py-2.5 text-center">
                            <InlineSelect value={r.category} options={CATEGORY_OPTIONS} colors={CATEGORY_COLORS} onChange={(v) => handleUpdate(r.id, "category", v)} />
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <InlineSelect value={r.priority} options={PRIORITY_OPTIONS} colors={PRIORITY_COLORS} onChange={(v) => handleUpdate(r.id, "priority", v)} />
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <InlineSelect value={r.status} options={STATUS_OPTIONS} colors={STATUS_BADGE} onChange={(v) => handleUpdate(r.id, "status", v)} />
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-wedly-muted text-center">{new Date(r.createdTime).toLocaleDateString("ko-KR")}</td>
                          <td className="px-3 py-2.5 text-center">
                            {confirmDeleteId === r.id ? (
                              <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                <button onClick={() => { handleDelete(r.id); setConfirmDeleteId(null); setExpandedId(null); }} className="text-[10px] font-medium text-white bg-wedly-red px-1.5 py-0.5 rounded hover:bg-wedly-red/90">삭제</button>
                                <button onClick={() => setConfirmDeleteId(null)} className="text-[10px] text-wedly-muted px-1.5 py-0.5 border border-wedly-bd rounded hover:bg-bg-gray">취소</button>
                              </div>
                            ) : (
                              <button onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(r.id); }} className="text-wedly-muted hover:text-wedly-red transition-colors">
                                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
                              </button>
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={9} className="p-0">
                              <div className="bg-bg-blue/40 border-b border-wedly-bd px-5 py-4">
                                <div className="flex items-center justify-between mb-3">
                                  <div className="flex items-center gap-2">
                                    {r.category && <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${CATEGORY_COLORS[r.category] || "bg-bg-gray text-wedly-muted"}`}>{r.category}</span>}
                                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${PRIORITY_COLORS[r.priority] || "bg-bg-gray text-wedly-muted"}`}>{r.priority}</span>
                                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${STATUS_BADGE[r.status] || "bg-bg-gray text-wedly-muted"}`}>{r.status}</span>
                                    <span className="text-[11px] text-wedly-muted">{r.requester} · {new Date(r.createdTime).toLocaleDateString("ko-KR")}</span>
                                  </div>
                                  <button
                                    onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(`${r.title}\n\n${r.content}`); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                                    className="flex items-center gap-1 text-[11px] text-wedly-muted hover:text-wedly-accent transition-colors"
                                  >
                                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
                                    {copied ? "\uBCF5\uC0AC\uB428" : "\uBCF5\uC0AC"}
                                  </button>
                                </div>
                                <div className="bg-white rounded-lg border border-wedly-bd p-5 space-y-0.5">
                                  <h3 className="text-[15px] font-bold text-wedly-navy mb-2">{r.title}</h3>
                                  {r.content && <RequestBody content={r.content} />}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* 모바일 카드 (md 미만) */}
            <div className="md:hidden space-y-2">
              {requests.map((r) => {
                const isOpen = expandedId === r.id;
                return (
                  <div key={r.id} className="rounded-xl border border-wedly-bd bg-white overflow-visible">
                    <div
                      onClick={() => setExpandedId(isOpen ? null : r.id)}
                      className={`p-3 cursor-pointer ${isOpen ? "bg-bg-blue/40" : ""}`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] text-wedly-muted font-mono">#{r.no}</span>
                        <div onClick={(e) => e.stopPropagation()}>
                          <InlineSelect value={r.status} options={STATUS_OPTIONS} colors={STATUS_BADGE} onChange={(v) => handleUpdate(r.id, "status", v)} />
                        </div>
                      </div>
                      <div className="flex items-start gap-1.5">
                        <svg className={`w-3 h-3 mt-1 text-wedly-muted shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`} viewBox="0 0 16 16" fill="none"><path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                        <h3 className="text-[14px] font-semibold text-wedly-navy leading-snug line-clamp-2">{r.title}</h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2" onClick={(e) => e.stopPropagation()}>
                        {r.app && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-bg-blue text-wedly-accent-ink">{r.app.replace("wedly-", "")}</span>}
                        <InlineSelect value={r.category} options={CATEGORY_OPTIONS} colors={CATEGORY_COLORS} onChange={(v) => handleUpdate(r.id, "category", v)} />
                        <InlineSelect value={r.priority} options={PRIORITY_OPTIONS} colors={PRIORITY_COLORS} onChange={(v) => handleUpdate(r.id, "priority", v)} />
                      </div>
                      <div className="flex items-center justify-between mt-2">
                        <span className="text-[11px] text-wedly-muted">{r.requester} · {new Date(r.createdTime).toLocaleDateString("ko-KR")}</span>
                        <span className="text-[11px] font-medium text-wedly-accent">{isOpen ? "접기" : "더보기 ›"}</span>
                      </div>
                    </div>
                    {isOpen && (
                      <div className="border-t border-wedly-bd px-3 py-3 bg-bg-blue/20">
                        <div className="flex items-center justify-end gap-2 mb-2">
                          <button
                            onClick={(e) => { e.stopPropagation(); navigator.clipboard.writeText(`${r.title}\n\n${r.content}`); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                            className="flex items-center gap-1 text-[11px] text-wedly-muted hover:text-wedly-accent transition-colors"
                          >
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></svg>
                            {copied ? "복사됨" : "복사"}
                          </button>
                          {confirmDeleteId === r.id ? (
                            <div className="flex items-center gap-1">
                              <button onClick={() => { handleDelete(r.id); setConfirmDeleteId(null); setExpandedId(null); }} className="text-[10px] font-medium text-white bg-wedly-red px-2 py-1 rounded hover:bg-wedly-red/90">삭제</button>
                              <button onClick={() => setConfirmDeleteId(null)} className="text-[10px] text-wedly-muted px-2 py-1 border border-wedly-bd rounded hover:bg-bg-gray">취소</button>
                            </div>
                          ) : (
                            <button onClick={() => setConfirmDeleteId(r.id)} className="flex items-center gap-1 text-[11px] text-wedly-muted hover:text-wedly-red transition-colors">
                              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14" strokeLinecap="round" strokeLinejoin="round" /></svg>
                              삭제
                            </button>
                          )}
                        </div>
                        <div className="bg-white rounded-lg border border-wedly-bd p-4 space-y-0.5">
                          {r.content ? <RequestBody content={r.content} /> : <p className="text-[12px] text-wedly-muted">내용 없음</p>}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function InlineSelect({ value, options, colors, onChange }: {
  value: string; options: string[]; colors: Record<string, string>; onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        className={`text-[10px] font-medium px-1.5 py-0.5 rounded cursor-pointer hover:ring-1 hover:ring-wedly-bd transition-all ${colors[value] || "bg-bg-gray text-wedly-muted"}`}
      >
        {value || "—"}
      </button>
      {open && (
        <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1 z-50 bg-white border border-wedly-bd rounded-lg shadow-lg py-1 min-w-[130px]">
          {options.map((opt) => (
            <button
              key={opt}
              onClick={(e) => { e.stopPropagation(); onChange(opt); setOpen(false); }}
              className={`w-full text-left px-3 py-2 text-[11px] hover:bg-bg-gray transition-colors flex items-center gap-2 ${value === opt ? "font-semibold" : ""}`}
            >
              <span className={`inline-block w-2 h-2 rounded-full ${(colors[opt] || "bg-bg-gray").split(" ")[0]}`} />
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RequestBody({ content }: { content: string }) {
  if (!content) return null;
  return (
    <>
      {content.split("\n").map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-2" />;
        if (trimmed.startsWith("***") && trimmed.endsWith("***")) return <h3 key={i} className="text-[15px] font-bold text-wedly-navy mb-1">{trimmed.replace(/\*{3}/g, "")}</h3>;
        if (trimmed.startsWith("**") && trimmed.includes("**:")) {
          const parts = trimmed.match(/^\*\*(.+?)\*\*[:\s]*(.*)/);
          if (parts) return <p key={i} className="text-[13px] leading-[1.7]"><span className="font-bold text-wedly-navy">{parts[1]}:</span> <span className="text-wedly-t1">{parts[2]}</span></p>;
        }
        if (/^\d+\./.test(trimmed)) return <p key={i} className="text-[13px] text-wedly-t1 leading-[1.7] pl-1">{trimmed}</p>;
        if (trimmed.startsWith("- ")) return <p key={i} className="text-[13px] text-wedly-t2 leading-[1.7] pl-4">{trimmed}</p>;
        if (trimmed === "---") return <hr key={i} className="my-2 border-wedly-bd" />;
        return <p key={i} className="text-[13px] text-wedly-t1 leading-[1.7]">{trimmed}</p>;
      })}
    </>
  );
}

export default function DevRequestPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-wedly-accent border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <DevRequestContent />
    </Suspense>
  );
}
