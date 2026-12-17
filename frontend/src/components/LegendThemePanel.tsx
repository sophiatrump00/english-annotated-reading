import { useRef, useState } from "react";
import { Download, Settings, Sparkles, Upload, X } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import { THEMES, getMorandiColor } from "../themes/themes";
import type { DroppedAnchorItem, ThemeId } from "../types/api";
import {
  AnnotationStyleSwatch,
  STYLE_LABELS_ZH,
  isFixedCategory,
  resolveAnnotationStyle,
} from "./AnnotationStyleSwatch";

interface LegendThemePanelProps {
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenExport: () => void;
}

export function LegendThemePanel({
  onClose,
  onOpenSettings,
  onOpenExport,
}: LegendThemePanelProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const theme = useReaderStore((s) => s.theme);
  const fontSize = useReaderStore((s) => s.fontSize);
  const flow = useReaderStore((s) => s.flow);
  const linkMode = useReaderStore((s) => s.linkMode);
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const bilingualEnabled = useReaderStore((s) => s.bilingualEnabled);
  const vocabHighlightEnabled = useReaderStore((s) => s.vocabHighlightEnabled);
  const legendCategories = useReaderStore((s) => s.legendCategories);

  const updatePreferences = useReaderStore((s) => s.updatePreferences);
  const toggleLegendVisibility = useReaderStore((s) => s.toggleLegendVisibility);
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const openBook = useReaderStore((s) => s.openBook);

  const [statusMsg, setStatusMsg] = useState("");
  const [droppedItems, setDroppedItems] = useState<DroppedAnchorItem[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeBook) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await api.importAnnJson(activeBook.id, json);
      await openBook(activeBook.id);
      const ver = res.verification;
      const verInfo =
        ver && !ver.skipped
          ? `；锚点校验 ${ver.verified_count ?? 0}/${ver.total_raw ?? 0}（纠偏 ${ver.corrected_count ?? 0}，丢弃 ${ver.dropped_count ?? 0}）`
          : "";
      setDroppedItems(ver?.dropped_items ?? []);
      setStatusMsg(
        `智能合并完成：新增 ${res.inserted_annotations}，保留用户修改/删除 ${res.preserved_annotations}${verInfo}`
      );
    } catch (err) {
      setDroppedItems([]);
      setStatusMsg(err instanceof Error ? err.message : "导入失败");
    }
    e.target.value = "";
  };

  return (
    <div className="floating-popover" role="dialog" aria-label="外观与图例设置">
      <div className="inspector-section-header">
        <strong>外观与精读视图</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭外观面板">
          <X size={15} />
        </button>
      </div>

      <div className="field-group">
        <span className="field-label">护眼主题</span>
        <div className="theme-grid">
          {(Object.keys(THEMES) as ThemeId[]).map((tid) => {
            const t = THEMES[tid];
            return (
              <button
                key={tid}
                type="button"
                className={`theme-option-btn ${theme === tid ? "active" : ""}`}
                onClick={() => void updatePreferences({ theme: tid })}
              >
                <span className="theme-swatch" style={{ backgroundColor: t.bg }} />
                <span>{t.nameZh}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="inspector-section-header">
        <div className="field-inline">
          <span className="field-label">字号</span>
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => void updatePreferences({ fontSize: Math.max(14, fontSize - 1) })}
          >
            A-
          </button>
          <span className="muted-text">{fontSize}px</span>
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => void updatePreferences({ fontSize: Math.min(26, fontSize + 1) })}
          >
            A+
          </button>
        </div>
        <button
          type="button"
          className="pill-btn sm"
          onClick={() =>
            void updatePreferences({ flow: flow === "paginated" ? "scrolled" : "paginated" })
          }
        >
          {flow === "paginated" ? "翻页" : "滚动"}
        </button>
      </div>

      <div className="field-group">
        <span className="field-label">阅读辅助开关</span>
        <div className="field-inline">
          <button
            type="button"
            className={`pill-btn sm ${bilingualEnabled ? "primary" : ""}`}
            onClick={() => setTtsState({ bilingualEnabled: !bilingualEnabled })}
          >
            段落双语对照
          </button>
          <button
            type="button"
            className={`pill-btn sm ${vocabHighlightEnabled ? "primary" : ""}`}
            onClick={() => setTtsState({ vocabHighlightEnabled: !vocabHighlightEnabled })}
          >
            生词全书淡显
          </button>
          <button
            type="button"
            className={`pill-btn sm ${linkMode === "always-faint" ? "primary" : ""}`}
            onClick={() =>
              void updatePreferences({
                linkMode: linkMode === "always-faint" ? "focus-only" : "always-faint",
              })
            }
          >
            {linkMode === "always-faint" ? "连线淡显" : "连线聚焦"}
          </button>
        </div>
      </div>

      <div className="field-group">
        <label className="field-label">美式朗读引擎</label>
        <select
          className="select-ctrl compact"
          value={ttsEngine}
          onChange={(e) =>
            setTtsState({
              ttsEngine: e.target.value as "edge" | "gemini" | "openai" | "browser",
            })
          }
        >
          <option value="edge">Edge-TTS 美式神经音色（免费 + 缓存）</option>
          <option value="gemini">Gemini 3.8 TTS（高表现力）</option>
          <option value="openai">OpenAI / Kokoro-82M 兼容接口</option>
          <option value="browser">浏览器 Web Speech API（离线兜底）</option>
        </select>
      </div>

      <div className="field-group">
        <span className="field-label">标注图例过滤（固定 1:1 标识 + 灵活标记）</span>
        {legendCategories.map((cat) => {
          const resolvedStyle = resolveAnnotationStyle(cat.category_key, cat.style, cat.style);
          const color = getMorandiColor(theme, cat.category_key, cat.color);
          const fixed = isFixedCategory(cat.category_key);
          return (
            <button
              key={cat.category_key}
              type="button"
              className={`legend-row-btn ${cat.visible ? "" : "hidden-cat"}`}
              onClick={() => void toggleLegendVisibility(cat.category_key)}
            >
              <span className="field-inline">
                <AnnotationStyleSwatch style={resolvedStyle} color={color} />
                <span>{cat.label}</span>
              </span>
              <span className="muted-text">
                {fixed ? STYLE_LABELS_ZH[resolvedStyle] : `灵活 · ${STYLE_LABELS_ZH[resolvedStyle]}`} ·{" "}
                {cat.visible ? "显示" : "隐藏"}
              </span>
            </button>
          );
        })}
      </div>

      {activeBook && (
        <div className="field-inline">
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => {
              onClose();
              onOpenExport();
            }}
          >
            <Download size={12} /> 导出讲义/卡片
          </button>
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={12} /> 合并 .ann.json
          </button>
          <button
            type="button"
            className="pill-btn sm"
            onClick={async () => {
              await api.regenerate(activeBook.id);
              await openBook(activeBook.id);
              setStatusMsg("已重跑预生成与智能合并。");
            }}
          >
            <Sparkles size={12} /> 重跑标注
          </button>
          <button
            type="button"
            className="pill-btn sm"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          >
            <Settings size={12} /> 设置
          </button>
          <input ref={fileRef} type="file" accept=".json,.ann.json" hidden onChange={handleImportFile} />
        </div>
      )}

      {statusMsg && <div className="notice-text">{statusMsg}</div>}
      {droppedItems.length > 0 && (
        <div className="dropped-list">
          <div className="field-label">未匹配到的条目（已跳过）：</div>
          {droppedItems.slice(0, 6).map((item, idx) => (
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
  );
}
