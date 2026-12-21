import { RotateCcw, X } from "lucide-react";

import type { AppreciationLabels, PresetInfo } from "../types/api";

interface PresetDiffModalProps {
  open: boolean;
  info: PresetInfo | null;
  labels: AppreciationLabels;
  onClose: () => void;
  onRestoreFields: (fields: string[], useLatest?: boolean) => void;
}

const FIELD_META: Array<{ key: string; getLabel: (l: AppreciationLabels) => string }> = [
  { key: "short_gloss", getLabel: () => "简明释义" },
  { key: "note", getLabel: () => "语境精读笔记" },
  { key: "craft_tags", getLabel: () => "技法标签" },
  { key: "plain_rewrite", getLabel: (l) => l.plain_rewrite },
  { key: "why_it_works", getLabel: (l) => l.why_it_works },
  { key: "takeaway", getLabel: (l) => l.takeaway },
];

function getVal(obj: PresetInfo["preset"] | PresetInfo["current"], key: string): string {
  if (!obj) return "";
  if (key === "short_gloss") return obj.short_gloss || "";
  if (key === "note") return obj.note || "";
  const app = obj.appreciation;
  if (!app) return "";
  if (key === "craft_tags") return (app.craft_tags || []).join("、");
  if (key === "plain_rewrite") return app.plain_rewrite || "";
  if (key === "why_it_works") return app.why_it_works || "";
  if (key === "takeaway") return app.takeaway || "";
  return "";
}

export function PresetDiffModal({
  open,
  info,
  labels,
  onClose,
  onRestoreFields,
}: PresetDiffModalProps) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog preset-diff-dialog" role="dialog" aria-modal="true" aria-label="预设版本对比">
        <div className="modal-header">
          <div className="modal-title">
            <span>预设版本对比与恢复</span>
            {info?.source && <span className="source-pill">{info.source}</span>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {!info?.has_preset ? (
            <p className="muted-text">
              暂无可恢复的预设版本。此记录可能为个人手动创建，或属于未保留原稿的旧版修改记录。
            </p>
          ) : (
            <div className="preset-diff-list">
              {FIELD_META.map(({ key, getLabel }) => {
                const origVal = getVal(info.preset, key);
                const latestVal = info.latest_preset ? getVal(info.latest_preset, key) : "";
                const curVal = getVal(info.current, key);
                const isDiff = origVal !== curVal || (info.latest_preset && latestVal !== curVal);
                if (!origVal && !latestVal && !curVal) return null;
                return (
                  <div key={key} className={`preset-diff-row ${isDiff ? "changed" : ""}`}>
                    <div className="inspector-section-header">
                      <strong>{getLabel(labels)}</strong>
                      {isDiff && (
                        <div className="field-inline">
                          <button
                            type="button"
                            className="pill-btn sm"
                            onClick={() => onRestoreFields([key], false)}
                          >
                            <RotateCcw size={11} /> 恢复此字段
                          </button>
                          {info.latest_preset && latestVal && latestVal !== origVal && (
                            <button
                              type="button"
                              className="pill-btn sm"
                              onClick={() => onRestoreFields([key], true)}
                            >
                              采用新包预设
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="preset-diff-cols">
                      <div className="preset-diff-col">
                        <span className="field-label">当前版本</span>
                        <div className="preset-diff-val">{curVal || "（空）"}</div>
                      </div>
                      <div className="preset-diff-col">
                        <span className="field-label">初始预设</span>
                        <div className="preset-diff-val">{origVal || "（空）"}</div>
                      </div>
                      {info.latest_preset && latestVal !== origVal && (
                        <div className="preset-diff-col">
                          <span className="field-label">新批注包预设</span>
                          <div className="preset-diff-val">{latestVal || "（空）"}</div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <span className="muted-text">恢复仅替换选中字段，不会影响个人笔记、星标、例句、复习进度或原文定位。</span>
          <div className="field-inline">
            {info?.has_preset && info.diff_fields.length > 0 && (
              <button
                type="button"
                className="pill-btn sm primary"
                onClick={() => onRestoreFields(["craft_tags", "plain_rewrite", "why_it_works", "takeaway"], false)}
              >
                <RotateCcw size={12} /> 恢复整张赏析卡
              </button>
            )}
            <button type="button" className="pill-btn" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
