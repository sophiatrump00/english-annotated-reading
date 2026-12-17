import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Feather,
  GitBranch,
  Link2,
  MessageSquarePlus,
  Plus,
  Repeat,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Volume2,
  X,
} from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import { getMorandiColor } from "../themes/themes";
import type { Annotation, LegendStyle, VocabItem } from "../types/api";
import { getMerriamWebsterUrl, lookupEnglishDefinition } from "../utils/dictionary";
import { copyTextToClipboard, formatGeminiPrompt, GEMINI_WEB_URL } from "../utils/geminiPrompt";
import { isSingleWordOrShortPhrase } from "../utils/textContext";
import {
  AnnotationStyleSwatch,
  FIXED_CATEGORY_STYLE_MAP,
  STYLE_LABELS_ZH,
  isFixedCategory,
  resolveAnnotationStyle,
} from "./AnnotationStyleSwatch";
import { MarkdownView } from "./MarkdownView";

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

const VOCAB_CATS = new Set(["vocab", "idiom", "nuance"]);

function isAppreciationAnn(a: Annotation): boolean {
  return a.category_key === "rhetoric" || Boolean(a.extra_data?.appreciation);
}

export function InspectorPanel({ onSpeakWord, onJumpToCfi }: InspectorPanelProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const selected = useReaderStore((s) => s.selected);
  const setSelected = useReaderStore((s) => s.setSelected);
  const annotations = useReaderStore((s) => s.annotations);
  const links = useReaderStore((s) => s.links);
  const paragraphNotes = useReaderStore((s) => s.paragraphNotes);
  const legendCategories = useReaderStore((s) => s.legendCategories);
  const theme = useReaderStore((s) => s.theme);
  const visibleParagraphIds = useReaderStore((s) => s.visibleParagraphIds);
  const currentChapterIndex = useReaderStore((s) => s.currentChapterIndex);
  const rightDrawerOpen = useReaderStore((s) => s.rightDrawerOpen);
  const rightDrawerWidth = useReaderStore((s) => s.rightDrawerWidth);
  const setRightDrawerOpen = useReaderStore((s) => s.setRightDrawerOpen);
  const setRightDrawerWidth = useReaderStore((s) => s.setRightDrawerWidth);
  const ttsLooping = useReaderStore((s) => s.ttsLooping);
  const geminiPromptTemplate = useReaderStore((s) => s.geminiPromptTemplate);
  const showToast = useReaderStore((s) => s.showToast);

  const updateAnnotation = useReaderStore((s) => s.updateAnnotation);
  const deleteAnnotation = useReaderStore((s) => s.deleteAnnotation);
  const updateLink = useReaderStore((s) => s.updateLink);
  const deleteLink = useReaderStore((s) => s.deleteLink);
  const upsertParagraphNote = useReaderStore((s) => s.upsertParagraphNote);
  const updateParagraphNote = useReaderStore((s) => s.updateParagraphNote);
  const deleteParagraphNote = useReaderStore((s) => s.deleteParagraphNote);
  const openBook = useReaderStore((s) => s.openBook);

  const ann =
    selected?.kind === "annotation"
      ? annotations.find((a) => a.id === selected.id) || null
      : null;
  const lnk =
    selected?.kind === "link" ? links.find((l) => l.id === selected.id) || null : null;
  const pnote =
    selected?.kind === "paragraph_note"
      ? paragraphNotes.find((p) => p.id === selected.id) || null
      : null;

  // Draft fields for unified click-to-edit + auto-save
  const [shortGloss, setShortGloss] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [myExamples, setMyExamples] = useState<string[]>([]);
  const [newExample, setNewExample] = useState("");
  const [catKey, setCatKey] = useState("vocab");
  const [style, setStyle] = useState<LegendStyle>("underline");
  const [craftTagsInput, setCraftTagsInput] = useState("");
  const [plainRewrite, setPlainRewrite] = useState("");
  const [whyItWorks, setWhyItWorks] = useState("");
  const [takeaway, setTakeaway] = useState("");

  const [editingField, setEditingField] = useState<"gloss" | "note" | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");

  // Default-collapsed accordions
  const [openAcc, setOpenAcc] = useState<Record<string, boolean>>({});
  const [occurrences, setOccurrences] = useState<VocabItem[] | null>(null);
  const [loadingOcc, setLoadingOcc] = useState(false);

  // Link draft fields
  const [linkLabel, setLinkLabel] = useState("");
  const [linkStyle, setLinkStyle] = useState<"solid" | "dashed">("solid");
  const [linkNote, setLinkNote] = useState("");

  // Paragraph note draft fields
  const [pnSummary, setPnSummary] = useState("");
  const [pnNote, setPnNote] = useState("");

  // Draggable width resizer
  const [dragging, setDragging] = useState(false);
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setEditingField(null);
    setSaveState("idle");
    setOpenAcc({});
    setOccurrences(null);

    if (ann) {
      setShortGloss(ann.short_gloss || "");
      setNote(ann.note || "");
      setTags(ann.tags || []);
      const exList = Array.isArray(ann.extra_data?.my_examples)
        ? (ann.extra_data.my_examples as string[])
        : [];
      setMyExamples(exList);
      setCatKey(ann.category_key);
      const cat = legendCategories.find((c) => c.category_key === ann.category_key);
      setStyle(resolveAnnotationStyle(ann.category_key, ann.style, cat?.style));
      const app = ann.extra_data?.appreciation;
      setCraftTagsInput((app?.craft_tags || []).join(", "));
      setPlainRewrite(app?.plain_rewrite || "");
      setWhyItWorks(app?.why_it_works || "");
      setTakeaway(app?.takeaway || "");

      // Lazy free dictionary IPA enrichment if missing for single words
      if (!ann.extra_data?.phonetic && isSingleWordOrShortPhrase(ann.exact) && !ann.exact.includes(" ")) {
        lookupEnglishDefinition(ann.exact).then((dict) => {
          if (dict.phonetic || dict.meanings?.length) {
            const firstDef = dict.meanings?.[0]?.definitions?.[0]?.definition || "";
            const pos = dict.meanings?.[0]?.partOfSpeech || "";
            void updateAnnotation(ann.id, {
              extra_data: {
                ...(ann.extra_data || {}),
                phonetic: dict.phonetic || ann.extra_data?.phonetic || "",
                pos: pos || ann.extra_data?.pos || "",
                en_def: firstDef || ann.extra_data?.en_def || "",
              },
            });
          }
        });
      }
    }
    if (lnk) {
      setLinkLabel(lnk.label || "");
      setLinkStyle(lnk.line_style || "solid");
      setLinkNote(lnk.note || "");
    }
    if (pnote) {
      setPnSummary(pnote.summary_zh || "");
      setPnNote(pnote.note || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ann?.id, lnk?.id, pnote?.id]);

  // Drag resize listener
  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: MouseEvent) => {
      setRightDrawerWidth(window.innerWidth - e.clientX);
    };
    const handleUp = () => setDragging(false);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [dragging, setRightDrawerWidth]);

  // Auto-save helper for Annotation
  const saveAnnPatch = async (annId: string, patch: Partial<Annotation>) => {
    setSaveState("saving");
    try {
      await updateAnnotation(annId, patch);
      setSaveState("saved");
    } catch {
      setSaveState("idle");
    }
  };

  const scheduleAnnSave = (annId: string, patch: Partial<Annotation>) => {
    if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
    setSaveState("saving");
    debounceTimerRef.current = window.setTimeout(() => {
      void saveAnnPatch(annId, patch);
    }, 600);
  };

  // Word <-> Long Sentence overlap linkage
  const { enclosingLongAnns, containedChildAnns, siblingAnns } = useMemo(() => {
    if (!ann) {
      return { enclosingLongAnns: [], containedChildAnns: [], siblingAnns: [] };
    }
    const samePara = annotations.filter(
      (other) =>
        other.id !== ann.id &&
        other.chapter_index === ann.chapter_index &&
        other.paragraph_id === ann.paragraph_id
    );
    const annLower = ann.exact.toLowerCase();
    const enclosing = samePara.filter(
      (other) =>
        other.exact.length > ann.exact.length + 4 &&
        other.exact.toLowerCase().includes(annLower)
    );
    const contained = samePara.filter(
      (other) =>
        ann.exact.length > other.exact.length + 4 &&
        annLower.includes(other.exact.toLowerCase())
    );
    const siblings =
      enclosing.length > 0
        ? samePara.filter(
            (other) =>
              other.exact.length <= enclosing[0].exact.length &&
              enclosing[0].exact.toLowerCase().includes(other.exact.toLowerCase())
          )
        : [];
    return {
      enclosingLongAnns: enclosing,
      containedChildAnns: contained,
      siblingAnns: siblings,
    };
  }, [ann, annotations]);

  // Current page / chapter checklist items
  const checklist = useMemo(() => {
    const pidSet = new Set(visibleParagraphIds);
    const matchesView = (chIdx: number, pid: string) =>
      pidSet.size > 0 ? pidSet.has(pid) : chIdx === currentChapterIndex;

    const pageAnns = annotations.filter((a) => matchesView(a.chapter_index, a.paragraph_id));
    const pageAppreciation = pageAnns.filter((a) => isAppreciationAnn(a));
    const pageVocab = pageAnns.filter(
      (a) => VOCAB_CATS.has(a.category_key) && !isAppreciationAnn(a)
    );
    const pageSyntax = pageAnns.filter(
      (a) => !VOCAB_CATS.has(a.category_key) && !isAppreciationAnn(a)
    );
    const pagePnotes = paragraphNotes.filter((p) => matchesView(p.chapter_index, p.paragraph_id));
    const pageLinks = links.filter(
      (l) => matchesView(l.from_chapter, l.from_pid) || matchesView(l.to_chapter, l.to_pid)
    );
    return { pageVocab, pageAppreciation, pageSyntax, pagePnotes, pageLinks };
  }, [annotations, links, paragraphNotes, visibleParagraphIds, currentChapterIndex]);

  const toggleAccordion = (key: string) => {
    const next = !openAcc[key];
    setOpenAcc((prev) => ({ ...prev, [key]: next }));
    if (key === "occurrences" && next && ann && occurrences === null && !loadingOcc) {
      setLoadingOcc(true);
      api
        .getTermOccurrences(ann.exact)
        .then(setOccurrences)
        .catch(() => setOccurrences([]))
        .finally(() => setLoadingOcc(false));
    }
  };

  const handleCopyGemini = async () => {
    if (!ann) return;
    const prompt = formatGeminiPrompt({
      template: geminiPromptTemplate,
      selection: ann.exact,
      context: ann.context_sentence || `${ann.prefix}${ann.exact}${ann.suffix}`,
      bookTitle: activeBook?.title,
    });
    const ok = await copyTextToClipboard(prompt);
    showToast(ok ? "已复制 Gemini 精读 Prompt，粘贴到 Gemini 后可将 Markdown 解析直接贴入笔记" : "复制失败");
  };

  if (!rightDrawerOpen) return null;

  const isMobileOpen = Boolean(ann || lnk || pnote || rightDrawerOpen);

  return (
    <>
      <div
        className={`inspector-resizer ${dragging ? "dragging" : ""}`}
        onMouseDown={() => setDragging(true)}
        title="拖动调整右侧工作台宽度"
      />
      <aside
        className={`inspector-pane ${isMobileOpen ? "mobile-open" : ""}`}
        style={{ width: rightDrawerWidth }}
        aria-label="精读工作台"
      >
        <div
          className="drawer-handle-bar"
          onClick={() => {
            setSelected(null);
            setRightDrawerOpen(false);
          }}
          title="收起工作台"
        >
          <span className="drawer-handle" />
        </div>

        {/* Unselected state: Current Page Intensive Reading Checklist */}
        {!ann && !lnk && !pnote && (
          <>
            <div className="inspector-section-header">
              <strong>当前页精读清单</strong>
              <button
                type="button"
                className="pill-btn sm"
                onClick={async () => {
                  const targetPid =
                    visibleParagraphIds[0] || `c${String(currentChapterIndex + 1).padStart(2, "0")}-p001`;
                  const saved = await upsertParagraphNote({
                    chapter_index: currentChapterIndex,
                    paragraph_id: targetPid,
                    summary_zh: "",
                    note: "",
                  });
                  setSelected({
                    kind: "paragraph_note",
                    id: saved.id,
                    paragraphId: saved.paragraph_id,
                    chapterIndex: saved.chapter_index,
                  });
                }}
              >
                <MessageSquarePlus size={12} /> 段批注
              </button>
            </div>

            {checklist.pageVocab.length === 0 &&
            checklist.pageAppreciation.length === 0 &&
            checklist.pageSyntax.length === 0 &&
            checklist.pagePnotes.length === 0 &&
            checklist.pageLinks.length === 0 ? (
              <div className="panel-card">
                <p className="muted-text">
                  当前页暂无标注。划选正文任意英文词句，即可查词、添加词汇/长难句/佳句赏析、写段落批注或一键复制给 Gemini 精读。
                </p>
              </div>
            ) : (
              <>
                {checklist.pageAppreciation.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      佳句赏析 ({checklist.pageAppreciation.length})
                    </div>
                    {checklist.pageAppreciation.map((item) => {
                      const cTags = item.extra_data?.appreciation?.craft_tags || [];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="checklist-item appreciation-item"
                          onClick={() => {
                            setSelected({ kind: "annotation", id: item.id });
                            if (item.cfi) onJumpToCfi(item.cfi);
                          }}
                        >
                          <div className="checklist-item-top">
                            <span className="checklist-item-term">
                              {item.exact.slice(0, 44)}
                              {item.exact.length > 44 ? "…" : ""}
                            </span>
                            <span className="checklist-item-pid">{item.paragraph_id}</span>
                          </div>
                          {cTags.length > 0 && (
                            <div className="craft-tags-row">
                              {cTags.slice(0, 3).map((t) => (
                                <span key={t} className="craft-tag-chip">
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="checklist-item-sub">
                            {item.short_gloss || item.note}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {checklist.pageVocab.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      词汇与搭配 ({checklist.pageVocab.length})
                    </div>
                    {checklist.pageVocab.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setSelected({ kind: "annotation", id: item.id });
                          if (item.cfi) onJumpToCfi(item.cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">{item.exact}</span>
                          <span className="checklist-item-pid">{item.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">
                          {item.short_gloss || item.note || "点击编辑释义"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pageSyntax.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      长难句与伏笔 ({checklist.pageSyntax.length})
                    </div>
                    {checklist.pageSyntax.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setSelected({ kind: "annotation", id: item.id });
                          if (item.cfi) onJumpToCfi(item.cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">
                            {item.exact.slice(0, 44)}
                            {item.exact.length > 44 ? "…" : ""}
                          </span>
                          <span className="checklist-item-pid">{item.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">
                          {item.short_gloss || item.note}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pagePnotes.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      段落批注 ({checklist.pagePnotes.length})
                    </div>
                    {checklist.pagePnotes.map((pn) => (
                      <button
                        key={pn.id}
                        type="button"
                        className="checklist-item"
                        onClick={() =>
                          setSelected({
                            kind: "paragraph_note",
                            id: pn.id,
                            paragraphId: pn.paragraph_id,
                            chapterIndex: pn.chapter_index,
                          })
                        }
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">段落 {pn.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">
                          {pn.summary_zh || pn.note || "点击编辑段落批注"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pageLinks.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      语义连线 ({checklist.pageLinks.length})
                    </div>
                    {checklist.pageLinks.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setSelected({ kind: "link", id: l.id });
                          if (l.from_cfi) onJumpToCfi(l.from_cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">{l.label}</span>
                        </div>
                        <div className="checklist-item-sub">{l.note}</div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* Selected Annotation: Editorial Document Card */}
        {ann && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={12} /> 本页清单
              </button>
              <span className={`save-status-pill ${saveState === "saved" ? "saved" : ""}`}>
                {saveState === "saving"
                  ? "保存中…"
                  : saveState === "saved"
                  ? "已自动保存"
                  : ann.paragraph_id}
              </span>
            </div>

            <div className="editorial-header">
              <div>
                <div className="editorial-term">{ann.exact}</div>
                {(ann.extra_data?.phonetic || ann.extra_data?.pos) && (
                  <div className="editorial-phonetic">
                    {[ann.extra_data.pos, ann.extra_data.phonetic].filter(Boolean).join(" · ")}
                  </div>
                )}
                {(() => {
                  const activeCat = legendCategories.find((c) => c.category_key === catKey);
                  const activeStyle = resolveAnnotationStyle(catKey, style, activeCat?.style);
                  const activeColor = getMorandiColor(theme, catKey, activeCat?.color);
                  return (
                    <div className="editorial-category-meta">
                      <AnnotationStyleSwatch style={activeStyle} color={activeColor} />
                      <span>
                        {activeCat?.label || catKey} · {STYLE_LABELS_ZH[activeStyle]}
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div className="editorial-toolbar">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onSpeakWord(ann.exact, false)}
                  title="美音点读"
                  aria-label="美音点读"
                >
                  <Volume2 size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${ttsLooping ? "active" : ""}`}
                  onClick={() => onSpeakWord(ann.exact, !ttsLooping)}
                  title="单句/词句循环"
                  aria-label="单句循环"
                >
                  <Repeat size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${ann.starred ? "starred" : ""}`}
                  onClick={() => void saveAnnPatch(ann.id, { starred: !ann.starred })}
                  title="星标收藏 (S)"
                  aria-label="星标收藏"
                >
                  <Star size={15} fill={ann.starred ? "currentColor" : "none"} />
                </button>
              </div>
            </div>

            {/* External Action Row: Copy for Gemini + Merriam-Webster ONLY */}
            <div className="field-inline">
              <button
                type="button"
                className="pill-btn sm primary"
                onClick={() => void handleCopyGemini()}
                title="复制 Prompt 模板 + 选中片段 + 段落上下文"
              >
                <Copy size={12} /> 复制给 Gemini 精读
              </button>
              <a
                className="pill-btn sm"
                href={GEMINI_WEB_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="前往 Gemini 网页版粘贴"
              >
                Gemini <ExternalLink size={11} />
              </a>
              <a
                className="pill-btn sm"
                href={getMerriamWebsterUrl(ann.exact)}
                target="_blank"
                rel="noopener noreferrer"
                title="在 Merriam-Webster 韦氏词典中查询"
              >
                Merriam-Webster <ExternalLink size={11} />
              </a>
            </div>

            {/* Word <-> Long Sentence Overlap Linkage */}
            {enclosingLongAnns.length > 0 && (
              <div className="overlap-banner">
                <div className="overlap-label">
                  <Link2 size={12} /> 所属长难句解析
                </div>
                {enclosingLongAnns.map((parent) => (
                  <button
                    key={parent.id}
                    type="button"
                    className="checklist-item"
                    onClick={() => setSelected({ kind: "annotation", id: parent.id })}
                  >
                    <span className="checklist-item-sub">
                      {parent.exact.slice(0, 90)}
                      {parent.exact.length > 90 ? "…" : ""}
                    </span>
                    {parent.short_gloss && (
                      <span className="muted-text">{parent.short_gloss}</span>
                    )}
                  </button>
                ))}
                {siblingAnns.length > 0 && (
                  <div className="overlap-chips">
                    <span className="muted-text">同句标注：</span>
                    {siblingAnns.map((sib) => (
                      <button
                        key={sib.id}
                        type="button"
                        className="term-chip"
                        onClick={() => setSelected({ kind: "annotation", id: sib.id })}
                      >
                        {sib.exact}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {containedChildAnns.length > 0 && (
              <div className="overlap-banner">
                <div className="overlap-label">
                  <Link2 size={12} /> 句内词汇与搭配 ({containedChildAnns.length})
                </div>
                <div className="overlap-chips">
                  {containedChildAnns.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      className="term-chip"
                      onClick={() => setSelected({ kind: "annotation", id: child.id })}
                    >
                      {child.exact}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Literary Craft Appreciation Card */}
            {ann.extra_data?.appreciation &&
              (ann.extra_data.appreciation.craft_tags?.length ||
                ann.extra_data.appreciation.plain_rewrite ||
                ann.extra_data.appreciation.why_it_works ||
                ann.extra_data.appreciation.takeaway) && (
                <div className="appreciation-card">
                  <div className="appreciation-header">
                    <span className="appreciation-title">
                      <Sparkles size={13} strokeWidth={1.75} /> 文笔妙处赏析
                    </span>
                    {ann.extra_data.appreciation.craft_tags &&
                      ann.extra_data.appreciation.craft_tags.length > 0 && (
                        <div className="craft-tags-row">
                          {ann.extra_data.appreciation.craft_tags.map((tag) => (
                            <span key={tag} className="craft-tag-chip">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>

                  {ann.extra_data.appreciation.plain_rewrite && (
                    <div className="craft-compare-box">
                      <div className="craft-compare-row craft-compare-plain">
                        <span className="craft-compare-label">平淡写法</span>
                        <span className="craft-compare-text">
                          {ann.extra_data.appreciation.plain_rewrite}
                        </span>
                      </div>
                      <div className="craft-compare-row craft-compare-original">
                        <span className="craft-compare-label">作者原句</span>
                        <span className="craft-compare-text">{ann.exact}</span>
                      </div>
                    </div>
                  )}

                  {ann.extra_data.appreciation.why_it_works && (
                    <div className="craft-why">
                      <div className="editable-block-header">
                        <span>妙处拆解</span>
                      </div>
                      <MarkdownView content={ann.extra_data.appreciation.why_it_works} />
                    </div>
                  )}

                  {ann.extra_data.appreciation.takeaway && (
                    <div className="craft-takeaway">
                      <Feather size={12} strokeWidth={1.75} />
                      <span>可借鉴笔法：{ann.extra_data.appreciation.takeaway}</span>
                    </div>
                  )}
                </div>
              )}

            {/* Unified Short Gloss (Display + Click-to-edit) */}
            <div className="editable-block">
              <div className="editable-block-header">
                <span>简明释义</span>
              </div>
              {editingField === "gloss" ? (
                <input
                  autoFocus
                  className="input-ctrl"
                  value={shortGloss}
                  onChange={(e) => {
                    const v = e.target.value;
                    setShortGloss(v);
                    scheduleAnnSave(ann.id, { short_gloss: v });
                  }}
                  onBlur={() => {
                    setEditingField(null);
                    void saveAnnPatch(ann.id, { short_gloss: shortGloss });
                  }}
                />
              ) : (
                <div
                  className="editable-surface"
                  onClick={() => setEditingField("gloss")}
                  title="点击直接编辑简明释义"
                >
                  {shortGloss || <span className="editable-placeholder">点击补充简明释义…</span>}
                </div>
              )}
            </div>

            {/* Unified Markdown Note (Render + Click-to-edit) */}
            <div className="editable-block">
              <div className="editable-block-header">
                <span>语境精读笔记（支持粘贴 Markdown）</span>
                {editingField === "note" && (
                  <button
                    type="button"
                    className="pill-btn sm"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setEditingField(null);
                      void saveAnnPatch(ann.id, { note });
                    }}
                  >
                    预览
                  </button>
                )}
              </div>
              {editingField === "note" ? (
                <textarea
                  autoFocus
                  className="textarea-ctrl"
                  rows={7}
                  placeholder="可直接粘贴 Gemini 返回的 Markdown 解析…"
                  value={note}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNote(v);
                    scheduleAnnSave(ann.id, { note: v });
                  }}
                  onBlur={() => {
                    setEditingField(null);
                    void saveAnnPatch(ann.id, { note });
                  }}
                />
              ) : (
                <div
                  className="editable-surface"
                  onClick={() => setEditingField("note")}
                  title="点击编辑 Markdown 笔记"
                >
                  <MarkdownView
                    content={note}
                    emptyPlaceholder="点击记录语境解析，或粘贴 Gemini 的 Markdown 精读回答…"
                  />
                </div>
              )}
            </div>

            {/* Custom Tags */}
            <div className="tags-row">
              <Tag size={12} />
              {tags.map((t) => (
                <span key={t} className="tag-pill">
                  #{t.replace(/^#/, "")}
                  <button
                    type="button"
                    aria-label={`移除标签 ${t}`}
                    onClick={() => {
                      const next = tags.filter((x) => x !== t);
                      setTags(next);
                      void saveAnnPatch(ann.id, { tags: next });
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <input
                className="tag-input-inline"
                placeholder="+ #标签 回车"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newTag.trim()) {
                    e.preventDefault();
                    const clean = newTag.trim().replace(/^#/, "");
                    if (!tags.includes(clean)) {
                      const next = [...tags, clean];
                      setTags(next);
                      void saveAnnPatch(ann.id, { tags: next });
                    }
                    setNewTag("");
                  }
                }}
              />
            </div>

            {/* Default-collapsed Accordions */}
            {(catKey === "rhetoric" || Boolean(ann.extra_data?.appreciation)) && (
              <div className="accordion-item">
                <button
                  type="button"
                  className="accordion-trigger"
                  onClick={() => toggleAccordion("appreciation")}
                >
                  <span>编辑佳句赏析字段</span>
                  {openAcc.appreciation ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {openAcc.appreciation && (
                  <div className="accordion-content">
                    <div className="field-group">
                      <span className="field-label">技法标签（逗号分隔）</span>
                      <input
                        className="input-ctrl"
                        placeholder="例如：拟人, 通感, 反讽"
                        value={craftTagsInput}
                        onChange={(e) => setCraftTagsInput(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <span className="field-label">平淡写法对比</span>
                      <textarea
                        className="textarea-ctrl"
                        rows={2}
                        placeholder="如果普通英文怎么写这件事…"
                        value={plainRewrite}
                        onChange={(e) => setPlainRewrite(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <span className="field-label">妙处拆解</span>
                      <textarea
                        className="textarea-ctrl"
                        rows={3}
                        placeholder="点明作者用词、画面感或修辞妙在哪里…"
                        value={whyItWorks}
                        onChange={(e) => setWhyItWorks(e.target.value)}
                      />
                    </div>
                    <div className="field-group">
                      <span className="field-label">可借鉴笔法</span>
                      <input
                        className="input-ctrl"
                        placeholder="值得模仿的表达技巧…"
                        value={takeaway}
                        onChange={(e) => setTakeaway(e.target.value)}
                      />
                    </div>
                    <div>
                      <button
                        type="button"
                        className="pill-btn sm primary"
                        onClick={() => {
                          const parsedTags = craftTagsInput
                            .split(/[,，]/)
                            .map((s) => s.trim())
                            .filter(Boolean);
                          void saveAnnPatch(ann.id, {
                            extra_data: {
                              ...(ann.extra_data || {}),
                              appreciation: {
                                craft_tags: parsedTags,
                                plain_rewrite: plainRewrite.trim(),
                                why_it_works: whyItWorks.trim(),
                                takeaway: takeaway.trim(),
                              },
                            },
                          });
                        }}
                      >
                        保存赏析卡片
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("examples")}
              >
                <span>我的仿写例句 ({myExamples.length})</span>
                {openAcc.examples ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.examples && (
                <div className="accordion-content">
                  {myExamples.map((ex, idx) => (
                    <div key={idx} className="inspector-section-header">
                      <span className="muted-text">{ex}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="删除例句"
                        onClick={() => {
                          const next = myExamples.filter((_, i) => i !== idx);
                          setMyExamples(next);
                          void saveAnnPatch(ann.id, {
                            extra_data: { ...(ann.extra_data || {}), my_examples: next },
                          });
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <div className="field-inline">
                    <input
                      className="input-ctrl"
                      placeholder="输入你的造句仿写…"
                      value={newExample}
                      onChange={(e) => setNewExample(e.target.value)}
                    />
                    <button
                      type="button"
                      className="pill-btn sm primary"
                      onClick={() => {
                        if (!newExample.trim()) return;
                        const next = [...myExamples, newExample.trim()];
                        setMyExamples(next);
                        setNewExample("");
                        void saveAnnPatch(ann.id, {
                          extra_data: { ...(ann.extra_data || {}), my_examples: next },
                        });
                      }}
                    >
                      <Plus size={12} /> 添加
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("occurrences")}
              >
                <span>本书 / 全库复现原句</span>
                {openAcc.occurrences ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.occurrences && (
                <div className="accordion-content">
                  {loadingOcc ? (
                    <span className="muted-text">检索全库语境中…</span>
                  ) : !occurrences?.length ? (
                    <span className="muted-text">暂无其他复现原句记录。</span>
                  ) : (
                    occurrences.map((occ) => (
                      <button
                        key={occ.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          if (occ.book_id === activeBook?.id) {
                            setSelected({ kind: "annotation", id: occ.id });
                            if (occ.cfi) onJumpToCfi(occ.cfi);
                          } else {
                            void openBook(occ.book_id, {
                              annotationId: occ.id,
                              cfi: occ.cfi,
                              paragraphId: occ.paragraph_id,
                              chapterIndex: occ.chapter_index,
                            });
                          }
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="muted-text">《{occ.book_title}》</span>
                          <span className="checklist-item-pid">{occ.paragraph_id}</span>
                        </div>
                        <span className="checklist-item-sub">
                          {occ.context_sentence || occ.short_gloss || occ.exact}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("style")}
              >
                <span>分类标识与删除</span>
                {openAcc.style ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.style && (
                <div className="accordion-content">
                  <div className="field-group">
                    <span className="field-label">固定语义标识（分类与线型 1:1 绑定）</span>
                    <div className="category-picker-grid">
                      {legendCategories
                        .filter((c) => isFixedCategory(c.category_key))
                        .map((c) => {
                          const fixedSt = FIXED_CATEGORY_STYLE_MAP[c.category_key];
                          const col = getMorandiColor(theme, c.category_key, c.color);
                          const isCurrent = catKey === c.category_key;
                          return (
                            <button
                              key={c.category_key}
                              type="button"
                              className={`category-chip-btn ${isCurrent ? "active" : ""}`}
                              onClick={() => {
                                setCatKey(c.category_key);
                                setStyle(fixedSt);
                                void saveAnnPatch(ann.id, {
                                  category_key: c.category_key,
                                  style: fixedSt,
                                });
                              }}
                            >
                              <AnnotationStyleSwatch style={fixedSt} color={col} />
                              <span className="category-chip-text">
                                <strong>{c.label}</strong>
                                <span className="category-chip-meta">{STYLE_LABELS_ZH[fixedSt]}</span>
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  {legendCategories.some((c) => !isFixedCategory(c.category_key)) && (
                    <div className="field-group">
                      <span className="field-label">灵活标识（可自定义线型）</span>
                      <div className="category-picker-grid">
                        {legendCategories
                          .filter((c) => !isFixedCategory(c.category_key))
                          .map((c) => {
                            const curSt =
                              catKey === c.category_key
                                ? style
                                : resolveAnnotationStyle(c.category_key, c.style, c.style);
                            const col = getMorandiColor(theme, c.category_key, c.color);
                            const isCurrent = catKey === c.category_key;
                            return (
                              <button
                                key={c.category_key}
                                type="button"
                                className={`category-chip-btn ${isCurrent ? "active" : ""}`}
                                onClick={() => {
                                  const nextSt = resolveAnnotationStyle(c.category_key, c.style, c.style);
                                  setCatKey(c.category_key);
                                  setStyle(nextSt);
                                  void saveAnnPatch(ann.id, {
                                    category_key: c.category_key,
                                    style: nextSt,
                                  });
                                }}
                              >
                                <AnnotationStyleSwatch style={curSt} color={col} />
                                <span className="category-chip-text">
                                  <strong>{c.label}</strong>
                                  <span className="category-chip-meta">灵活 · {STYLE_LABELS_ZH[curSt]}</span>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {!isFixedCategory(catKey) && (
                    <div className="field-group">
                      <span className="field-label">自选线型（当前为灵活标识）</span>
                      <div className="flex-style-grid">
                        {STYLE_OPTIONS.map((st) => {
                          const cat = legendCategories.find((c) => c.category_key === catKey);
                          const col = getMorandiColor(theme, catKey, cat?.color);
                          return (
                            <button
                              key={st}
                              type="button"
                              className={`flex-style-btn ${style === st ? "active" : ""}`}
                              onClick={() => {
                                setStyle(st);
                                void saveAnnPatch(ann.id, { style: st });
                              }}
                            >
                              <AnnotationStyleSwatch style={st} color={col} />
                              <span>{STYLE_LABELS_ZH[st]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      className="pill-btn sm danger-outline"
                      onClick={() => void deleteAnnotation(ann.id)}
                    >
                      <Trash2 size={12} /> 删除此标注
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Selected Link */}
        {lnk && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={12} /> 本页清单
              </button>
              <span className="save-status-pill">
                <GitBranch size={12} /> 语义连线
              </span>
            </div>

            <div className="editorial-term">{lnk.label}</div>

            <div className="editable-block">
              <div className="inspector-section-header">
                <span className="muted-text">
                  起点 ({lnk.from_pid || `Ch ${lnk.from_chapter + 1}`})
                </span>
                {lnk.from_cfi && (
                  <button
                    type="button"
                    className="pill-btn sm"
                    onClick={() => onJumpToCfi(lnk.from_cfi!)}
                  >
                    跳转
                  </button>
                )}
              </div>
              <strong>{lnk.from_exact}</strong>

              <div className="inspector-section-header">
                <span className="muted-text">
                  终点 ({lnk.to_pid || `Ch ${lnk.to_chapter + 1}`})
                </span>
                {lnk.to_cfi && (
                  <button
                    type="button"
                    className="pill-btn sm"
                    onClick={() => onJumpToCfi(lnk.to_cfi!)}
                  >
                    跳转
                  </button>
                )}
              </div>
              <strong>{lnk.to_exact}</strong>
            </div>

            <div className="field-row-2">
              <input
                className="input-ctrl"
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                onBlur={() => void updateLink(lnk.id, { label: linkLabel })}
              />
              <select
                className="select-ctrl"
                value={linkStyle}
                onChange={(e) => {
                  const st = e.target.value as "solid" | "dashed";
                  setLinkStyle(st);
                  void updateLink(lnk.id, { line_style: st });
                }}
              >
                <option value="solid">实线 solid</option>
                <option value="dashed">虚线 dashed</option>
              </select>
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>连线解析</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={4}
                value={linkNote}
                onChange={(e) => setLinkNote(e.target.value)}
                onBlur={() => void updateLink(lnk.id, { note: linkNote })}
              />
            </div>

            <div>
              <button
                type="button"
                className="pill-btn sm danger-outline"
                onClick={() => void deleteLink(lnk.id)}
              >
                <Trash2 size={12} /> 删除连线
              </button>
            </div>
          </div>
        )}

        {/* Selected Paragraph Note (Layer 3) */}
        {pnote && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={12} /> 本页清单
              </button>
              <span className="save-status-pill">段落批注 · {pnote.paragraph_id}</span>
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>段落大意 / 译文（开启双语对照时显示在段末）</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={3}
                placeholder="概括本段核心论点或输入整段参考译文…"
                value={pnSummary}
                onChange={(e) => setPnSummary(e.target.value)}
                onBlur={() => void updateParagraphNote(pnote.id, { summary_zh: pnSummary })}
              />
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>段落深度批注（Markdown）</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={7}
                placeholder="记录本段论证结构、修辞手法或背景补充…"
                value={pnNote}
                onChange={(e) => setPnNote(e.target.value)}
                onBlur={() => void updateParagraphNote(pnote.id, { note: pnNote })}
              />
            </div>

            <div>
              <button
                type="button"
                className="pill-btn sm danger-outline"
                onClick={() => void deleteParagraphNote(pnote.id)}
              >
                <Trash2 size={12} /> 删除段落批注
              </button>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
