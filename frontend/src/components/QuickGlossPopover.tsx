import { useEffect, useRef, useState } from "react";
import { ArrowRight, BookmarkPlus, Check, Star, Volume2, X } from "lucide-react";

import { MarkScopeSelect } from "./MarkScopeSelect";
import { ReadingMarkPopover } from "./ReadingMarkPopover";
import { useReaderStore } from "../store/readerStore";
import type { DictionaryResult } from "../types/api";
import { containsChinese, isLongSentenceTerm, lookupOnlineDictionary } from "../utils/dictionary";

interface QuickGlossPopoverProps {
  onSpeakWord: (text: string) => void;
}

export function QuickGlossPopover(props: QuickGlossPopoverProps) {
  const target = useReaderStore((s) => s.quickCardTarget);
  if (!target) return null;
  if (target.matches?.length) {
    return <ReadingMarkPopover key={target.matches[0].selection.cfi || target.annotationId}
      {...props} target={target} matches={target.matches} />;
  }
  return <LocalGlossPopover {...props} />;
}

function LocalGlossPopover({ onSpeakWord }: QuickGlossPopoverProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const quickCardTarget = useReaderStore((s) => s.quickCardTarget);
  const annotations = useReaderStore((s) => s.annotations);
  const setQuickCardTarget = useReaderStore((s) => s.setQuickCardTarget);
  const setSelected = useReaderStore((s) => s.setSelected);
  const updateAnnotation = useReaderStore((s) => s.updateAnnotation);
  const showToast = useReaderStore((s) => s.showToast);

  const [dictResult, setDictResult] = useState<DictionaryResult | null>(null);
  const [loadingDict, setLoadingDict] = useState(false);
  const [manualGloss, setManualGloss] = useState("");
  const [editingGloss, setEditingGloss] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);

  const ann = quickCardTarget
    ? annotations.find((a) => a.id === quickCardTarget.annotationId) || null
    : null;

  useEffect(() => {
    setEditingGloss(false);
    setManualGloss(ann?.short_gloss || "");
    setDictResult(null);
    if (!ann || !quickCardTarget) return;

    const mySeq = ++seqRef.current;
    // If existing annotation already has Chinese gloss, display it immediately without blocking!
    // Only fetch online if Chinese gloss is missing AND term isn't a long sentence.
    if (!containsChinese(ann.short_gloss) && !isLongSentenceTerm(ann.exact)) {
      const controller = new AbortController();
      setLoadingDict(true);
      lookupOnlineDictionary(
        {
          term: ann.exact,
          modules: ["zh", "en"],
          book_id: activeBook?.id,
          chapter_index: ann.chapter_index,
          paragraph_id: ann.paragraph_id,
          annotation_id: ann.id,
        },
        controller.signal
      )
        .then((res) => {
          if (mySeq === seqRef.current) setDictResult(res);
        })
        .catch(() => undefined)
        .finally(() => {
          if (mySeq === seqRef.current) setLoadingDict(false);
        });
      return () => controller.abort();
    }
    setLoadingDict(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickCardTarget?.annotationId]);

  useEffect(() => {
    if (!quickCardTarget) return;
    const onDown = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        setQuickCardTarget(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setQuickCardTarget(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [quickCardTarget, setQuickCardTarget]);

  if (!quickCardTarget || !ann) return null;

  // Position cleanly below or above target word without covering it
  const preferBelow = quickCardTarget.rect.top + quickCardTarget.rect.height + 190 < window.innerHeight;
  const topPos = preferBelow
    ? Math.max(52, quickCardTarget.rect.top + quickCardTarget.rect.height + 8)
    : Math.max(52, quickCardTarget.rect.top - 178);
  const leftPos = Math.max(12, Math.min(window.innerWidth - 332, quickCardTarget.rect.left));

  const onlineZh = dictResult?.zh_glosses?.[0]?.gloss || "";
  const isMastered = (ann.mastery_level ?? 0) >= 3;
  const inReview = Boolean(ann.in_personal_review);
  const isVocabLike = ["vocab", "idiom", "nuance"].includes(ann.category_key);

  return (
    <div
      ref={cardRef}
      className="quick-gloss-popover"
      role="dialog"
      aria-label={`简释：${ann.exact}`}
      style={{ left: leftPos, top: topPos }}
    >
      <div className="quick-gloss-head">
        <div className="quick-gloss-title-wrap">
          <strong className="quick-gloss-term">{ann.exact}</strong>
          {ann.extra_data?.phonetic && (
            <span className="editorial-phonetic">{ann.extra_data.phonetic}</span>
          )}
        </div>
        <div className="field-inline">
          <button
            type="button"
            className="icon-btn"
            onClick={() => onSpeakWord(ann.exact)}
            aria-label="发音"
            title="美音朗读"
          >
            <Volume2 size={14} />
          </button>
          <button
            type="button"
            className={`icon-btn ${ann.starred ? "starred" : ""}`}
            onClick={() => void updateAnnotation(ann.id, { starred: !ann.starred })}
            aria-label={ann.starred ? "取消星标" : "星标收藏"}
            title={ann.starred ? "取消星标" : "星标收藏"}
          >
            <Star size={14} fill={ann.starred ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setQuickCardTarget(null)}
            aria-label="关闭简释浮窗"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Chinese gloss priority */}
      {editingGloss ? (
        <div className="field-inline nowrap">
          <input
            autoFocus
            className="input-ctrl compact grow"
            placeholder="输入本句中文释义…"
            value={manualGloss}
            onChange={(e) => setManualGloss(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void updateAnnotation(ann.id, { short_gloss: manualGloss.trim() });
                setEditingGloss(false);
              }
            }}
          />
          <button
            type="button"
            className="pill-btn sm primary"
            onClick={() => {
              void updateAnnotation(ann.id, { short_gloss: manualGloss.trim() });
              setEditingGloss(false);
            }}
          >
            保存
          </button>
        </div>
      ) : (
        <div className="quick-gloss-body" onClick={() => setEditingGloss(true)} title="点击编辑本句中文释义">
          {containsChinese(ann.short_gloss) ? (
            <>
              <div className="quick-gloss-zh">{ann.short_gloss}</div>
              {ann.note && <div className="quick-gloss-note">{ann.note}</div>}
            </>
          ) : loadingDict ? (
            <div className="muted-text">正在在线查中文释义…</div>
          ) : onlineZh ? (
            <>
              <div className="quick-gloss-zh">{onlineZh}</div>
              <div className="muted-text">来源：{dictResult?.zh_glosses?.[0]?.source}</div>
            </>
          ) : (
            <div className="muted-text">
              {ann.short_gloss || dictResult?.error_message || "暂未查到中文释义，点击此处手动填写"}
            </div>
          )}
        </div>
      )}

      <div className="quick-gloss-actions">
        <MarkScopeSelect value={ann.sync_scope} onChange={(sync_scope) => void updateAnnotation(ann.id, { sync_scope })} />
        {ann.origin === "external" && !ann.starred && !inReview && (
          <button type="button" className="pill-btn sm" onClick={async () => {
            await updateAnnotation(ann.id, { starred: true });
            setQuickCardTarget(null);
            showToast(ann.sync_scope === "book" ? "已星标，仅在本书显示" : "已星标，同步到全书架");
          }}>
            <Star size={12} /> 星标并同步
          </button>
        )}
        {isVocabLike && (
          <>
            <button
              type="button"
              className={`pill-btn sm ${isMastered ? "primary" : ""}`}
              onClick={async () => {
                await updateAnnotation(ann.id, { mastery_level: isMastered ? 1 : 3 });
                showToast(isMastered ? "已恢复为学习中" : "已标为掌握，轻读将隐藏其普通义项");
              }}
            >
              <Check size={12} /> {isMastered ? "已掌握" : "标为已掌握"}
            </button>
            <button
              type="button"
              className={`pill-btn sm ${inReview ? "active" : ""}`}
              onClick={async () => {
                await updateAnnotation(ann.id, { in_personal_review: !inReview });
                showToast(inReview ? "已移出复习队列" : "已加入个人复习队列");
              }}
            >
              <BookmarkPlus size={12} /> {inReview ? "已在复习" : "加入复习"}
            </button>
          </>
        )}
        <button
          type="button"
          className="pill-btn sm ghost"
          onClick={() => {
            setQuickCardTarget(null);
            setSelected({ kind: "annotation", id: ann.id });
          }}
        >
          详情 <ArrowRight size={12} />
        </button>
      </div>
    </div>
  );
}
