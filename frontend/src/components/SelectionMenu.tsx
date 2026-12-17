import { useEffect, useState } from "react";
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
  Sparkles,
  Volume2,
  X,
} from "lucide-react";

import { useReaderStore } from "../store/readerStore";
import type { DictionaryResult } from "../types/api";
import { getMerriamWebsterUrl, lookupEnglishDefinition } from "../utils/dictionary";
import { copyTextToClipboard, formatGeminiPrompt, GEMINI_WEB_URL } from "../utils/geminiPrompt";
import { isSingleWordOrShortPhrase } from "../utils/textContext";

interface SelectionMenuProps {
  onSpeakSelection: (text: string) => void;
}

export function SelectionMenu({ onSpeakSelection }: SelectionMenuProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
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

  const [lookupOpen, setLookupOpen] = useState(false);
  const [dictResult, setDictResult] = useState<DictionaryResult | null>(null);
  const [loadingDict, setLoadingDict] = useState(false);

  const isImmersiveQuick =
    Boolean(pendingSelection) &&
    mode === "immersive" &&
    isSingleWordOrShortPhrase(pendingSelection!.exact);

  useEffect(() => {
    if (!pendingSelection) {
      setLookupOpen(false);
      setDictResult(null);
      return;
    }
    if (isImmersiveQuick || lookupOpen) {
      setLoadingDict(true);
      lookupEnglishDefinition(pendingSelection.exact)
        .then(setDictResult)
        .finally(() => setLoadingDict(false));
    }
  }, [pendingSelection, isImmersiveQuick, lookupOpen]);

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

  const handleSaveAnnotation = async (categoryKey: "vocab" | "syntax" | "rhetoric") => {
    if (!pendingSelection) return;
    const firstDef = dictResult?.meanings?.[0]?.definitions?.[0]?.definition || "";
    const pos = dictResult?.meanings?.[0]?.partOfSpeech || "";
    const styleMap = {
      vocab: "underline",
      syntax: "double-underline",
      rhetoric: "squiggly",
    } as const;
    const fallbackGloss =
      categoryKey === "syntax"
        ? "长难句（待编辑结构解析）"
        : categoryKey === "rhetoric"
        ? "佳句赏析（点击补充妙处或复制给 Gemini）"
        : "生词（点击编辑释义）";
    await createAnnotation({
      category_key: categoryKey,
      style: styleMap[categoryKey],
      chapter_index: pendingSelection.chapterIndex,
      paragraph_id: pendingSelection.paragraphId,
      exact: pendingSelection.exact,
      prefix: pendingSelection.prefix,
      suffix: pendingSelection.suffix,
      cfi: pendingSelection.cfi || null,
      short_gloss: categoryKey === "vocab" ? firstDef || fallbackGloss : fallbackGloss,
      note: "",
      context_sentence: pendingSelection.contextSentence,
      extra_data: {
        phonetic: dictResult?.phonetic || "",
        pos,
        en_def: firstDef,
      },
    });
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

  const showQuickCard = Boolean(pendingSelection && !pendingLinkStart && (isImmersiveQuick || lookupOpen));

  return (
    <>
      {pendingSelection && !pendingLinkStart && !showQuickCard && (
        <div
          className="selection-pill"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 460, pendingSelection.rect.left)),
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

          {isSingleWordOrShortPhrase(pendingSelection.exact) && (
            <button type="button" onClick={() => setLookupOpen(true)} title="轻量英英速查">
              <BookOpen size={13} /> 查词
            </button>
          )}

          <button type="button" onClick={() => void handleSaveAnnotation("vocab")}>
            <Highlighter size={13} /> 标词汇
          </button>

          <button type="button" onClick={() => void handleSaveAnnotation("syntax")}>
            <Sparkles size={13} /> 标长难句
          </button>

          {!isSingleWordOrShortPhrase(pendingSelection.exact) && (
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
            left: Math.max(12, Math.min(window.innerWidth - 344, pendingSelection.rect.left)),
            top: Math.max(52, Math.min(window.innerHeight - 280, pendingSelection.rect.top + pendingSelection.rect.height + 8)),
          }}
        >
          <div className="inspector-section-header">
            <div>
              <strong className="checklist-item-term">{pendingSelection.exact}</strong>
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
              >
                <Volume2 size={14} />
              </button>
              <a
                className="pill-btn sm"
                href={dictResult?.mw_url || getMerriamWebsterUrl(pendingSelection.exact)}
                target="_blank"
                rel="noopener noreferrer"
                title="在 Merriam-Webster 韦氏词典中查看"
              >
                Merriam-Webster <ExternalLink size={11} />
              </a>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPendingSelection(null)}
                aria-label="关闭速查浮窗"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {loadingDict ? (
            <div className="muted-text">正在查词…</div>
          ) : dictResult?.meanings?.length ? (
            <div className="field-group">
              {dictResult.meanings.slice(0, 2).map((m, idx) => (
                <div key={idx} className="muted-text">
                  <strong>{m.partOfSpeech}</strong>{" "}
                  {m.definitions?.[0]?.definition}
                </div>
              ))}
            </div>
          ) : (
            <div className="muted-text">暂无本地离线简释，可点击上方 Merriam-Webster 链接或复制到 Gemini 深度解析。</div>
          )}

          <div className="field-inline">
            <button
              type="button"
              className="pill-btn sm primary"
              onClick={() => void handleSaveAnnotation("vocab")}
            >
              <BookmarkPlus size={12} /> 加入生词本
            </button>
            <button
              type="button"
              className="pill-btn sm"
              onClick={() => void handleCopyGemini()}
            >
              <Copy size={12} /> 复制给 Gemini
            </button>
            <a
              className="pill-btn sm ghost"
              href={GEMINI_WEB_URL}
              target="_blank"
              rel="noopener noreferrer"
              title="打开 Gemini 网页版"
            >
              打开 Gemini <ExternalLink size={11} />
            </a>
            {mode === "immersive" && (
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => void handleSaveAnnotation("vocab")}
                title="在右侧精读工作台展开"
              >
                <PanelRightOpen size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {pendingLinkStart && (
        <div className="link-pending-banner">
          <span>
            正在连线：起点 <strong>&ldquo;{pendingLinkStart.exact}&rdquo;</strong> — 请在正文中拖选终点短语
          </span>
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => setPendingLinkStart(null)}
          >
            取消
          </button>
        </div>
      )}
    </>
  );
}
