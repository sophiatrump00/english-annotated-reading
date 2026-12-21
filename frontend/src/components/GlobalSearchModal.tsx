import { useEffect, useState } from "react";
import { BookOpen, Search, Star, X } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import type { SearchHit } from "../types/api";

export function GlobalSearchModal() {
  const open = useReaderStore((s) => s.commandPaletteOpen);
  const setOpen = useReaderStore((s) => s.setCommandPaletteOpen);
  const books = useReaderStore((s) => s.books);
  const activeBook = useReaderStore((s) => s.activeBook);
  const openBook = useReaderStore((s) => s.openBook);
  const requestJump = useReaderStore((s) => s.requestJump);

  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.searchAnnotations(trimmed);
        setHits(res);
      } catch {
        setHits([]);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!open) return null;

  const qLower = query.trim().toLowerCase();
  const matchedBooks = qLower
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(qLower) ||
          b.author.toLowerCase().includes(qLower)
      )
    : books.slice(0, 5);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="cmd-dialog" role="dialog" aria-modal="true" aria-label="全局搜索">
        <div className="cmd-input-row">
          <Search size={16} />
          <input
            autoFocus
            className="cmd-input"
            placeholder="搜索书目、生词、搭配、笔记或译文…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
            }}
          />
          <kbd className="kbd-chip">ESC</kbd>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="关闭搜索">
            <X size={15} />
          </button>
        </div>

        <div className="cmd-results">
          {matchedBooks.length > 0 && (
            <>
              <div className="cmd-section-title">书目</div>
              {matchedBooks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="cmd-item"
                  onClick={() => {
                    setOpen(false);
                    void openBook(b.id);
                  }}
                >
                  <div className="cmd-item-main">
                    <div className="cmd-item-title">{b.title}</div>
                    <div className="cmd-item-sub">
                      {b.author || "Unknown"} · 注释 {b.annotation_count} · 生词 {b.vocab_count}
                    </div>
                  </div>
                  <BookOpen size={14} />
                </button>
              ))}
            </>
          )}

          {query.trim() && (
            <>
              <div className="cmd-section-title">
                {loading ? "正在检索标注…" : `跨书标注匹配 (${hits.length})`}
              </div>
              {hits.map((hit) => (
                <button
                  key={hit.annotation_id}
                  type="button"
                  className="cmd-item"
                  onClick={() => {
                    setOpen(false);
                    if (activeBook && activeBook.id === hit.book_id) {
                      requestJump({
                        annotationId: hit.annotation_id,
                        paragraphId: hit.paragraph_id,
                        chapterIndex: hit.chapter_index,
                        exact: hit.exact,
                      });
                    } else {
                      void openBook(hit.book_id, {
                        annotationId: hit.annotation_id,
                        paragraphId: hit.paragraph_id,
                        chapterIndex: hit.chapter_index,
                        exact: hit.exact,
                      });
                    }
                  }}
                >
                  <div className="cmd-item-main">
                    <div className="cmd-item-title">
                      {hit.exact}
                      {hit.starred && <Star size={12} />}
                    </div>
                    <div className="cmd-item-sub">
                      {hit.short_gloss || hit.note} · 《{hit.book_title}》
                    </div>
                  </div>
                  <span className="kbd-chip">{hit.paragraph_id || `Ch ${hit.chapter_index + 1}`}</span>
                </button>
              ))}
              {!loading && hits.length === 0 && matchedBooks.length === 0 && (
                <div className="muted-text">未找到匹配结果</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
