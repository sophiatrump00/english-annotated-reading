import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkPlus,
  BookOpen,
  Copy,
  ExternalLink,
  Feather,
  GitBranch,
  Highlighter,
  MessageSquarePlus,
  PanelRightOpen,
  RefreshCw,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";

import { useReaderStore } from "../store/readerStore";
import { buildMarkIndex, marksForSelection } from "../engine/readingMarks";
import { MarkScopeSelect } from "./MarkScopeSelect";
import type { DictionaryResult, MarkScope } from "../types/api";
import { matchSelectionToLocalAnnotations } from "../utils/contextMatch";
import {
  containsChinese,
  getExternalDictionaryLinks,
  isLongSentenceTerm,
  lookupOnlineDictionary,
} from "../utils/dictionary";
import { copyTextToClipboard, formatGeminiPrompt, GEMINI_WEB_URL } from "../utils/geminiPrompt";
import { isSingleWordOrShortPhrase } from "../utils/textContext";

interface SelectionMenuProps {
  onSpeakSelection: (text: string) => void;
}

export function SelectionMenu({ onSpeakSelection }: SelectionMenuProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const annotations = useReaderStore((s) => s.annotations);
  const readingMarks = useReaderStore((s) => s.readingMarks);
  const mode = useReaderStore((s) => s.mode);
  const geminiPromptTemplate = useReaderStore((s) => s.geminiPromptTemplate);
  const pendingSelection = useReaderStore((s) => s.pendingSelection);
  const pendingLinkStart = useReaderStore((s) => s.pendingLinkStart);

  const setPendingSelection = useReaderStore((s) => s.setPendingSelection);
  const setPendingLinkStart = useReaderStore((s) => s.setPendingLinkStart);
  const createAnnotation = useReaderStore((s) => s.createAnnotation);
  const upsertParagraphNote = useReaderStore((s) => s.upsertParagraphNote);
  const setSelected = useReaderStore((s) => s.setSelected);
  const showToast = useReaderStore((s) => s.showToast);

  const [scope, setScope] = useState<MarkScope>("global");
  const index = useMemo(() => buildMarkIndex(readingMarks), [readingMarks]);
  const matches = pendingSelection ? marksForSelection(pendingSelection.exact, index) : [];
  const viewMarks = () => {
    if (!pendingSelection || !matches.length) return;
    const { rect, ...selection } = pendingSelection;
    setPendingSelection(null);
    useReaderStore.getState().setQuickCardTarget({
      rect, annotationId: matches[0].id, matches: [{ selection, ids: matches.map((m) => m.id) }],
    });
  };
  const [saving, setSaving] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [dictResult, setDictResult] = useState<DictionaryResult | null>(null);
  const [loadingDict, setLoadingDict] = useState(false);
  const [manualZh, setManualZh] = useState("");
  const [showMoreDicts, setShowMoreDicts] = useState(false);
  const reqSeqRef = useRef(0);

  const isShortTerm = Boolean(pendingSelection) && !isLongSentenceTerm(pendingSelection!.exact);
  const isImmersiveQuick = Boolean(pendingSelection) && mode === "immersive" && isShortTerm;

  // Instant offline-capable match against already-loaded chapter annotations
  const localMatch = useMemo(() => {
    if (!pendingSelection || !isShortTerm) {
      return { sentenceMatch: null, enclosingPhrase: null };
    }
    return matchSelectionToLocalAnnotations(pendingSelection, annotations);
  }, [pendingSelection, isShortTerm, annotations]);

  const localHasPrimaryZh = Boolean(
    (localMatch.sentenceMatch && containsChinese(localMatch.sentenceMatch.short_gloss)) ||
      (pendingSelection?.exact.includes(" ") &&
        localMatch.enclosingPhrase &&
        containsChinese(localMatch.enclosingPhrase.short_gloss))
  );

  const runLookup = () => {
    if (!pendingSelection || !isShortTerm) return;
    const mySeq = ++reqSeqRef.current;
    setLoadingDict(true);
    setDictResult(null);
    lookupOnlineDictionary({
      term: pendingSelection.exact,
      modules: ["zh", "en"],
      book_id: activeBook?.id,
      chapter_index: pendingSelection.chapterIndex,
      paragraph_id: pendingSelection.paragraphId,
      context_sentence: pendingSelection.contextSentence,
      prefix: pendingSelection.prefix,
      suffix: pendingSelection.suffix,
    })
      .then((res) => {
        if (mySeq === reqSeqRef.current) setDictResult(res);
      })
      .finally(() => {
        if (mySeq === reqSeqRef.current) setLoadingDict(false);
      });
  };

  useEffect(() => {
    reqSeqRef.current += 1;
    setLoadingDict(false);
    setDictResult(null);
    setManualZh("");
    setShowMoreDicts(false);
    setLookupOpen(false);
    if (pendingSelection && isImmersiveQuick && isShortTerm && !localHasPrimaryZh) {
      runLookup();
    }
    return () => {
      reqSeqRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSelection]);

  useEffect(() => {
    if (lookupOpen && pendingSelection && isShortTerm && !localHasPrimaryZh && !loadingDict && !dictResult) {
      runLookup();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupOpen]);

  useEffect(() => {
    if (!pendingSelection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPendingSelection(null);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [pendingSelection, setPendingSelection]);

  const handleCopyGemini = async () => {
    if (!pendingSelection) return;
    const prompt = formatGeminiPrompt({
      template: geminiPromptTemplate,
      selection: pendingSelection.exact,
      context: pendingSelection.contextSentence || pendingSelection.paragraphText,
      bookTitle: activeBook?.title,
    });
    const ok = await copyTextToClipboard(prompt);
    showToast(ok ? "已复制 Gemini 精读 Prompt，可直接粘贴到 Gemini 网页版" : "复制失败，请检查剪贴板权限");
  };

  const handleSaveAnnotation = async (
    categoryKey: "vocab" | "idiom" | "syntax" | "rhetoric",
    openDetail = true
  ) => {
    if (saving) return;
    setSaving(true);
    try {
      await saveSelection(categoryKey, openDetail);
    } catch {
      showToast("未能保存标记，请检查连接后重试");
    } finally {
      setSaving(false);
    }
  };

  const saveSelection = async (
    categoryKey: "vocab" | "idiom" | "syntax" | "rhetoric",
    openDetail: boolean
  ) => {
    if (!pendingSelection) return;
    const isVocab = categoryKey === "vocab" || categoryKey === "idiom";
    if (isVocab && matches.length) {
      viewMarks();
      return;
    }
    const effectiveSm = localMatch.sentenceMatch || dictResult?.sentence_match || null;
    if (isVocab && effectiveSm?.annotation_id) {
      if (!openDetail) {
        await useReaderStore.getState().updateAnnotation(effectiveSm.annotation_id, {
          sync_scope: scope, starred: true,
          ...(manualZh.trim() ? { short_gloss: manualZh.trim() } : {}),
        });
        setPendingSelection(null);
        showToast(scope === "global" ? "已星标，同步到全书架" : "已星标，仅在本书显示");
        return;
      }
      setSelected({ kind: "annotation", id: effectiveSm.annotation_id });
      setPendingSelection(null);
      return;
    }

    const firstDef = dictResult?.meanings?.[0]?.definitions?.[0]?.definition || "";
    const pos = dictResult?.meanings?.[0]?.partOfSpeech || "";
    // STRICT RULE: NEVER write English definition OR low-confidence machine translation into short_gloss!
    const nonMtZh = (dictResult?.zh_glosses || []).find((g) => !g.is_machine_translation)?.gloss || "";
    const chosenZh = manualZh.trim() || nonMtZh || "";

    const styleMap = {
      vocab: "underline",
      idiom: "dashed-underline",
      syntax: "double-underline",
      rhetoric: "squiggly",
    } as const;
    const fallbackGloss =
      categoryKey === "syntax"
        ? "长难句（待编辑结构解析）"
        : categoryKey === "rhetoric"
        ? "佳句赏析（点击补充妙处或复制给 Gemini）"
        : "";
    const created = await createAnnotation({
      category_key: categoryKey,
      sync_scope: scope,
      style: styleMap[categoryKey],
      chapter_index: pendingSelection.chapterIndex,
      paragraph_id: pendingSelection.paragraphId,
      exact: pendingSelection.exact,
      prefix: pendingSelection.prefix,
      suffix: pendingSelection.suffix,
      cfi: pendingSelection.cfi || null,
      short_gloss: isVocab ? chosenZh : fallbackGloss,
      note: "",
      context_sentence: pendingSelection.contextSentence,
      in_personal_review: isVocab,
      extra_data: {
        phonetic: dictResult?.phonetic || "",
        pos,
        lemma: dictResult?.lemma || "",
        en_def: firstDef,
      },
    }, openDetail);
    if (!openDetail && created) {
      showToast(scope === "global" ? "已加入生词本，已同步到全书架" : "已加入生词本，仅在本书标记");
    }
  };

  const handleAddParagraphNote = async () => {
    if (!pendingSelection) return;
    const saved = await upsertParagraphNote({
      chapter_index: pendingSelection.chapterIndex,
      paragraph_id: pendingSelection.paragraphId || `c${pendingSelection.chapterIndex + 1}-p001`,
      summary_zh: "",
      note: `> ${pendingSelection.contextSentence}\n\n`,
    });
    setSelected({
      kind: "paragraph_note",
      id: saved.id,
      paragraphId: saved.paragraph_id,
      chapterIndex: saved.chapter_index,
    });
    setPendingSelection(null);
  };

  const isPhrase = Boolean(pendingSelection && /\s/.test(pendingSelection.exact) && !/[.!?]$/.test(pendingSelection.exact));
  const termCategory = isPhrase ? "idiom" : "vocab";
  const showQuickCard = Boolean(
    pendingSelection && !pendingLinkStart && isShortTerm && (isImmersiveQuick || lookupOpen)
  );
  const extLinks = pendingSelection && isShortTerm
    ? dictResult?.external_links && Object.keys(dictResult.external_links).length
      ? dictResult.external_links
      : getExternalDictionaryLinks(pendingSelection.exact)
    : {};
  const sm = localMatch.sentenceMatch || dictResult?.sentence_match || null;
  const ep = localMatch.enclosingPhrase || dictResult?.enclosing_phrase || null;
  const smHasZh = Boolean(sm && containsChinese(sm.short_gloss));
  const epHasZh = Boolean(ep && containsChinese(ep.short_gloss));
  const isMultiwordEnclosing = Boolean(pendingSelection?.exact.includes(" ") && epHasZh);
  const onlineZhList = dictResult?.zh_glosses || [];

  return (
    <>
      {pendingSelection && !pendingLinkStart && !showQuickCard && (
        <div
          className="selection-pill"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 690, pendingSelection.rect.left)),
            top: Math.max(50, pendingSelection.rect.top - 42),
          }}
        >
          <button
            type="button"
            onClick={() => {
              onSpeakSelection(pendingSelection.exact);
              setPendingSelection(null);
            }}
            title="美音朗读"
          >
            <Volume2 size={13} /> 朗读
          </button>

          {isShortTerm && (
            <button type="button" onClick={() => setLookupOpen(true)} title="英汉在线查词">
              <BookOpen size={13} /> 查词
            </button>
          )}

          <MarkScopeSelect value={scope} onChange={setScope} />
          <button type="button" onClick={() => void handleSaveAnnotation(termCategory)}>
            <Highlighter size={13} /> {matches.length ? "查看标记" : sm?.annotation_id ? "查看批注" : isPhrase ? "标词组" : "标词汇"}
          </button>

          <button type="button" onClick={() => void handleSaveAnnotation("syntax")}>
            <Sparkles size={13} /> 标长难句
          </button>

          {(!isSingleWordOrShortPhrase(pendingSelection.exact) || /[.!?]$/.test(pendingSelection.exact)) && (
            <button type="button" onClick={() => void handleSaveAnnotation("rhetoric")}>
              <Feather size={13} strokeWidth={1.75} /> 佳句赏析
            </button>
          )}

          <button type="button" onClick={() => void handleAddParagraphNote()}>
            <MessageSquarePlus size={13} /> 段批注
          </button>

          <button type="button" onClick={() => void handleCopyGemini()} title="复制选段与上下文给 Gemini 精读">
            <Copy size={13} /> 复制给 Gemini
          </button>

          <button
            type="button"
            onClick={() => {
              setPendingLinkStart({
                chapterIndex: pendingSelection.chapterIndex,
                paragraphId: pendingSelection.paragraphId,
                exact: pendingSelection.exact,
                prefix: pendingSelection.prefix,
                suffix: pendingSelection.suffix,
                cfi: pendingSelection.cfi,
              });
              setPendingSelection(null);
            }}
            title="设为跨段连线起点"
          >
            <GitBranch size={13} /> 连线
          </button>
        </div>
      )}

      {showQuickCard && pendingSelection && (
        <div
          className="quick-lookup-card"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 360, pendingSelection.rect.left)),
            top: Math.max(
              52,
              Math.min(window.innerHeight - 360, pendingSelection.rect.top + pendingSelection.rect.height + 8)
            ),
          }}
        >
          <div className="inspector-section-header">
            <div>
              <strong className="checklist-item-term">{pendingSelection.exact}</strong>
              {dictResult?.lemma &&
                dictResult.lemma.toLowerCase() !== pendingSelection.exact.toLowerCase() && (
                  <span className="muted-text"> （原形：{dictResult.lemma}）</span>
                )}
              {dictResult?.phonetic && (
                <div className="editorial-phonetic">{dictResult.phonetic}</div>
              )}
            </div>
            <div className="field-inline">
              <button
                type="button"
                className="icon-btn"
                onClick={() => onSpeakSelection(pendingSelection.exact)}
                title="美音发音"
                aria-label="美音发音"
              >
                <Volume2 size={14} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPendingSelection(null)}
                aria-label="关闭查词卡片"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Prompt user if selected word/sub-phrase belongs to an annotated phrase/idiom */}
          {ep && (
            <button
              type="button"
              className="enclosing-phrase-banner"
              onClick={() => {
                setSelected({ kind: "annotation", id: ep.annotation_id });
                setPendingSelection(null);
              }}
            >
              <span>{isMultiwordEnclosing ? "本句搭配：" : "查看整个搭配："}</span>
              <strong>{ep.exact}</strong>
              {ep.short_gloss && (
                <span className="muted-text"> · {ep.short_gloss}</span>
              )}
              {isMultiwordEnclosing && ep.note && (
                <div className="muted-text">{ep.note}</div>
              )}
            </button>
          )}

          {/* 1. Sentence Chinese priority (instant local match, works offline) */}
          {smHasZh && sm && (
            <div className="sentence-zh-box">
              <div className="sentence-zh-label">
                <span>本句意思</span>
                <span className="source-pill">{sm.source}</span>
              </div>
              <div className="sentence-zh-text">{sm.short_gloss}</div>
              {sm.note && <div className="muted-text">{sm.note}</div>}
            </div>
          )}

          {/* 2. Online EN->ZH results */}
          {loadingDict ? (
            <div className="muted-text">正在在线查词…</div>
          ) : onlineZhList.length > 0 ? (
            <div className="field-group">
              <div className="field-label">
                {smHasZh || isMultiwordEnclosing ? "其他中文义项" : "在线英汉释义"}
                <span className="source-pill">{onlineZhList[0].source}</span>
              </div>
              {onlineZhList.slice(0, 3).map((z, idx) => (
                <div key={idx} className="muted-text">
                  {z.pos && <strong>{z.pos} </strong>}
                  <span>{z.gloss}</span>
                  {z.sense_en && <span className="sense-en-hint"> ({z.sense_en})</span>}
                </div>
              ))}
            </div>
          ) : smHasZh || isMultiwordEnclosing ? (
            <div className="field-inline">
              <button type="button" className="pill-btn sm ghost" onClick={runLookup}>
                <RefreshCw size={11} /> 查更多在线义项
              </button>
            </div>
          ) : (
            <div className="missing-zh-box">
              <span>{dictResult?.error_message || "暂未查到中文释义，可重试或手动填写。"}</span>
              <button type="button" className="pill-btn sm" onClick={runLookup}>
                <RefreshCw size={11} /> 重试
              </button>
            </div>
          )}

          {/* 3. Brief English supplement */}
          {dictResult?.meanings?.length ? (
            <div className="field-group">
              <div className="field-label">英文补充</div>
              {dictResult.meanings.slice(0, 1).map((m, idx) => (
                <div key={idx} className="muted-text">
                  <strong>{m.partOfSpeech}</strong> {m.definitions?.[0]?.definition}
                </div>
              ))}
            </div>
          ) : null}

          {/* Manual Chinese gloss input when missing */}
          {!smHasZh && !isMultiwordEnclosing && (
            <input
              className="input-ctrl compact"
              placeholder="手动填写本句中文释义（保存时优先使用）…"
              value={manualZh}
              onChange={(e) => setManualZh(e.target.value)}
            />
          )}

          <div className="field-inline">
            {matches.length ? (
              <button type="button" className="pill-btn sm primary" onClick={viewMarks}>
                查看已有标记 · {matches.length}
              </button>
            ) : (
              <>
                <span className="muted-text">{isPhrase ? "词组" : "标记"}范围</span>
                <MarkScopeSelect value={scope} onChange={setScope} />
              </>
            )}
          </div>

          {/* External dictionaries bar */}
          {Object.keys(extLinks).length > 0 && (
            <div className="dict-links-row">
              {extLinks.oxford && (
                <a className="dict-link-chip" href={extLinks.oxford} target="_blank" rel="noopener noreferrer">
                  牛津 <ExternalLink size={10} />
                </a>
              )}
              {extLinks.collins && (
                <a className="dict-link-chip" href={extLinks.collins} target="_blank" rel="noopener noreferrer">
                  柯林斯 <ExternalLink size={10} />
                </a>
              )}
              {extLinks.cambridge && (
                <a className="dict-link-chip" href={extLinks.cambridge} target="_blank" rel="noopener noreferrer">
                  剑桥 <ExternalLink size={10} />
                </a>
              )}
              {extLinks.merriam_webster && (
                <a className="dict-link-chip" href={extLinks.merriam_webster} target="_blank" rel="noopener noreferrer">
                  韦氏 <ExternalLink size={10} />
                </a>
              )}
              <button
                type="button"
                className="dict-link-chip"
                onClick={() => setShowMoreDicts((v) => !v)}
              >
                {showMoreDicts ? "收起" : "更多"}
              </button>
              {showMoreDicts && extLinks.longman && (
                <a className="dict-link-chip" href={extLinks.longman} target="_blank" rel="noopener noreferrer">
                  朗文 <ExternalLink size={10} />
                </a>
              )}
              {showMoreDicts && extLinks.etymonline && (
                <a className="dict-link-chip" href={extLinks.etymonline} target="_blank" rel="noopener noreferrer">
                  Etymonline <ExternalLink size={10} />
                </a>
              )}
            </div>
          )}

          <div className="field-inline">
            {!matches.length && (
              <button
                type="button"
                className="pill-btn sm primary"
                disabled={saving}
                onClick={() => void handleSaveAnnotation(termCategory, false)}
              >
                <BookmarkPlus size={12} /> {sm?.annotation_id ? "星标并同步" : "加入生词本"}
              </button>
            )}
            {!matches.length && /[.!?]$/.test(pendingSelection.exact) && (
              <button type="button" className="pill-btn sm" onClick={() => void handleSaveAnnotation("rhetoric")}>
                <Feather size={12} /> 佳句赏析
              </button>
            )}
            <button type="button" className="pill-btn sm" onClick={() => void handleCopyGemini()}>
              <Copy size={12} /> 复制给 Gemini
            </button>
            <a
              className="pill-btn sm ghost"
              href={GEMINI_WEB_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="打开 Gemini 网页版"
            >
              Gemini <ExternalLink size={11} />
            </a>
            <button
              type="button"
              className="pill-btn sm ghost"
              onClick={() => void handleSaveAnnotation(termCategory, true)}
              title="在右侧精读工作台展开"
            >
              <PanelRightOpen size={12} />
            </button>
          </div>
        </div>
      )}

      {pendingLinkStart && (
        <div className="link-pending-banner">
          <span>
            正在连线：起点 <strong>&ldquo;{pendingLinkStart.exact}&rdquo;</strong> — 请在正文中拖选终点短语
          </span>
          <button type="button" className="pill-btn sm" onClick={() => setPendingLinkStart(null)}>
            取消
          </button>
        </div>
      )}
    </>
  );
}
