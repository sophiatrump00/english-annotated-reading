import { useRef, useState } from "react";
import { ArrowLeft, Download, Settings, Sparkles, Star, Upload, Users } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import { THEMES, getMorandiColor } from "../themes/themes";
import type { ThemeId } from "../types/api";

interface LegendThemePanelProps {
  onClose: () => void;
  onJumpToCfi: (cfi: string) => void;
  onBackToLibrary: () => void;
  onOpenSettings: () => void;
}

export function LegendThemePanel({
  onClose,
  onJumpToCfi,
  onBackToLibrary,
  onOpenSettings,
}: LegendThemePanelProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const theme = useReaderStore((s) => s.theme);
  const fontSize = useReaderStore((s) => s.fontSize);
  const flow = useReaderStore((s) => s.flow);
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const legendCategories = useReaderStore((s) => s.legendCategories);
  const annotations = useReaderStore((s) => s.annotations);
  const entities = useReaderStore((s) => s.entities);
  const updatePreferences = useReaderStore((s) => s.updatePreferences);
  const toggleLegendVisibility = useReaderStore((s) => s.toggleLegendVisibility);
  const setSelected = useReaderStore((s) => s.setSelected);
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const openBook = useReaderStore((s) => s.openBook);

  const [tab, setTab] = useState<"settings" | "review" | "xray">("settings");
  const [statusMsg, setStatusMsg] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const starred = annotations.filter((a) => a.starred);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeBook) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await api.importAnnJson(activeBook.id, json);
      await openBook(activeBook.id);
      setStatusMsg(
        `智能合并完成：新增 ${res.inserted_annotations ?? 0}，保留用户修改/删除 ${res.preserved_annotations ?? 0}`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "导入失败");
    }
    e.target.value = "";
  };

  return (
    <div className="floating-popover">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className={`pill-btn ${tab === "settings" ? "primary" : ""}`}
            style={{ height: 28, padding: "0 10px", fontSize: 12 }}
            onClick={() => setTab("settings")}
          >
            主题与图例
          </button>
          <button
            type="button"
            className={`pill-btn ${tab === "review" ? "primary" : ""}`}
            style={{ height: 28, padding: "0 10px", fontSize: 12 }}
            onClick={() => setTab("review")}
          >
            <Star size={12} /> 回顾 ({starred.length})
          </button>
          <button
            type="button"
            className={`pill-btn ${tab === "xray" ? "primary" : ""}`}
            style={{ height: 28, padding: "0 10px", fontSize: 12 }}
            onClick={() => setTab("xray")}
          >
            <Users size={12} /> 人物 ({entities.length})
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{ border: "none", background: "transparent", color: "var(--ink-muted)", cursor: "pointer", fontSize: 15 }}
        >
          ✕
        </button>
      </div>

      {tab === "settings" && (
        <div>
          <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 6 }}>四套护眼主题</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 12 }}>
            {(Object.keys(THEMES) as ThemeId[]).map((tid) => {
              const t = THEMES[tid];
              return (
                <button
                  key={tid}
                  type="button"
                  onClick={() => updatePreferences({ theme: tid })}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 7,
                    padding: "7px 9px",
                    borderRadius: 8,
                    border: `1px solid ${theme === tid ? "var(--accent)" : "var(--border)"}`,
                    background: "var(--surface)",
                    color: "var(--ink)",
                    fontSize: 12,
                    fontWeight: theme === tid ? 600 : 400,
                    cursor: "pointer",
                  }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: "50%",
                      background: t.bg,
                      border: "1px solid var(--border)",
                      flexShrink: 0,
                    }}
                  />
                  <span>
                    {t.nameZh} {t.nameEn.split(" ")[0]}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <span style={{ color: "var(--ink-muted)" }}>字号</span>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 26, padding: "0 9px" }}
                onClick={() => updatePreferences({ fontSize: Math.max(14, fontSize - 1) })}
              >
                A-
              </button>
              <span>{fontSize}px</span>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 26, padding: "0 9px" }}
                onClick={() => updatePreferences({ fontSize: Math.min(26, fontSize + 1) })}
              >
                A+
              </button>
            </div>
            <button
              type="button"
              className="pill-btn"
              style={{ height: 26, padding: "0 10px", fontSize: 12 }}
              onClick={() => updatePreferences({ flow: flow === "paginated" ? "scrolled" : "paginated" })}
            >
              {flow === "paginated" ? "翻页模式" : "滚动模式"}
            </button>
          </div>

          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 5 }}>美式朗读引擎</div>
            <select
              className="select-ctrl"
              style={{ width: "100%" }}
              value={ttsEngine}
              onChange={(e) =>
                setTtsState({ ttsEngine: e.target.value as "edge" | "gemini" | "openai" | "browser" })
              }
            >
              <option value="edge">Edge-TTS 美式神经音色（默认免费 + 缓存）</option>
              <option value="gemini">Gemini 3.8 TTS（高表现力点读）</option>
              <option value="openai">OpenAI / Kokoro-82M 兼容接口</option>
              <option value="browser">浏览器 Web Speech API（离线兜底）</option>
            </select>
          </div>

          <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 6 }}>标注图例显隐过滤</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 5, marginBottom: 12 }}>
            {legendCategories.map((cat) => (
              <button
                key={cat.category_key}
                type="button"
                onClick={() => toggleLegendVisibility(cat.category_key)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "6px 9px",
                  borderRadius: 7,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--ink)",
                  opacity: cat.visible ? 1 : 0.45,
                  cursor: "pointer",
                  fontSize: 12.5,
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: getMorandiColor(theme, cat.category_key, cat.color),
                    }}
                  />
                  <span>{cat.label}</span>
                </span>
                <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>{cat.visible ? "显示" : "隐藏"}</span>
              </button>
            ))}
          </div>

          {activeBook && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
              <a
                className="pill-btn"
                style={{ height: 29, fontSize: 12 }}
                href={`/api/books/${activeBook.id}/export.ann.json`}
                download={`${activeBook.title}.ann.json`}
              >
                <Download size={12} /> 导出 .ann.json
              </a>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 29, fontSize: 12 }}
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={12} /> 智能合并导入
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 29, fontSize: 12 }}
                onClick={async () => {
                  await api.regenerate(activeBook.id);
                  await openBook(activeBook.id);
                  setStatusMsg("已完成重新预生成与智能合并（保留您的修改与删除）。");
                }}
              >
                <Sparkles size={12} /> 重跑预生成
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 29, fontSize: 12 }}
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
              >
                <Settings size={12} /> 系统设置
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 29, fontSize: 12 }}
                onClick={onBackToLibrary}
              >
                <ArrowLeft size={12} /> 返回书架
              </button>
              <input ref={fileRef} type="file" accept=".json,.ann.json" hidden onChange={handleImportFile} />
            </div>
          )}
          {statusMsg && <p style={{ fontSize: 12, color: "var(--accent)", margin: "8px 0 0" }}>{statusMsg}</p>}
        </div>
      )}

      {tab === "review" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {activeBook && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>共 {starred.length} 条星标笔记</span>
              <a
                className="pill-btn"
                style={{ height: 27, fontSize: 11.5 }}
                href={`/api/export/review.md?book_id=${activeBook.id}`}
                download={`${activeBook.title}-review.md`}
              >
                导出 Markdown
              </a>
            </div>
          )}
          {starred.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>
              点击任意注释卡片右上角的 ☆ 即可加入本篇一分钟回顾清单。
            </p>
          ) : (
            starred.map((ann) => (
              <div
                key={ann.id}
                onClick={() => {
                  setSelected({ kind: "annotation", id: ann.id });
                  if (ann.cfi) onJumpToCfi(ann.cfi);
                  onClose();
                }}
                style={{
                  padding: "9px 11px",
                  borderRadius: 9,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, fontSize: 13 }}>
                  <span>{ann.exact}</span>
                  <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>{ann.paragraph_id}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 3 }}>
                  {ann.short_gloss || ann.note}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "xray" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {entities.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>本篇暂未提取人物/实体速查卡。</p>
          ) : (
            entities.map((ent) => (
              <div
                key={ent.id}
                style={{
                  padding: "9px 11px",
                  borderRadius: 9,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, fontSize: 13 }}>
                  <span>{ent.name}</span>
                  <span style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                    {ent.entity_type} · {ent.first_paragraph_id}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 4, lineHeight: 1.5 }}>
                  {ent.summary}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
