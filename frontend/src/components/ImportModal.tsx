import { useRef, useState } from "react";
import { FileText, Globe, Upload, X } from "lucide-react";

import { api } from "../api/client";
import type { GenerationMode, MergeStats } from "../types/api";

interface ImportModalProps {
  open: boolean;
  defaultMode: GenerationMode;
  defaultPdfEngine: string;
  onClose: () => void;
  onImported: (bookTitle: string, summary?: string) => Promise<void>;
}

function formatImportSummary(stats?: MergeStats): string {
  if (!stats) return "已入库，可点击「阅读」开始精读。";
  const ver = stats.verification;
  if (ver && !ver.skipped && (ver.total_raw ?? 0) > 0) {
    return `已入库并合并外部标注 +${stats.inserted_annotations}（锚点通过 ${ver.verified_count ?? 0}/${ver.total_raw}，自动纠偏 ${ver.corrected_count ?? 0}，丢弃 ${ver.dropped_count ?? 0}）。`;
  }
  if ((stats.inserted_annotations ?? 0) > 0) {
    return `已入库并自动生成 ${stats.inserted_annotations} 条标注。`;
  }
  return "纯文本已入库，可随时合并外部 .ann.json 标注包。";
}

export function ImportModal({
  open,
  defaultMode,
  defaultPdfEngine,
  onClose,
  onImported,
}: ImportModalProps) {
  const [tab, setTab] = useState<"file" | "url" | "text">("file");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [autoGenerate, setAutoGenerate] = useState(false);

  // File tab
  const [file, setFile] = useState<File | null>(null);
  const [annFile, setAnnFile] = useState<File | null>(null);
  const annInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadMode, setUploadMode] = useState<GenerationMode>(defaultMode);
  const [pdfEngine, setPdfEngine] = useState(defaultPdfEngine);

  // URL tab
  const [urlInput, setUrlInput] = useState("");
  const [urlTitle, setUrlTitle] = useState("");
  const [urlMode, setUrlMode] = useState<GenerationMode>(defaultMode);

  // Paste text tab
  const [textTitle, setTextTitle] = useState("");
  const [textAuthor, setTextAuthor] = useState("");
  const [textBody, setTextBody] = useState("");
  const [textMode, setTextMode] = useState<GenerationMode>(defaultMode);

  if (!open) return null;

  const clearAnnFile = () => {
    setAnnFile(null);
    if (annInputRef.current) {
      annInputRef.current.value = "";
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("generation_mode", uploadMode);
      fd.append("pdf_engine", pdfEngine);
      fd.append("auto_generate", annFile ? "false" : String(autoGenerate));
      if (annFile) {
        fd.append("ann_file", annFile);
      }
      const res = await api.uploadBook(fd);
      setFile(null);
      clearAnnFile();
      await onImported(res.book.title, formatImportSummary(res.generation));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传处理失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFromUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.createFromUrl({
        url: urlInput.trim(),
        title: urlTitle.trim() || undefined,
        generation_mode: urlMode,
        auto_generate: autoGenerate,
      });
      setUrlInput("");
      setUrlTitle("");
      await onImported(res.book.title, formatImportSummary(res.generation));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "网页抓取失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFromText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textBody.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.createFromText({
        title: textTitle.trim() || "Untitled Reading",
        author: textAuthor.trim(),
        text: textBody.trim(),
        generation_mode: textMode,
        auto_generate: autoGenerate,
      });
      setTextTitle("");
      setTextAuthor("");
      setTextBody("");
      await onImported(res.book.title, formatImportSummary(res.generation));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建文稿失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-label="导入文稿">
        <div className="modal-header">
          <div className="modal-title">
            <Upload size={16} />
            <span>导入英文文稿</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`pill-btn sm ${tab === "file" ? "primary" : ""}`}
            onClick={() => { setTab("file"); setError(""); }}
          >
            <Upload size={12} /> 上传文件
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "url" ? "primary" : ""}`}
            onClick={() => { setTab("url"); setError(""); }}
          >
            <Globe size={12} /> 抓取网页 URL
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "text" ? "primary" : ""}`}
            onClick={() => { setTab("text"); setError(""); }}
          >
            <FileText size={12} /> 粘贴纯文本新建
          </button>
        </div>

        {tab === "file" && (
          <form onSubmit={handleUpload}>
            <div className="modal-body">
              <div className="field-group">
                <label className="field-label">支持 TXT / Markdown / PDF / EPUB</label>
                <input
                  type="file"
                  className="input-ctrl"
                  accept=".txt,.md,.markdown,.pdf,.epub"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </div>
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">阅读体裁模式</label>
                  <select
                    className="select-ctrl"
                    value={uploadMode}
                    onChange={(e) => setUploadMode(e.target.value as GenerationMode)}
                  >
                    <option value="article">外刊精读模式</option>
                    <option value="novel">小说沉浸模式</option>
                  </select>
                </div>
                <div className="field-group">
                  <label className="field-label">PDF 解析引擎</label>
                  <select
                    className="select-ctrl"
                    value={pdfEngine}
                    onChange={(e) => setPdfEngine(e.target.value)}
                  >
                    <option value="pymupdf4llm">pymupdf4llm (极速)</option>
                    <option value="docling">docling (深度版面)</option>
                  </select>
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">可选：同步附带本地生成的 .ann.json 标注包</label>
                <div className="field-inline nowrap">
                  <input
                    ref={annInputRef}
                    type="file"
                    className="input-ctrl"
                    accept=".json,.ann.json"
                    onChange={(e) => setAnnFile(e.target.files?.[0] || null)}
                  />
                  {annFile && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={clearAnnFile}
                      title="移除 .ann.json"
                      aria-label="移除 .ann.json"
                    >
                      <X size={14} strokeWidth={1.75} />
                    </button>
                  )}
                </div>
                {annFile ? (
                  <span className="muted-text">
                    已附带外部标注包：入库时将跳过内置生成并直接进行锚点校验与合并。
                  </span>
                ) : (
                  <>
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={autoGenerate}
                        onChange={(e) => setAutoGenerate(e.target.checked)}
                      />
                      <span>入库时使用内置引擎自动生成标注</span>
                    </label>
                    <span className="muted-text">
                      默认关闭：适合先入库干净原书，再合并本地生成的 .ann.json（未配置 API Key 时也可避免 Mock 占位标注）。
                    </span>
                  </>
                )}
              </div>
              {error && <div className="diag-box err">{error}</div>}
            </div>
            <div className="modal-footer">
              <span className="muted-text">自动转为规范 EPUB3 并持久化至 PostgreSQL</span>
              <div className="field-inline">
                <button type="button" className="pill-btn" onClick={onClose} disabled={busy}>
                  取消
                </button>
                <button type="submit" className="pill-btn primary" disabled={busy || !file}>
                  {busy ? "正在转换入库…" : "转换并入库"}
                </button>
              </div>
            </div>
          </form>
        )}

        {tab === "url" && (
          <form onSubmit={handleFromUrl}>
            <div className="modal-body">
              <div className="field-group">
                <label className="field-label">外刊 / 博客文章 URL</label>
                <input
                  type="url"
                  className="input-ctrl"
                  placeholder="https://..."
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  required
                />
              </div>
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">自定义标题（可选）</label>
                  <input
                    className="input-ctrl"
                    placeholder="留空则自动提取网页标题"
                    value={urlTitle}
                    onChange={(e) => setUrlTitle(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">阅读体裁模式</label>
                  <select
                    className="select-ctrl"
                    value={urlMode}
                    onChange={(e) => setUrlMode(e.target.value as GenerationMode)}
                  >
                    <option value="article">外刊精读模式</option>
                    <option value="novel">小说沉浸模式</option>
                  </select>
                </div>
              </div>
              <div className="field-group">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={autoGenerate}
                    onChange={(e) => setAutoGenerate(e.target.checked)}
                  />
                  <span>入库时使用内置引擎自动生成标注</span>
                </label>
              </div>
              {error && <div className="diag-box err">{error}</div>}
            </div>
            <div className="modal-footer">
              <span className="muted-text">使用 Trafilatura 提取纯净正文并排版</span>
              <div className="field-inline">
                <button type="button" className="pill-btn" onClick={onClose} disabled={busy}>
                  取消
                </button>
                <button type="submit" className="pill-btn primary" disabled={busy || !urlInput.trim()}>
                  {busy ? "正在抓取排版…" : "抓取并入库"}
                </button>
              </div>
            </div>
          </form>
        )}

        {tab === "text" && (
          <form onSubmit={handleFromText}>
            <div className="modal-body">
              <div className="field-row-2">
                <div className="field-group">
                  <label className="field-label">文章标题</label>
                  <input
                    className="input-ctrl"
                    placeholder="例如：The Quiet Logic of Urban Trees"
                    value={textTitle}
                    onChange={(e) => setTextTitle(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label">作者 / 来源（可选）</label>
                  <input
                    className="input-ctrl"
                    placeholder="例如：The Economist"
                    value={textAuthor}
                    onChange={(e) => setTextAuthor(e.target.value)}
                  />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label">体裁模式</label>
                <select
                  className="select-ctrl"
                  value={textMode}
                  onChange={(e) => setTextMode(e.target.value as GenerationMode)}
                >
                  <option value="article">外刊精读模式</option>
                  <option value="novel">小说沉浸模式</option>
                </select>
              </div>
              <div className="field-group">
                <label className="field-label">英文正文（支持 Markdown 标题分章 `# Chapter 1`）</label>
                <textarea
                  className="textarea-ctrl"
                  rows={8}
                  placeholder="直接粘贴英文文章、新闻或短篇小说内容…"
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={autoGenerate}
                    onChange={(e) => setAutoGenerate(e.target.checked)}
                  />
                  <span>入库时使用内置引擎自动生成标注</span>
                </label>
              </div>
              {error && <div className="diag-box err">{error}</div>}
            </div>
            <div className="modal-footer">
              <span className="muted-text">自动按段落分配稳定锚点并编译为 EPUB3</span>
              <div className="field-inline">
                <button type="button" className="pill-btn" onClick={onClose} disabled={busy}>
                  取消
                </button>
                <button type="submit" className="pill-btn primary" disabled={busy || !textBody.trim()}>
                  {busy ? "正在生成文稿…" : "创建并入库"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
