import { useState } from "react";
import { AlertTriangle, CheckCircle2, FileJson, Upload, X } from "lucide-react";

import { api } from "../api/client";
import type { MergeStats } from "../types/api";

interface AnnImportModalProps {
  open: boolean;
  bookId: string;
  bookTitle: string;
  onClose: () => void;
  onMerged: (stats: MergeStats) => Promise<void>;
}

export function AnnImportModal({
  open,
  bookId,
  bookTitle,
  onClose,
  onMerged,
}: AnnImportModalProps) {
  const [tab, setTab] = useState<"file" | "paste">("file");
  const [file, setFile] = useState<File | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MergeStats | null>(null);

  if (!open) return null;

  const handleClose = () => {
    if (busy) return;
    setError("");
    setResult(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    try {
      let rawText = "";
      if (tab === "file") {
        if (!file) {
          setBusy(false);
          return;
        }
        rawText = await file.text();
      } else {
        rawText = jsonText.trim();
        if (!rawText) {
          setBusy(false);
          return;
        }
      }
      const parsed = JSON.parse(rawText);
      const stats = await api.importAnnJson(bookId, parsed);
      setResult(stats);
      await onMerged(stats);
      setFile(null);
      setJsonText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "解析或合并 .ann.json 失败");
    } finally {
      setBusy(false);
    }
  };

  const ver = result?.verification;
  const dropped = ver?.dropped_items ?? [];
  const passPct = ver?.pass_rate !== undefined ? Math.round(ver.pass_rate * 100) : null;

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-label="合并外部标注包">
        <div className="modal-header">
          <div className="modal-title">
            <Upload size={16} strokeWidth={1.75} />
            <span>合并外部 .ann.json · {bookTitle}</span>
          </div>
          <button type="button" className="icon-btn" onClick={handleClose} disabled={busy} aria-label="关闭">
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>

        <div className="modal-tabs">
          <button
            type="button"
            className={`pill-btn sm ${tab === "file" ? "primary" : ""}`}
            onClick={() => {
              setTab("file");
              setError("");
            }}
          >
            <Upload size={12} strokeWidth={1.75} /> 选择 .ann.json 文件
          </button>
          <button
            type="button"
            className={`pill-btn sm ${tab === "paste" ? "primary" : ""}`}
            onClick={() => {
              setTab("paste");
              setError("");
            }}
          >
            <FileJson size={12} strokeWidth={1.75} /> 粘贴 JSON
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {tab === "file" ? (
              <div className="field-group">
                <label className="field-label">选择本地生成的 .ann.json / .json 标注包</label>
                <input
                  type="file"
                  className="input-ctrl"
                  accept=".json,.ann.json"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </div>
            ) : (
              <div className="field-group">
                <label className="field-label">粘贴完整 Study Pack JSON</label>
                <textarea
                  className="textarea-ctrl"
                  rows={8}
                  placeholder='{"format": "english-annotated-reading.ann.v2", "annotations": [...], ...}'
                  value={jsonText}
                  onChange={(e) => setJsonText(e.target.value)}
                />
              </div>
            )}

            {error && <div className="diag-box err">{error}</div>}

            {result && (
              <div className="merge-report-box">
                <div className="diag-box ok">
                  <CheckCircle2 size={15} strokeWidth={1.75} />
                  <span>
                    智能合并完成（保留用户编辑与已删除条目，已自动校验锚点并回填语境例句）
                  </span>
                </div>

                <div className="merge-report-grid">
                  <div className="merge-report-stat">
                    <span className="muted-text">新增标注</span>
                    <strong>+{result.inserted_annotations}</strong>
                  </div>
                  <div className="merge-report-stat">
                    <span className="muted-text">更新 / 保留</span>
                    <strong>
                      {result.updated_annotations} / {result.preserved_annotations}
                    </strong>
                  </div>
                  <div className="merge-report-stat">
                    <span className="muted-text">连线 / 人物卡</span>
                    <strong>
                      +{result.inserted_links} / +{result.inserted_entities}
                    </strong>
                  </div>
                  <div className="merge-report-stat">
                    <span className="muted-text">段注 / 书注</span>
                    <strong>
                      +{result.inserted_paragraph_notes} / +{result.inserted_book_notes}
                    </strong>
                  </div>
                </div>

                {ver && !ver.skipped && (
                  <div className="diag-box">
                    {ver.dropped_count ? (
                      <AlertTriangle size={15} strokeWidth={1.75} />
                    ) : (
                      <CheckCircle2 size={15} strokeWidth={1.75} />
                    )}
                    <span>
                      锚点校验：{ver.verified_count ?? 0}/{ver.total_raw ?? 0} 通过
                      {passPct !== null ? ` (${passPct}%)` : ""} · 自动纠偏 {ver.corrected_count ?? 0} 条 ·
                      未匹配丢弃 {ver.dropped_count ?? 0} 条
                    </span>
                  </div>
                )}

                {dropped.length > 0 && (
                  <div className="dropped-list">
                    <div className="field-label">未在正文中定位到的条目（已跳过）：</div>
                    {dropped.slice(0, 12).map((item, idx) => (
                      <div key={idx} className="dropped-item-row">
                        <span className="muted-text">
                          [{item.kind}] ch={item.chapter_index ?? "?"} {item.paragraph_id || ""}
                        </span>
                        <code>{item.exact}</code>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <span className="muted-text">已删除或手工改过的条目绝不会被覆盖</span>
            <div className="field-inline">
              <button type="button" className="pill-btn" onClick={handleClose} disabled={busy}>
                {result ? "完成" : "取消"}
              </button>
              <button
                type="submit"
                className="pill-btn primary"
                disabled={busy || (tab === "file" ? !file : !jsonText.trim())}
              >
                {busy ? "正在校验合并…" : "校验并合并"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
