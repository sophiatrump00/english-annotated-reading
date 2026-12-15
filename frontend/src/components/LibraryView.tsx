import { useEffect, useState } from "react";
import { BookOpen, Download, Globe, Search, Settings, Sparkles, Trash2, Upload } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import type { GenerationMode, SearchHit } from "../types/api";
import { SettingsModal } from "./SettingsModal";

export function LibraryView() {
  const books = useReaderStore((s) => s.books);
  const loadingBooks = useReaderStore((s) => s.loadingBooks);
  const loadBooks = useReaderStore((s) => s.loadBooks);
  const openBook = useReaderStore((s) => s.openBook);
  const setTtsState = useReaderStore((s) => s.setTtsState);

  const [file, setFile] = useState<File | null>(null);
  const [uploadMode, setUploadMode] = useState<GenerationMode>("article");
  const [pdfEngine, setPdfEngine] = useState("pymupdf4llm");
  const [urlInput, setUrlInput] = useState("");
  const [urlMode, setUrlMode] = useState<GenerationMode>("article");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);

  useEffect(() => {
    loadBooks();
    api
      .getSettings()
      .then((s) => {
        setUploadMode(s.default_generation_mode);
        setUrlMode(s.default_generation_mode);
        setPdfEngine(s.pdf_engine);
        if (s.tts_default_engine === "edge" || s.tts_default_engine === "gemini" || s.tts_default_engine === "openai" || s.tts_default_engine === "browser") {
          setTtsState({ ttsEngine: s.tts_default_engine });
        }
      })
      .catch(() => undefined);
  }, [loadBooks, setTtsState]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setMessage("正在转换 EPUB3 并执行预生成与本地锚点校验…");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("generation_mode", uploadMode);
      fd.append("pdf_engine", pdfEngine);
      fd.append("auto_generate", "true");
      const res = await api.uploadBook(fd);
      await loadBooks();
      setFile(null);
      setMessage(`已入库《${res.book.title}》，可直接点击阅读。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "上传处理失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    setMessage("正在抓取网页正文并生成精读注释…");
    try {
      const res = await api.createFromUrl({
        url: urlInput.trim(),
        generation_mode: urlMode,
        auto_generate: true,
      });
      await loadBooks();
      setUrlInput("");
      setMessage(`已抓取《${res.book.title}》并入库。`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "网页抓取失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSeedSamples = async () => {
    setBusy(true);
    setMessage("正在导入内置双体裁测试样例…");
    try {
      const res = await api.seedSamples();
      await loadBooks();
      setMessage(res.seeded_count > 0 ? `成功导入 ${res.seeded_count} 份测试样例。` : "内置样例已在书架中。");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "导入样例失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    const hits = await api.searchAnnotations(searchQuery.trim());
    setSearchHits(hits);
  };

  return (
    <div className="library-shell">
      <header className="library-header">
        <div>
          <h1 className="library-title">英语沉浸与精读系统</h1>
          <p className="library-subtitle">
            PostgreSQL 实时同步 · foliate-js 排版与 SVG 连线 · 四套护眼主题 · 服务端美音缓存
          </p>
        </div>
        <div className="library-actions-row">
          <button type="button" className="pill-btn primary" disabled={busy} onClick={handleSeedSamples}>
            <Sparkles size={14} /> 加载内置样例
          </button>
          <button type="button" className="pill-btn" onClick={() => setSettingsOpen(true)}>
            <Settings size={14} /> 系统设置
          </button>
          <a className="pill-btn" href="/api/export/all.ann.json" download="library-backup.ann.json">
            <Download size={14} /> 全库 .ann.json 备份
          </a>
          <a className="pill-btn" href="/api/export/review.md" download="starred-review.md">
            ☆ 导出回顾 Markdown
          </a>
        </div>
      </header>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onApplied={(saved) => {
          setUploadMode(saved.default_generation_mode);
          setUrlMode(saved.default_generation_mode);
          setPdfEngine(saved.pdf_engine);
        }}
      />

      <section className="ingest-grid">
        <form className="panel-card" onSubmit={handleUpload}>
          <h3>
            <Upload size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
            上传文稿（TXT / Markdown / PDF / EPUB）
          </h3>
          <div className="form-row">
            <input
              type="file"
              accept=".txt,.md,.markdown,.pdf,.epub"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              style={{ fontSize: 12.5, maxWidth: "100%" }}
            />
          </div>
          <div className="form-row">
            <select
              className="select-ctrl"
              value={uploadMode}
              onChange={(e) => setUploadMode(e.target.value as GenerationMode)}
            >
              <option value="article">外刊精读模式</option>
              <option value="novel">小说沉浸模式</option>
            </select>
            <select
              className="select-ctrl"
              value={pdfEngine}
              onChange={(e) => setPdfEngine(e.target.value)}
              title="PDF 提取引擎"
            >
              <option value="pymupdf4llm">PDF: pymupdf4llm (快)</option>
              <option value="docling">PDF: docling (深度)</option>
            </select>
            <button type="submit" className="pill-btn primary" disabled={busy || !file}>
              转换并入库
            </button>
          </div>
        </form>

        <form className="panel-card" onSubmit={handleFromUrl}>
          <h3>
            <Globe size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
            粘贴外刊 / 博客 URL
          </h3>
          <div className="form-row">
            <input
              type="url"
              className="input-ctrl grow"
              placeholder="https://..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
          </div>
          <div className="form-row">
            <select
              className="select-ctrl"
              value={urlMode}
              onChange={(e) => setUrlMode(e.target.value as GenerationMode)}
            >
              <option value="article">外刊精读模式</option>
              <option value="novel">小说沉浸模式</option>
            </select>
            <button type="submit" className="pill-btn primary" disabled={busy || !urlInput.trim()}>
              抓取并预生成
            </button>
          </div>
        </form>
      </section>

      {message && (
        <div className="panel-card" style={{ marginBottom: 18, fontSize: 13, borderColor: "var(--accent)" }}>
          {message}
        </div>
      )}

      {/* 跨书检索 */}
      <form className="form-row" style={{ marginBottom: 18 }} onSubmit={handleSearch}>
        <input
          className="input-ctrl grow"
          placeholder="跨书检索词汇、搭配、笔记或译文…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
        <button type="submit" className="pill-btn">
          <Search size={14} /> 检索
        </button>
        {searchHits.length > 0 && (
          <button type="button" className="pill-btn" onClick={() => setSearchHits([])}>
            清空结果
          </button>
        )}
      </form>

      {searchHits.length > 0 && (
        <div className="panel-card" style={{ marginBottom: 20 }}>
          <h3>跨书检索结果 ({searchHits.length})</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {searchHits.map((hit) => (
              <div
                key={hit.annotation_id}
                onClick={() => openBook(hit.book_id)}
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "var(--surface-elevated)",
                  border: "1px solid var(--border)",
                  cursor: "pointer",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 600 }}>
                  <span>{hit.exact}</span>
                  <span style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                    《{hit.book_title}》· {hit.paragraph_id}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>{hit.short_gloss || hit.note}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 书架列表 */}
      {loadingBooks ? (
        <p style={{ color: "var(--ink-muted)" }}>正在加载书架…</p>
      ) : books.length === 0 ? (
        <div className="panel-card" style={{ textAlign: "center", padding: "36px 20px" }}>
          <p style={{ margin: "0 0 12px", color: "var(--ink-muted)" }}>
            书架暂无内容。可点击右上角「加载内置样例」或上传 TXT / MD / PDF / EPUB 开始阅读。
          </p>
          <button type="button" className="pill-btn primary" onClick={handleSeedSamples}>
            立即加载小说 &amp; 外刊样例
          </button>
        </div>
      ) : (
        <section className="books-grid">
          {books.map((b) => (
            <div key={b.id} className="book-card">
              <div>
                <div className="book-badge-row">
                  <span className="book-tag">
                    {b.generation_mode === "novel" ? "小说模式" : "外刊精读"} · {b.source_type.toUpperCase()}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteBook(b.id);
                      await loadBooks();
                    }}
                    style={{ border: "none", background: "transparent", color: "var(--ink-muted)", cursor: "pointer" }}
                    title="删除本书"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <h2 className="book-title">{b.title}</h2>
                <div className="book-meta">{b.author || "Unknown Author"}</div>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div className="book-stats">
                  <span>注释 {b.annotation_count}</span>
                  <span>连线 {b.link_count}</span>
                  <span>☆ {b.starred_count}</span>
                </div>
                <button type="button" className="pill-btn primary" onClick={() => openBook(b.id)}>
                  <BookOpen size={13} /> 打开阅读
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
