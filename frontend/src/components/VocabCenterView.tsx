import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookText,
  BrainCircuit,
  Download,
  ExternalLink,
  Layers,
  Search,
  Sparkles,
  Star,
  Volume2,
} from "lucide-react";

import { api } from "../api/client";
import { ttsPlayer } from "../engine/ttsPlayer";
import { useReaderStore, type VocabTab } from "../store/readerStore";
import type { AllNotesResponse, SrsMigrationPreview, VocabItem } from "../types/api";
import { getMerriamWebsterUrl } from "../utils/dictionary";
import { normalizeTermKey } from "../utils/textContext";
import { ExportModal } from "./ExportModal";
import { GlobalNav } from "./GlobalNav";
import { MarkdownView } from "./MarkdownView";
import { SettingsModal } from "./SettingsModal";
import { SrsReviewSession } from "./SrsReviewSession";

const MASTERY_LABELS: Record<number, string> = {
  0: "新词",
  1: "初识",
  2: "巩固中",
  3: "已掌握",
};

export function VocabCenterView() {
  const books = useReaderStore((s) => s.books);
  const loadBooks = useReaderStore((s) => s.loadBooks);
  const openBook = useReaderStore((s) => s.openBook);
  const vocabInitialTab = useReaderStore((s) => s.vocabInitialTab);
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const dueReviewCount = useReaderStore((s) => s.dueReviewCount);

  const [tab, setTab] = useState<VocabTab>(vocabInitialTab);
  const [bookFilter, setBookFilter] = useState("");
  const [tagFilter, setTagFilter] = useState("");
  const [masteryFilter, setMasteryFilter] = useState<string>("");
  const [starredOnly, setStarredOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [groupByTerm, setGroupByTerm] = useState(true);
  const [vocabScope, setVocabScope] = useState<"personal" | "all">("personal");
  const [migrationPreview, setMigrationPreview] = useState<SrsMigrationPreview | null>(null);
  const [hideMigrationBanner, setHideMigrationBanner] = useState(false);
  const [adoptingLegacy, setAdoptingLegacy] = useState(false);
  const [sentenceFilter, setSentenceFilter] = useState<"all" | "appreciation" | "syntax">("all");

  const [items, setItems] = useState<VocabItem[]>([]);
  const [notesData, setNotesData] = useState<AllNotesResponse>({
    book_notes: [],
    paragraph_notes: [],
  });
  const [loading, setLoading] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    setTab(vocabInitialTab);
  }, [vocabInitialTab]);

  useEffect(() => {
    if (books.length === 0) void loadBooks();
    api.getSrsMigrationPreview().then(setMigrationPreview).catch(() => undefined);
  }, [books.length, loadBooks]);

  const fetchData = useCallback(async () => {
    if (tab === "review") return;
    setLoading(true);
    try {
      if (tab === "notes") {
        const res = await api.listAllNotes({
          book_id: bookFilter || undefined,
          q: query.trim() || undefined,
        });
        setNotesData(res);
      } else {
        const res = await api.listVocab({
          tab: tab === "sentences" ? "sentences" : "vocab",
          scope: tab === "vocab" ? vocabScope : "all",
          book_id: bookFilter || undefined,
          tag: tagFilter.trim() || undefined,
          mastery: masteryFilter !== "" ? Number(masteryFilter) : undefined,
          starred_only: starredOnly,
          q: query.trim() || undefined,
        });
        setItems(res);
      }
    } finally {
      setLoading(false);
    }
  }, [bookFilter, masteryFilter, query, starredOnly, tab, tagFilter, vocabScope]);

  useEffect(() => {
    const t = window.setTimeout(() => void fetchData(), 160);
    return () => window.clearTimeout(t);
  }, [fetchData]);

  // Multi-context term aggregation for vocab tab
  const groupedTerms = useMemo(() => {
    const map = new Map<string, { term: string; occurrences: VocabItem[] }>();
    for (const item of items) {
      const key = normalizeTermKey(item.exact) || item.exact.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.occurrences.push(item);
      } else {
        map.set(key, { term: item.exact, occurrences: [item] });
      }
    }
    return Array.from(map.values());
  }, [items]);

  const filteredSentenceItems = useMemo(() => {
    if (tab !== "sentences" || sentenceFilter === "all") return items;
    if (sentenceFilter === "appreciation") {
      return items.filter(
        (it) => it.category_key === "rhetoric" || Boolean(it.extra_data?.appreciation)
      );
    }
    return items.filter(
      (it) => it.category_key !== "rhetoric" && !it.extra_data?.appreciation
    );
  }, [items, sentenceFilter, tab]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => (it.tags || []).forEach((t) => set.add(t)));
    return Array.from(set);
  }, [items]);

  const speak = (text: string) => {
    void ttsPlayer.speak({ text, speed: wordSpeed, engine: ttsEngine, loop: false });
  };

  return (
    <>
      <GlobalNav onOpenSettings={() => setSettingsOpen(true)} />

      <main className="vocab-shell">
        <div className="vocab-header">
          <div>
            <h1 className="library-title">生词本、句库与复习中心</h1>
            <p className="library-subtitle">
              同词多语境聚合 · 原文一键回跳 · Anki / CSV / Obsidian 讲义导出 · 轻量 SM-2 记忆曲线
            </p>
          </div>
          <button type="button" className="pill-btn primary" onClick={() => setExportOpen(true)}>
            <Download size={14} /> 多格式导出
          </button>
        </div>

        <div className="vocab-tabs" role="tablist">
          <button
            type="button"
            className={`pill-btn ${tab === "vocab" ? "primary" : ""}`}
            onClick={() => setTab("vocab")}
          >
            <Layers size={13} /> 生词与搭配
          </button>
          <button
            type="button"
            className={`pill-btn ${tab === "sentences" ? "primary" : ""}`}
            onClick={() => setTab("sentences")}
          >
            <Sparkles size={13} /> 长难句与金句
          </button>
          <button
            type="button"
            className={`pill-btn ${tab === "notes" ? "primary" : ""}`}
            onClick={() => setTab("notes")}
          >
            <BookText size={13} /> 读书笔记
          </button>
          <button
            type="button"
            className={`pill-btn ${tab === "review" ? "primary" : ""}`}
            onClick={() => setTab("review")}
          >
            <BrainCircuit size={13} /> 开始复习
            {dueReviewCount > 0 && <span className="badge-count warm">{dueReviewCount}</span>}
          </button>
        </div>

        {tab !== "review" && (
          <div className="vocab-filters">
            <div className="field-inline">
              <Search size={14} />
              <input
                className="input-ctrl compact"
                placeholder="筛选词条、笔记或例句…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>

            <select
              className="select-ctrl compact"
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
            >
              <option value="">全部书目</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>

            {tab !== "notes" && (
              <>
                <select
                  className="select-ctrl compact"
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                >
                  <option value="">全部标签</option>
                  {allTags.map((t) => (
                    <option key={t} value={t}>
                      #{t}
                    </option>
                  ))}
                </select>

                <select
                  className="select-ctrl compact"
                  value={masteryFilter}
                  onChange={(e) => setMasteryFilter(e.target.value)}
                >
                  <option value="">全部掌握度</option>
                  <option value="0">新词 (0)</option>
                  <option value="1">初识 (1)</option>
                  <option value="2">巩固中 (2)</option>
                  <option value="3">已掌握 (3)</option>
                </select>

                <button
                  type="button"
                  className={`pill-btn sm ${starredOnly ? "primary" : ""}`}
                  onClick={() => setStarredOnly((v) => !v)}
                >
                  <Star size={12} /> 仅星标
                </button>

                {tab === "vocab" && (
                  <>
                    <div className="field-inline">
                      <button
                        type="button"
                        className={`pill-btn sm ${vocabScope === "personal" ? "primary" : ""}`}
                        onClick={() => setVocabScope("personal")}
                      >
                        个人复习词库
                      </button>
                      <button
                        type="button"
                        className={`pill-btn sm ${vocabScope === "all" ? "primary" : ""}`}
                        onClick={() => setVocabScope("all")}
                      >
                        全部书内批注词
                      </button>
                    </div>
                    <button
                      type="button"
                      className={`pill-btn sm ${groupByTerm ? "primary" : ""}`}
                      onClick={() => setGroupByTerm((v) => !v)}
                    >
                      同词多语境聚合
                    </button>
                  </>
                )}

                {tab === "sentences" && (
                  <div className="field-inline">
                    <button
                      type="button"
                      className={`pill-btn sm ${sentenceFilter === "all" ? "primary" : ""}`}
                      onClick={() => setSentenceFilter("all")}
                    >
                      全部句库
                    </button>
                    <button
                      type="button"
                      className={`pill-btn sm ${sentenceFilter === "appreciation" ? "primary" : ""}`}
                      onClick={() => setSentenceFilter("appreciation")}
                    >
                      仅看佳句赏析
                    </button>
                    <button
                      type="button"
                      className={`pill-btn sm ${sentenceFilter === "syntax" ? "primary" : ""}`}
                      onClick={() => setSentenceFilter("syntax")}
                    >
                      长难句与伏笔
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === "vocab" && migrationPreview && migrationPreview.untracked_external > 0 && !hideMigrationBanner && (
          <div className="status-banner">
            <span>
              已将书内预制讲解与个人复习分开：个人复习 <strong>{migrationPreview.in_personal_review}</strong> 条，
              未自动加入复习的预制词汇 <strong>{migrationPreview.untracked_external}</strong> 条（阅读时点「加入复习」或切至「全部书内批注词」即可查阅）。
            </span>
            <div className="field-inline">
              <button
                type="button"
                className="pill-btn sm"
                disabled={adoptingLegacy}
                onClick={async () => {
                  setAdoptingLegacy(true);
                  try {
                    await api.adoptLegacySrs({ adopt_all_untracked: true });
                    const updated = await api.getSrsMigrationPreview();
                    setMigrationPreview(updated);
                    void fetchData();
                  } finally {
                    setAdoptingLegacy(false);
                  }
                }}
              >
                {adoptingLegacy ? "迁移中…" : "确认将旧词汇纳入复习"}
              </button>
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => setHideMigrationBanner(true)}
              >
                保持分离
              </button>
            </div>
          </div>
        )}

        {tab === "review" ? (
          <SrsReviewSession bookIdFilter={bookFilter} onReviewCompleted={() => void fetchData()} />
        ) : loading ? (
          <p className="muted-text">加载中…</p>
        ) : tab === "notes" ? (
          <section className="vocab-list">
            {notesData.book_notes.map((bn) => (
              <article key={bn.id} className="vocab-card">
                <div className="vocab-card-head">
                  <div>
                    <div className="vocab-card-term">{bn.title || "未命名读书笔记"}</div>
                    <div className="muted-text">
                      《{bn.book_title}》· {bn.scope === "book" ? "全书" : `第 ${(bn.chapter_index ?? 0) + 1} 章`} · {bn.note_type}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pill-btn sm"
                    onClick={() => void openBook(bn.book_id)}
                  >
                    打开 <ArrowUpRight size={12} />
                  </button>
                </div>
                <MarkdownView content={bn.content} />
              </article>
            ))}

            {notesData.paragraph_notes.map((pn) => (
              <article key={pn.id} className="vocab-card">
                <div className="vocab-card-head">
                  <div>
                    <div className="vocab-card-term">段落批注 · {pn.paragraph_id}</div>
                    <div className="muted-text">《{pn.book_title}》</div>
                  </div>
                  <button
                    type="button"
                    className="pill-btn sm"
                    onClick={() =>
                      void openBook(pn.book_id, {
                        paragraphId: pn.paragraph_id,
                        chapterIndex: pn.chapter_index,
                      })
                    }
                  >
                    回原文 <ArrowUpRight size={12} />
                  </button>
                </div>
                {pn.summary_zh && <strong>{pn.summary_zh}</strong>}
                {pn.note && <MarkdownView content={pn.note} />}
              </article>
            ))}

            {notesData.book_notes.length === 0 && notesData.paragraph_notes.length === 0 && (
              <div className="empty-state-card">暂无段落批注或章节/全书读书笔记。</div>
            )}
          </section>
        ) : (tab === "sentences" ? filteredSentenceItems : items).length === 0 ? (
          <div className="empty-state-card">当前筛选条件下暂无条目。</div>
        ) : tab === "vocab" && groupByTerm ? (
          <section className="vocab-list">
            {groupedTerms.map((group) => {
              const primary = group.occurrences[0];
              return (
                <article key={primary.id} className="vocab-card">
                  <div className="vocab-card-head">
                    <div>
                      <div className="vocab-card-term">{group.term}</div>
                      {primary.extra_data?.phonetic && (
                        <div className="editorial-phonetic">{primary.extra_data.phonetic}</div>
                      )}
                    </div>
                    <div className="field-inline">
                      <span className={`mastery-dot level-${primary.mastery_level}`}>
                        {MASTERY_LABELS[primary.mastery_level] || "新词"}
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => speak(group.term)}
                        title="美音发音"
                      >
                        <Volume2 size={14} />
                      </button>
                      <a
                        className="icon-btn"
                        href={getMerriamWebsterUrl(group.term)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Merriam-Webster"
                      >
                        <ExternalLink size={14} />
                      </a>
                    </div>
                  </div>

                  <div>{primary.short_gloss}</div>
                  {primary.note && <MarkdownView content={primary.note} />}

                  <div className="field-group">
                    <span className="field-label">全库语境原句 ({group.occurrences.length})</span>
                    {group.occurrences.map((occ) => (
                      <div key={occ.id} className="vocab-context-quote">
                        <div>{occ.context_sentence || occ.exact}</div>
                        <div className="inspector-section-header">
                          <span className="muted-text">
                            《{occ.book_title}》· {occ.paragraph_id}
                          </span>
                          <button
                            type="button"
                            className="pill-btn sm ghost"
                            onClick={() =>
                              void openBook(occ.book_id, {
                                annotationId: occ.id,
                                cfi: occ.cfi,
                                paragraphId: occ.paragraph_id,
                                chapterIndex: occ.chapter_index,
                              })
                            }
                          >
                            回跳原文 <ArrowUpRight size={11} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          <section className="vocab-list">
            {(tab === "sentences" ? filteredSentenceItems : items).map((item) => {
              const app = item.extra_data?.appreciation;
              return (
                <article key={item.id} className="vocab-card">
                  <div className="vocab-card-head">
                    <div>
                      <div className="vocab-card-term">{item.exact}</div>
                      <div className="muted-text">
                        《{item.book_title}》· {item.paragraph_id}
                      </div>
                    </div>
                    <div className="field-inline">
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => speak(item.exact)}
                        title="朗读"
                      >
                        <Volume2 size={14} />
                      </button>
                      <button
                        type="button"
                        className="pill-btn sm"
                        onClick={() =>
                          void openBook(item.book_id, {
                            annotationId: item.id,
                            cfi: item.cfi,
                            paragraphId: item.paragraph_id,
                            chapterIndex: item.chapter_index,
                          })
                        }
                      >
                        回原文 <ArrowUpRight size={11} />
                      </button>
                    </div>
                  </div>

                  {app?.craft_tags && app.craft_tags.length > 0 && (
                    <div className="craft-tags-row">
                      {app.craft_tags.map((tag) => (
                        <span key={tag} className="craft-tag-chip">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}

                  {app?.plain_rewrite ? (
                    <div className="craft-compare-box">
                      <div className="craft-compare-row craft-compare-plain">
                        <span className="craft-compare-label">平淡写法</span>
                        <span className="craft-compare-text">{app.plain_rewrite}</span>
                      </div>
                      <div className="craft-compare-row craft-compare-original">
                        <span className="craft-compare-label">作者原句</span>
                        <span className="craft-compare-text">{item.exact}</span>
                      </div>
                    </div>
                  ) : (
                    item.context_sentence && (
                      <div className="vocab-context-quote">{item.context_sentence}</div>
                    )
                  )}

                  {item.short_gloss && <div>{item.short_gloss}</div>}
                  {app?.why_it_works ? (
                    <MarkdownView content={app.why_it_works} />
                  ) : (
                    item.note && <MarkdownView content={item.note} />
                  )}
                  {app?.takeaway && (
                    <div className="muted-text">可借鉴笔法：{app.takeaway}</div>
                  )}
                </article>
              );
            })}
          </section>
        )}
      </main>

      <ExportModal
        open={exportOpen}
        books={books}
        initialBookId={bookFilter}
        onClose={() => setExportOpen(false)}
      />

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
