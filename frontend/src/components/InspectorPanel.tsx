import { useEffect, useState } from "react";
import { Repeat, Star, Trash2, Volume2 } from "lucide-react";

import { useReaderStore } from "../store/readerStore";
import type { LegendStyle } from "../types/api";

interface InspectorPanelProps {
  onSpeakWord: (text: string, loop?: boolean) => void;
  onJumpToCfi: (cfi: string) => void;
}

const STYLE_OPTIONS: LegendStyle[] = [
  "underline",
  "dashed-underline",
  "double-underline",
  "dotted-underline",
  "squiggly",
  "highlight",
  "box",
];

export function InspectorPanel({ onSpeakWord, onJumpToCfi }: InspectorPanelProps) {
  const selected = useReaderStore((s) => s.selected);
  const setSelected = useReaderStore((s) => s.setSelected);
  const annotations = useReaderStore((s) => s.annotations);
  const links = useReaderStore((s) => s.links);
  const legendCategories = useReaderStore((s) => s.legendCategories);
  const ttsLooping = useReaderStore((s) => s.ttsLooping);
  const updateAnnotation = useReaderStore((s) => s.updateAnnotation);
  const deleteAnnotation = useReaderStore((s) => s.deleteAnnotation);
  const updateLink = useReaderStore((s) => s.updateLink);
  const deleteLink = useReaderStore((s) => s.deleteLink);

  const ann = selected?.kind === "annotation" ? annotations.find((a) => a.id === selected.id) : null;
  const lnk = selected?.kind === "link" ? links.find((l) => l.id === selected.id) : null;

  const [catKey, setCatKey] = useState("vocab");
  const [style, setStyle] = useState<LegendStyle>("underline");
  const [shortGloss, setShortGloss] = useState("");
  const [note, setNote] = useState("");
  const [sentenceZh, setSentenceZh] = useState("");
  const [revealed, setRevealed] = useState(false);

  const [linkLabel, setLinkLabel] = useState("");
  const [linkStyle, setLinkStyle] = useState<"solid" | "dashed">("solid");
  const [linkNote, setLinkNote] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  useEffect(() => {
    setRevealed(false);
    setSavedNotice("");
    if (ann) {
      setCatKey(ann.category_key);
      const cat = legendCategories.find((c) => c.category_key === ann.category_key);
      setStyle((ann.style || cat?.style || "underline") as LegendStyle);
      setShortGloss(ann.short_gloss || "");
      setNote(ann.note || "");
      setSentenceZh(ann.sentence_zh || "");
    }
    if (lnk) {
      setLinkLabel(lnk.label || "");
      setLinkStyle(lnk.line_style || "solid");
      setLinkNote(lnk.note || "");
    }
  }, [ann, lnk, legendCategories]);

  const isMobileOpen = Boolean(ann || lnk);

  return (
    <aside className={`inspector-pane ${isMobileOpen ? "mobile-open" : ""}`} aria-label="精读讲解与实时编辑">
      <div className="drawer-handle-bar" onClick={() => setSelected(null)} title="点击收起">
        <span className="drawer-handle" />
      </div>

      {!ann && !lnk && (
        <div style={{ padding: "12px 4px" }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>点击任意下划线或连线</div>
          <p style={{ fontSize: 13, color: "var(--ink-muted)", lineHeight: 1.65, margin: 0 }}>
            此处实时显示词汇/长难句拆解与参考译文（默认模糊保护英文阅读心流），支持随时编辑、星标收藏或删除并实时同步至 PostgreSQL。
            <br />
            <br />
            划选正文任意英文词句，还可直接朗读、新建注释或拉出跨段/跨页连线。
          </p>
        </div>
      )}

      {ann && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 12 }}>
            <div style={{ fontFamily: "var(--font-serif)", fontSize: 17, fontWeight: 600, lineHeight: 1.35 }}>
              {ann.exact}
            </div>
            <div style={{ display: "flex", gap: 5, flexShrink: 0 }}>
              <button
                type="button"
                className="pill-btn"
                style={{ height: 28, padding: "0 8px" }}
                onClick={() => onSpeakWord(ann.exact, false)}
                title="美音点读"
              >
                <Volume2 size={14} />
              </button>
              <button
                type="button"
                className="pill-btn"
                style={{
                  height: 28,
                  padding: "0 8px",
                  color: ann.starred ? "#D4912A" : "var(--ink-muted)",
                  borderColor: ann.starred ? "#D4912A" : "var(--border)",
                }}
                onClick={() => updateAnnotation(ann.id, { starred: !ann.starred })}
                title="加入一分钟回顾清单"
              >
                <Star size={14} fill={ann.starred ? "#D4912A" : "none"} />
              </button>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>分类</label>
              <select
                className="select-ctrl"
                style={{ width: "100%" }}
                value={catKey}
                onChange={(e) => setCatKey(e.target.value)}
              >
                {legendCategories.map((c) => (
                  <option key={c.category_key} value={c.category_key}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>线型</label>
              <select
                className="select-ctrl"
                style={{ width: "100%" }}
                value={style}
                onChange={(e) => setStyle(e.target.value as LegendStyle)}
              >
                {STYLE_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ marginBottom: 10 }}>
            <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>简明释义</label>
            <input
              className="input-ctrl"
              style={{ width: "100%" }}
              value={shortGloss}
              onChange={(e) => setShortGloss(e.target.value)}
            />
          </div>

          <div style={{ marginBottom: 10 }}>
            <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>语境解析与笔记</label>
            <textarea
              className="textarea-ctrl"
              style={{ width: "100%", minHeight: 82, lineHeight: 1.55 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <div
            style={{
              padding: "10px 12px",
              borderRadius: 9,
              background: "var(--surface-elevated)",
              border: "1px solid var(--border)",
              marginBottom: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>参考整句译文（点击显现）</span>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  className="pill-btn"
                  style={{ height: 24, padding: "0 7px", fontSize: 11.5 }}
                  onClick={() => onSpeakWord(ann.exact, false)}
                >
                  <Volume2 size={12} />
                </button>
                <button
                  type="button"
                  className={`pill-btn ${ttsLooping ? "primary" : ""}`}
                  style={{ height: 24, padding: "0 7px", fontSize: 11.5 }}
                  onClick={() => onSpeakWord(ann.exact, !ttsLooping)}
                  title="单句/词句循环"
                >
                  <Repeat size={12} />
                </button>
              </div>
            </div>
            <div
              className={`blurred-zh ${revealed ? "revealed" : ""}`}
              onClick={() => setRevealed((r) => !r)}
            >
              {sentenceZh || "暂无整句参考译文，可在下方补充。"}
            </div>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>编辑参考译文</label>
            <input
              className="input-ctrl"
              style={{ width: "100%" }}
              value={sentenceZh}
              onChange={(e) => setSentenceZh(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="pill-btn"
              style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
              onClick={() => deleteAnnotation(ann.id)}
            >
              <Trash2 size={13} /> 删除
            </button>
            <button
              type="button"
              className="pill-btn primary"
              onClick={async () => {
                await updateAnnotation(ann.id, {
                  category_key: catKey,
                  style,
                  short_gloss: shortGloss,
                  note,
                  sentence_zh: sentenceZh,
                });
                setSavedNotice("已保存至 PostgreSQL");
              }}
            >
              保存修改
            </button>
          </div>
          {savedNotice && <p style={{ fontSize: 12, color: "var(--accent)", margin: "8px 0 0" }}>{savedNotice}</p>}
        </div>
      )}

      {lnk && (
        <div>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 16, fontWeight: 600, marginBottom: 10 }}>
            {lnk.label}
          </div>

          <div
            style={{
              padding: "10px 12px",
              borderRadius: 9,
              background: "var(--surface-elevated)",
              border: "1px solid var(--border)",
              fontSize: 12.5,
              lineHeight: 1.55,
              marginBottom: 12,
            }}
          >
            <div>
              起点 ({lnk.from_pid || `Ch ${lnk.from_chapter + 1}`}): <strong>{lnk.from_exact}</strong>
              {lnk.from_cfi && (
                <button
                  type="button"
                  className="pill-btn"
                  style={{ height: 22, padding: "0 8px", fontSize: 11, marginLeft: 8 }}
                  onClick={() => onJumpToCfi(lnk.from_cfi!)}
                >
                  跳至起点
                </button>
              )}
            </div>
            <div style={{ marginTop: 6 }}>
              终点 ({lnk.to_pid || `Ch ${lnk.to_chapter + 1}`}): <strong>{lnk.to_exact}</strong>
              {lnk.to_cfi && (
                <button
                  type="button"
                  className="pill-btn"
                  style={{ height: 22, padding: "0 8px", fontSize: 11, marginLeft: 8 }}
                  onClick={() => onJumpToCfi(lnk.to_cfi!)}
                >
                  跳至终点
                </button>
              )}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: 8, marginBottom: 10 }}>
            <input
              className="input-ctrl"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
            />
            <select
              className="select-ctrl"
              value={linkStyle}
              onChange={(e) => setLinkStyle(e.target.value as "solid" | "dashed")}
            >
              <option value="solid">实线 solid</option>
              <option value="dashed">虚线 dashed</option>
            </select>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>连线讲解</label>
            <textarea
              className="textarea-ctrl"
              style={{ width: "100%", minHeight: 82 }}
              value={linkNote}
              onChange={(e) => setLinkNote(e.target.value)}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <button
              type="button"
              className="pill-btn"
              style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
              onClick={() => deleteLink(lnk.id)}
            >
              <Trash2 size={13} /> 删除连线
            </button>
            <button
              type="button"
              className="pill-btn primary"
              onClick={async () => {
                await updateLink(lnk.id, {
                  label: linkLabel,
                  line_style: linkStyle,
                  note: linkNote,
                });
                setSavedNotice("连线修改已落库");
              }}
            >
              保存修改
            </button>
          </div>
          {savedNotice && <p style={{ fontSize: 12, color: "var(--accent)", margin: "8px 0 0" }}>{savedNotice}</p>}
        </div>
      )}
    </aside>
  );
}
