import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Library, RefreshCw, Upload, X } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import type { CatalogState, CatalogStatus } from "../types/api";

const labels: Record<CatalogState, string> = {
  ready: "已在书架", new: "可导入", update: "可合并", repair: "正文缺失",
  removed: "已移除", edition: "另存新版", error: "检查失败",
};

export function CatalogControl({ onUpload }: { onUpload: () => void }) {
  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const loadBooks = useReaderStore((s) => s.loadBooks);
  const refreshDueCount = useReaderStore((s) => s.refreshDueCount);
  const pending = busy || !!status?.running;
  const warnings = status?.warnings || [];

  const apply = (next: CatalogStatus) => {
    setStatus(next);
    setError("");
    if (!next.running) {
      setSelected([]);
      if (next.changed) {
        void loadBooks();
        void refreshDueCount();
      }
    }
  };

  useEffect(() => {
    let active = true;
    let timer: number;
    const poll = async () => {
      try {
        const next = await api.catalog();
        if (!active) return;
        apply(next);
        if (next.running) timer = window.setTimeout(poll, 1000);
      } catch {
        if (active) {
          setError("无法获取同步状态，请稍后重试。");
          setStatus(null);
        }
      }
    };
    if (!status || status.running) timer = window.setTimeout(poll, status ? 800 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [status?.running, loadBooks, refreshDueCount]);

  const run = async (action: "check" | "sync" | "import") => {
    setBusy(true);
    setError("");
    try {
      apply(action === "import" ? await api.importCatalog(selected) : await api.checkCatalog(action));
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法同步，请稍后重试。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="pill-btn primary" onClick={() => {
        dialog.current?.showModal();
        if (!pending) void run("check");
      }}>
        {pending ? <RefreshCw size={14} className="catalog-spin" /> : <Library size={14} />}
        {pending ? "正在检查书目" : "书目同步"}
        {(warnings.length > 0 || error) && <span aria-label="有提示">!</span>}
      </button>
      <dialog className="catalog-dialog" ref={dialog} aria-labelledby="catalog-heading">
        <div className="modal-dialog wide">
          <div className="modal-header">
            <div className="modal-title" id="catalog-heading"><Library size={17} /> 书目同步</div>
            <button type="button" aria-label="关闭书目同步" className="icon-btn" onClick={() => dialog.current?.close()}><X size={16} /></button>
          </div>
          <div className="modal-body">
            <div className="catalog-summary">
              <div>
                <strong>本机 books{status?.repository && " + GitHub"}</strong>
                <div className="catalog-hint">{status?.repository && `${status.repository} · ${status.branch}`}</div>
              </div>
              <button type="button" className="pill-btn sm" disabled={pending} onClick={() => void run("check")}>
                <RefreshCw size={13} className={pending ? "catalog-spin" : ""} /> 检查更新
              </button>
            </div>
            <div className="catalog-info" role="status">
              <span>{status?.automatic ? "启动自动同步已开启" : "启动自动同步已关闭"}</span>
              <span>{pending ? "正在检查，请稍候…" : status?.checked_at ?
                `上次检查 ${new Date(status.checked_at).toLocaleString()} · 本次更新 ${status.changed} 本` : "尚未检查"}</span>
            </div>
            {error && <div className="catalog-error" role="alert">{error}</div>}
            {warnings.map((warning, index) => <div key={index} className="catalog-error">{warning}</div>)}
            <div className="catalog-rows">
              {status?.items.map((item) => {
                const ready = item.state === "ready";
                return (
                  <label className="catalog-row" key={item.key}>
                    {ready ? <CheckCircle2 size={17} className="catalog-ok" /> :
                      <input type="checkbox" disabled={pending || !!item.error} checked={selected.includes(item.key)}
                        aria-label={`选择 ${item.title}`}
                        onChange={(e) => setSelected(e.target.checked ? [...selected, item.key] : selected.filter(k => k !== item.key))} />}
                    <span>
                      <strong>{item.title}</strong>
                      <span className="catalog-hint">{item.origin}{!item.error && ` · ${item.chapters} 章 · ${item.annotations?.toLocaleString()} 条批注`}</span>
                    </span>
                    <span className="book-tag">{labels[item.state]}</span>
                  </label>
                );
              })}
              {!pending && status?.items.length === 0 && <p className="muted-text">暂未找到整本书。可将 Markdown 或 TXT 和同名批注包放进 books 目录，再点击「检查更新」。</p>}
            </div>
            <div className="catalog-hint">
              自动同步会添加新书、合并批注并补回缺失的正文。已移除的书和正文不同的新版需手动勾选导入。个人笔记和阅读进度仅保存在本机。
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="pill-btn" onClick={() => { dialog.current?.close(); onUpload(); }}>
              <Upload size={13} /> 上传本地文件
            </button>
            <div className="library-toolbar">
              <button type="button" className="pill-btn" disabled={pending || !selected.length} onClick={() => void run("import")}>
                导入所选{selected.length ? `（${selected.length}）` : ""}
              </button>
              <button type="button" className="pill-btn primary" disabled={pending} onClick={() => void run("sync")}>
                立即同步
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
