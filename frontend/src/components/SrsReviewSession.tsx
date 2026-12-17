import { useCallback, useEffect, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  Eye,
  RotateCcw,
  Volume2,
} from "lucide-react";

import { api } from "../api/client";
import { ttsPlayer } from "../engine/ttsPlayer";
import { useReaderStore } from "../store/readerStore";
import type { SrsSummary, VocabItem } from "../types/api";
import { makeClozeParts } from "../utils/textContext";
import { MarkdownView } from "./MarkdownView";

interface SrsReviewSessionProps {
  bookIdFilter?: string;
  onReviewCompleted?: () => void;
}

type StudyMode = "flashcard" | "cloze" | "dictation";

export function SrsReviewSession({ bookIdFilter = "", onReviewCompleted }: SrsReviewSessionProps) {
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const openBook = useReaderStore((s) => s.openBook);
  const refreshDueCount = useReaderStore((s) => s.refreshDueCount);

  const [studyMode, setStudyMode] = useState<StudyMode>("flashcard");
  const [queue, setQueue] = useState<VocabItem[]>([]);
  const [summary, setSummary] = useState<SrsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [flipped, setFlipped] = useState(false);
  const [typedInput, setTypedInput] = useState("");
  const [checkedCorrect, setCheckedCorrect] = useState<boolean | null>(null);
  const [doneCount, setDoneCount] = useState(0);

  const loadQueue = useCallback(async (includeAll = false) => {
    setLoading(true);
    try {
      const [q, sum] = await Promise.all([
        api.getSrsQueue(bookIdFilter || undefined, includeAll),
        api.getSrsSummary(bookIdFilter || undefined),
      ]);
      setQueue(q);
      setSummary(sum);
      setFlipped(false);
      setTypedInput("");
      setCheckedCorrect(null);
    } finally {
      setLoading(false);
    }
  }, [bookIdFilter]);

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  const current = queue[0] || null;

  const speakCurrent = useCallback(
    (text?: string) => {
      if (!text) return;
      void ttsPlayer.speak({
        text,
        speed: wordSpeed,
        engine: ttsEngine,
        loop: false,
      });
    },
    [ttsEngine, wordSpeed]
  );

  // Auto pronounce current word in flashcard / dictation mode
  useEffect(() => {
    if (!current) return;
    if (studyMode === "flashcard" || studyMode === "dictation") {
      speakCurrent(current.exact);
    }
  }, [current?.id, studyMode, speakCurrent]);

  const handleRate = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!current) return;
      const updated = await api.submitSrsReview(current.id, rating);
      setDoneCount((c) => c + 1);
      setFlipped(false);
      setTypedInput("");
      setCheckedCorrect(null);

      setQueue((prev) => {
        const rest = prev.slice(1);
        // Rating 1 (Forgot) re-queues at the end of current session
        return rating === 1 ? [...rest, updated] : rest;
      });
      await refreshDueCount();
      const nextSum = await api.getSrsSummary(bookIdFilter || undefined);
      setSummary(nextSum);
      onReviewCompleted?.();
    },
    [bookIdFilter, current, onReviewCompleted, refreshDueCount]
  );

  // Keyboard shortcuts during review (Space flip, 1/2/3/4 rate)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!current) return;
      if (e.code === "Space") {
        e.preventDefault();
        if (!flipped) setFlipped(true);
        else speakCurrent(current.exact);
      } else if (flipped) {
        if (e.key === "1") void handleRate(1);
        else if (e.key === "2") void handleRate(2);
        else if (e.key === "3") void handleRate(3);
        else if (e.key === "4") void handleRate(4);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, flipped, handleRate, speakCurrent]);

  const handleCheckTyped = (e: React.FormEvent) => {
    e.preventDefault();
    if (!current) return;
    const isOk = typedInput.trim().toLowerCase() === current.exact.trim().toLowerCase();
    setCheckedCorrect(isOk);
    setFlipped(true);
  };

  if (loading) {
    return <p className="muted-text">正在准备间隔重复复习队列…</p>;
  }

  return (
    <div className="srs-stage">
      <div className="srs-mode-bar">
        <div className="field-inline">
          <button
            type="button"
            className={`pill-btn sm ${studyMode === "flashcard" ? "primary" : ""}`}
            onClick={() => {
              setStudyMode("flashcard");
              setFlipped(false);
            }}
          >
            语境闪卡
          </button>
          <button
            type="button"
            className={`pill-btn sm ${studyMode === "cloze" ? "primary" : ""}`}
            onClick={() => {
              setStudyMode("cloze");
              setFlipped(false);
              setTypedInput("");
              setCheckedCorrect(null);
            }}
          >
            语境挖空 (Cloze)
          </button>
          <button
            type="button"
            className={`pill-btn sm ${studyMode === "dictation" ? "primary" : ""}`}
            onClick={() => {
              setStudyMode("dictation");
              setFlipped(false);
              setTypedInput("");
              setCheckedCorrect(null);
            }}
          >
            听音拼写
          </button>
        </div>

        <div className="muted-text">
          待复习 {queue.length} · 本轮已学 {doneCount}
          {summary ? ` · 已掌握 ${summary.mastered_count}/${summary.total_vocab}` : ""}
        </div>
      </div>

      {!current ? (
        <div className="empty-state-card">
          <CheckCircle2 size={28} />
          <h3>今日待复习队列已完成</h3>
          <p className="muted-text">
            当前没有到期的生词卡片。你可以继续阅读积累新词，或开启一轮全量强化巩固。
          </p>
          <div className="field-inline">
            <button type="button" className="pill-btn primary" onClick={() => void loadQueue(true)}>
              <RotateCcw size={13} /> 复习全部已收藏词条
            </button>
          </div>
        </div>
      ) : (
        <div className="srs-card">
          <div className="inspector-section-header">
            <span className="book-tag">
              《{current.book_title}》· {current.paragraph_id || `Ch ${current.chapter_index + 1}`}
            </span>
            <div className="field-inline">
              <button
                type="button"
                className="icon-btn"
                onClick={() => speakCurrent(current.exact)}
                title="美音朗读词条"
              >
                <Volume2 size={15} />
              </button>
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() =>
                  void openBook(current.book_id, {
                    annotationId: current.id,
                    cfi: current.cfi,
                    paragraphId: current.paragraph_id,
                    chapterIndex: current.chapter_index,
                  })
                }
              >
                回原文 <ArrowUpRight size={12} />
              </button>
            </div>
          </div>

          {/* Front side */}
          {studyMode === "flashcard" && (
            <div>
              <div className="srs-front-term">{current.exact}</div>
              {current.extra_data?.phonetic && (
                <div className="editorial-phonetic srs-phonetic">
                  {current.extra_data.phonetic}
                </div>
              )}
              {current.context_sentence && (
                <div className="vocab-context-quote">{current.context_sentence}</div>
              )}
            </div>
          )}

          {studyMode === "cloze" && (
            <form onSubmit={handleCheckTyped} className="field-group">
              {(() => {
                const src = current.context_sentence || current.exact;
                const parts = makeClozeParts(src, current.exact);
                const hasSentenceContext = Boolean(parts.before.trim() || parts.after.trim());
                return (
                  <>
                    {!hasSentenceContext && current.short_gloss && (
                      <div className="muted-text srs-phonetic">
                        释义提示：{current.short_gloss}
                      </div>
                    )}
                    <div className="srs-cloze-sentence">
                      {parts.before}
                      <strong>
                        {flipped ? ` [${parts.blank}] ` : ` [${"_".repeat(Math.max(5, current.exact.length))}] `}
                      </strong>
                      {parts.after}
                    </div>
                  </>
                );
              })()}
              {!flipped && (
                <div className="field-inline">
                  <input
                    autoFocus
                    className="input-ctrl"
                    placeholder="输入空缺的英文词句…"
                    value={typedInput}
                    onChange={(e) => setTypedInput(e.target.value)}
                  />
                  <button type="submit" className="pill-btn primary">
                    核对
                  </button>
                </div>
              )}
              {checkedCorrect !== null && (
                <div className={`diag-box ${checkedCorrect ? "ok" : "err"}`}>
                  {checkedCorrect
                    ? "拼写完全正确！"
                    : `你的输入：${typedInput || "(空)"} · 标准答案：${current.exact}`}
                </div>
              )}
            </form>
          )}

          {studyMode === "dictation" && (
            <form onSubmit={handleCheckTyped} className="field-group">
              <div className="field-inline">
                <button
                  type="button"
                  className="pill-btn primary"
                  onClick={() => speakCurrent(current.exact)}
                >
                  <Volume2 size={14} /> 播放美音词条
                </button>
                {current.context_sentence && (
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => speakCurrent(current.context_sentence)}
                  >
                    <Volume2 size={14} /> 播放整句语境
                  </button>
                )}
              </div>
              {current.short_gloss && (
                <div className="muted-text">中文提示：{current.short_gloss}</div>
              )}
              {!flipped && (
                <div className="field-inline">
                  <input
                    autoFocus
                    className="input-ctrl"
                    placeholder="听音拼写该词条…"
                    value={typedInput}
                    onChange={(e) => setTypedInput(e.target.value)}
                  />
                  <button type="submit" className="pill-btn primary">
                    核对
                  </button>
                </div>
              )}
              {checkedCorrect !== null && (
                <div className={`diag-box ${checkedCorrect ? "ok" : "err"}`}>
                  {checkedCorrect
                    ? `拼写正确：${current.exact}`
                    : `你的输入：${typedInput || "(空)"} · 正确拼写：${current.exact}`}
                </div>
              )}
            </form>
          )}

          {/* Answer / Rating controls */}
          {!flipped ? (
            <button
              type="button"
              className="pill-btn primary"
              onClick={() => setFlipped(true)}
            >
              <Eye size={14} /> 显示释义与解析 (Space)
            </button>
          ) : (
            <div className="srs-answer-box">
              <div>
                <strong>{current.short_gloss || "暂无简明释义"}</strong>
              </div>
              {current.note && <MarkdownView content={current.note} />}

              <div className="srs-rating-grid">
                <button
                  type="button"
                  className="srs-rate-btn"
                  onClick={() => void handleRate(1)}
                >
                  <span>1 忘记</span>
                  <span className="srs-rate-sub">本轮重现</span>
                </button>
                <button
                  type="button"
                  className="srs-rate-btn"
                  onClick={() => void handleRate(2)}
                >
                  <span>2 模糊</span>
                  <span className="srs-rate-sub">1 天后</span>
                </button>
                <button
                  type="button"
                  className="srs-rate-btn"
                  onClick={() => void handleRate(3)}
                >
                  <span>3 认识</span>
                  <span className="srs-rate-sub">
                    {current.interval_days <= 1 ? "1–6 天" : `${Math.round(current.interval_days * current.ease_factor)} 天`}
                  </span>
                </button>
                <button
                  type="button"
                  className="srs-rate-btn"
                  onClick={() => void handleRate(4)}
                >
                  <span>4 掌握</span>
                  <span className="srs-rate-sub">长期记忆</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
