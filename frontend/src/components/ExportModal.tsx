import { useState } from "react";
import { Download, FileSpreadsheet, FileText, Layers, X } from "lucide-react";

import type { Book } from "../types/api";

interface ExportModalProps {
  open: boolean;
  books: Book[];
  initialBookId?: string;
  onClose: () => void;
}

export function ExportModal({ open, books, initialBookId = "", onClose }: ExportModalProps) {
  const [bookId, setBookId] = useState(initialBookId);
  const [starredOnly, setStarredOnly] = useState(false);

  if (!open) return null;

  const qs = (extra: Record<string, string>) => {
    const sp = new URLSearchParams(extra);
    if (bookId) sp.set("book_id", bookId);
    if (starredOnly) sp.set("starred_only", "true");
    const str = sp.toString();
    return str ? `?${str}` : "";
  };

  const selectedBook = books.find((b) => b.id === bookId);
  const baseName = selectedBook ? selectedBook.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") : "library";

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-label="多格式导出中心">
        <div className="modal-header">
          <div className="modal-title">
            <Download size={16} />
            <span>多格式导出与备份</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="field-row-2">
            <div className="field-group">
              <label className="field-label">导出范围</label>
              <select
                className="select-ctrl"
                value={bookId}
                onChange={(e) => setBookId(e.target.value)}
              >
                <option value="">全部书目（全库汇总）</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">筛选过滤</label>
              <label className="field-inline">
                <input
                  type="checkbox"
                  checked={starredOnly}
                  onChange={(e) => setStarredOnly(e.target.checked)}
                />
                <span>仅导出星标收藏条目</span>
              </label>
            </div>
          </div>

          <div className="panel-card">
            <div className="field-group">
              <strong>1. Anki 记忆卡片（含 Cloze 语境挖空）</strong>
              <span className="muted-text">
                包含词条、音标、简明释义、原句、Cloze 挖空句、译文、仿写例句与标签。
              </span>
              <div className="field-inline">
                <a
                  className="pill-btn primary sm"
                  href={`/api/export/anki${qs({ format: "tsv" })}`}
                  download={`${baseName}-anki.tsv`}
                >
                  <Layers size={12} /> 导出 Anki .tsv
                </a>
                <a
                  className="pill-btn sm"
                  href={`/api/export/anki${qs({ format: "csv" })}`}
                  download={`${baseName}-anki.csv`}
                >
                  <FileSpreadsheet size={12} /> 导出 Anki .csv
                </a>
              </div>
            </div>
          </div>

          <div className="panel-card">
            <div className="field-group">
              <strong>2. 通用表格与纯词表（Excel / 欧路 / 墨墨 / Quizlet）</strong>
              <span className="muted-text">
                UTF-8 BOM 编码防止 Excel 中文乱码；纯词表可用于词库快速批量导入。
              </span>
              <div className="field-inline">
                <a
                  className="pill-btn sm"
                  href={`/api/export/csv${qs({})}`}
                  download={`${baseName}-vocab.csv`}
                >
                  <FileSpreadsheet size={12} /> 通用 CSV (UTF-8 BOM)
                </a>
                <a
                  className="pill-btn sm"
                  href={`/api/export/wordlist.txt${qs({})}`}
                  download={`${baseName}-wordlist.txt`}
                >
                  <FileText size={12} /> 纯词表 .txt
                </a>
              </div>
            </div>
          </div>

          <div className="panel-card">
            <div className="field-group">
              <strong>3. 整书精排版 Markdown 讲义（适配 Obsidian / Notion）</strong>
              <span className="muted-text">
                汇集词汇表、长难句解析、段落批注、章节总结与读后复述。
              </span>
              <div className="field-inline">
                <a
                  className="pill-btn sm"
                  href={`/api/export/book-notes.md${qs({})}`}
                  download={`${baseName}-study-guide.md`}
                >
                  <FileText size={12} /> 精读讲义 .md
                </a>
                <a
                  className="pill-btn sm"
                  href={bookId ? `/api/books/${bookId}/export.ann.json` : "/api/export/all.ann.json"}
                  download={bookId ? `${baseName}.ann.json` : "library-backup.ann.json"}
                >
                  <Download size={12} /> 备份 .ann.json
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <span className="muted-text">所有数据均从 PostgreSQL 实时导出</span>
          <button type="button" className="pill-btn" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
