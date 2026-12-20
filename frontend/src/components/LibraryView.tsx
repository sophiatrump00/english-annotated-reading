import { useEffect, useState } from "react";
import {
  BookOpen,
  Download,
  GitBranch,
  Layers,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import type { Book, GenerationMode } from "../types/api";
import { CatalogControl } from "./CatalogControl";
import { AnnImportModal } from "./AnnImportModal";
import { ExportModal } from "./ExportModal";
import { GlobalNav } from "./GlobalNav";
import { ImportModal } from "./ImportModal";
import { SettingsModal } from "./SettingsModal";

export function LibraryView() {
  const books = useReaderStore((s) => s.books);
  const loadingBooks = useReaderStore((s) => s.loadingBooks);
  const loadBooks = useReaderStore((s) => s.loadBooks);
  const openBook = useReaderStore((s) => s.openBook);
  const refreshDueCount = useReaderStore((s) => s.refreshDueCount);
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const setGeminiPromptTemplate = useReaderStore((s) => s.setGeminiPromptTemplate);

  const [defaultMode, setDefaultMode] = useState<GenerationMode>("article");
  const [pdfEngine, setPdfEngine] = useState("pymupdf4llm");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportBookId, setExportBookId] = useState<string | null>(null);
  const [annImportBook, setAnnImportBook] = useState<Book | null>(null);

  useEffect(() => {
    void loadBooks();
    void refreshDueCount();
    api
      .getSettings()
      .then((s) => {
        setDefaultMode(s.default_generation_mode);
        setPdfEngine(s.pdf_engine);
        if (s.gemini_prompt_template) {
          setGeminiPromptTemplate(s.gemini_prompt_template);
        }
        if (
          s.tts_default_engine === "edge" ||
          s.tts_default_engine === "gemini" ||
          s.tts_default_engine === "openai" ||
          s.tts_default_engine === "browser"
        ) {
          setTtsState({ ttsEngine: s.tts_default_engine });
        }
      })
      .catch(() => undefined);
  }, [loadBooks, refreshDueCount, setGeminiPromptTemplate, setTtsState]);

  const handleSeedSamples = async () => {
    setBusy(true);
    setMessage("正在导入内置双体裁测试样例…");
    try {
      const res = await api.seedSamples();
      await loadBooks();
      await refreshDueCount();
      setMessage(res.seeded_count > 0 ? `成功导入 ${res.seeded_count} 份测试样例。` : "内置样例已在书架中。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "导入样例失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <GlobalNav
        onOpenImport={() => setImportOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className="library-shell">
        <div className="library-hero">
          <div>
            <h1 className="library-title">英语精读工作台</h1>
            <p className="library-subtitle">
              四层精读笔记 · 词句联动解析 · 美音逐词跟读 · SM-2 语境间隔复习
            </p>
          </div>
          <div className="library-toolbar">
            <CatalogControl onUpload={() => setImportOpen(true)} />
            <button
              type="button"
              className="pill-btn"
              disabled={busy}
              onClick={handleSeedSamples}
            >
              <Sparkles size={13} /> 加载内置样例
            </button>
            <button
              type="button"
              className="pill-btn"
              onClick={() => setExportBookId("")}
            >
              <Download size={13} /> 导出与备份
            </button>
          </div>
        </div>

        {message && (
          <div className="status-banner">
            <span>{message}</span>
            <button type="button" className="icon-btn" onClick={() => setMessage("")} aria-label="关闭提示">
              <X size={14} />
            </button>
          </div>
        )}

        {loadingBooks ? (
          <p className="muted-text">正在加载书架…</p>
        ) : books.length === 0 ? (
          <div className="empty-state-card">
            <p>书架暂无文稿。可从「书目同步」选择项目中的书，也可以上传文件、粘贴英文正文或加载样例。</p>
            <div className="field-inline">
              <button type="button" className="pill-btn primary" onClick={handleSeedSamples} disabled={busy}>
                <Sparkles size={14} /> 立即加载小说 &amp; 外刊样例
              </button>
              <button type="button" className="pill-btn" onClick={() => setImportOpen(true)}>
                粘贴或上传文稿
              </button>
            </div>
          </div>
        ) : (
          <section className="books-grid">
            {books.map((b) => {
              const progressPct = Math.round((b.reading_progress?.fraction ?? 0) * 100);
              const masteryPct = b.vocab_count > 0 ? Math.round((b.mastered_count / b.vocab_count) * 100) : 0;

              return (
                <article key={b.id} className="book-card">
                  <div>
                    <div className="book-badge-row">
                      <span className="book-tag">
                        {b.generation_mode === "novel" ? "小说" : "外刊"} · {b.source_type.toUpperCase()}
                      </span>
                      <div className="book-card-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setAnnImportBook(b)}
                          title="合并外部 .ann.json 标注包"
                          aria-label="合并外部标注包"
                        >
                          <Upload size={14} strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setExportBookId(b.id)}
                          title="导出本书讲义或卡片"
                          aria-label="导出本书"
                        >
                          <Download size={14} strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={async () => {
                            if (!window.confirm(`删除《${b.title}》及其本机批注和阅读进度？此操作无法撤销。`)) return;
                            await api.deleteBook(b.id);
                            await loadBooks();
                            await refreshDueCount();
                          }}
                          title="删除本书"
                          aria-label="删除本书"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <h2 className="book-title">{b.title}</h2>
                    <div className="book-meta">{b.author || "Unknown Author"}</div>

                    <div className="book-progress-track" title={`阅读进度 ${progressPct}%`}>
                      <div className="book-progress-fill" style={{ width: `${Math.max(4, progressPct)}%` }} />
                    </div>
                  </div>

                  <div className="book-footer">
                    <div className="book-stats">
                      <span className="book-stat-item" title="阅读进度">
                        {progressPct}%
                      </span>
                      <span className="book-stat-item" title="生词与搭配数">
                        <Layers size={12} /> {b.vocab_count} 词 ({masteryPct}% 掌握)
                      </span>
                      <span className="book-stat-item" title="语义连线">
                        <GitBranch size={12} /> {b.link_count}
                      </span>
                      <span className="book-stat-item" title="星标回顾">
                        <Star size={12} /> {b.starred_count}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="pill-btn primary sm"
                      onClick={() => void openBook(b.id)}
                    >
                      <BookOpen size={12} /> 阅读
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </main>

      <ImportModal
        open={importOpen}
        defaultMode={defaultMode}
        defaultPdfEngine={pdfEngine}
        onClose={() => setImportOpen(false)}
        onImported={async (title, summary) => {
          await loadBooks();
          await refreshDueCount();
          setMessage(`《${title}》${summary || "已入库，可点击「阅读」开始精读。"}`);
        }}
      />

      <AnnImportModal
        open={annImportBook !== null}
        bookId={annImportBook?.id || ""}
        bookTitle={annImportBook?.title || ""}
        onClose={() => setAnnImportBook(null)}
        onMerged={async (stats) => {
          await loadBooks();
          await refreshDueCount();
          const ver = stats.verification;
          const verMsg =
            ver && !ver.skipped
              ? ` · 锚点通过 ${ver.verified_count ?? 0}/${ver.total_raw ?? 0}`
              : "";
          setMessage(
            `《${annImportBook?.title ?? ""}》合并完成：新增 ${stats.inserted_annotations}，保留 ${stats.preserved_annotations}${verMsg}`
          );
        }}
      />

      <ExportModal
        open={exportBookId !== null}
        books={books}
        initialBookId={exportBookId || ""}
        onClose={() => setExportBookId(null)}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onApplied={(saved) => {
          setDefaultMode(saved.default_generation_mode);
          setPdfEngine(saved.pdf_engine);
        }}
      />
    </>
  );
}
