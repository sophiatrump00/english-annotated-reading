import { useEffect, useRef, useState } from "react";
import { Download, HardDriveDownload, Settings, Sparkles, Trash2, Upload, X } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import { THEMES, getMorandiColor } from "../themes/themes";
import type { DroppedAnchorItem, ReadingDensity, ReadingMode, ThemeId } from "../types/api";
import { clearOfflineBookCache, getOfflineBookCacheInfo } from "../utils/offlineQueue";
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

const DENSITY_DESC: Record<ReadingDensity, string> = {
  minimal: "仅提示个人正在学习的表达，每段最多 1 个自动提示",
  moderate: "加入地道搭配和熟词僻义，每段最多 1 个自动提示",
  rich: "按现有沉浸图例显示全部类别，不设每段上限",
};

export function LegendThemePanel({
  onClose,
  onOpenSettings,
  onOpenExport,
}: LegendThemePanelProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const activeChapterCount = useReaderStore((s) => s.activeChapterCount);
  const theme = useReaderStore((s) => s.theme);
  const mode = useReaderStore((s) => s.mode);
  const density = useReaderStore((s) => s.density);
  const hideMastered = useReaderStore((s) => s.hideMastered);
  const reduceRepeats = useReaderStore((s) => s.reduceRepeats);
  const preferIdiom = useReaderStore((s) => s.preferIdiom);
  const preferNuance = useReaderStore((s) => s.preferNuance);
  const keepPersonalMarks = useReaderStore((s) => s.keepPersonalMarks);
  const showCrossBookVocabInLight = useReaderStore((s) => s.showCrossBookVocabInLight);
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
  const [offlineInfo, setOfflineInfo] = useState<{
    cachedChapters: number;
    cachedReaderChapters: number;
    hasEpub: boolean;
    hasMeta: boolean;
    approxBytes: number;
    isComplete: boolean;
  } | null>(null);
  const needsReaderChapters = Boolean(
    activeBook && ["md", "txt", "pdf", "url"].includes(activeBook.source_type)
  );
  const [importMode, setImportMode] = useState<"auto" | "pack_update">("auto");
  const [downloading, setDownloading] = useState(false);
  const [dlProgress, setDlProgress] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!activeBook) return;
    void getOfflineBookCacheInfo(activeBook.id, activeChapterCount, needsReaderChapters).then(setOfflineInfo);
  }, [activeBook, activeChapterCount, needsReaderChapters]);

  const handleDownloadOffline = async () => {
    if (!activeBook || downloading) return;
    if (!navigator.onLine) {
      const info = await getOfflineBookCacheInfo(activeBook.id, activeChapterCount, needsReaderChapters);
      setOfflineInfo(info);
      setStatusMsg(
        `当前处于离线状态，无法下载。已缓存 ${info.cachedChapters}/${activeChapterCount} 章` +
          (info.hasEpub ? "（含正文）" : "（缺少正文）") +
          "。"
      );
      return;
    }
    setDownloading(true);
    setDlProgress(`准备下载（共 ${activeChapterCount} 章）…`);
    let failedCount = 0;
    try {
      const cache = typeof caches !== "undefined" ? await caches.open("ear-pwa-v2") : null;
      const cacheOne = async (url: string, requireHtml = false): Promise<boolean> => {
        try {
          const resp = await fetch(url, { cache: "reload" });
          if (!resp.ok) return false;
          if (requireHtml) {
            const ct = (resp.headers.get("content-type") || "").toLowerCase();
            if (!ct.includes("text/html")) return false;
          }
          if (cache) await cache.put(url, resp.clone());
          return true;
        } catch {
          return false;
        }
      };

      // Cache EPUB, metadata, and each chapter pack + reader HTML (NEVER calls dictionary APIs)
      if (!(await cacheOne(`/api/books/${activeBook.id}/epub`))) failedCount += 1;
      if (!(await cacheOne(`/api/books/${activeBook.id}/reader/meta`))) failedCount += 1;
      for (let i = 0; i < activeChapterCount; i++) {
        setDlProgress(`正在缓存第 ${i + 1} / ${activeChapterCount} 章…`);
        if (!(await cacheOne(`/api/books/${activeBook.id}/study-pack/chapters/${i}`))) {
          failedCount += 1;
        }
        if (needsReaderChapters && !(await cacheOne(`/api/books/${activeBook.id}/reader/chapters/${i}`, true))) {
          failedCount += 1;
        }
      }
      const info = await getOfflineBookCacheInfo(activeBook.id, activeChapterCount, needsReaderChapters);
      setOfflineInfo(info);
      if (info.isComplete && failedCount === 0) {
        setStatusMsg(`整书离线包已就绪（${info.cachedChapters}/${activeChapterCount} 章），不含在线词典。`);
      } else {
        setStatusMsg(
          `离线包未完成：已缓存 ${info.cachedChapters}/${activeChapterCount} 章` +
            `${needsReaderChapters && info.cachedReaderChapters < activeChapterCount ? `，正文 HTML 仅 ${info.cachedReaderChapters}/${activeChapterCount} 章` : ""}` +
            `${info.hasEpub ? "" : "，缺少 EPUB 正文"}` +
            `${info.hasMeta ? "" : "，缺少元数据"}` +
            `${failedCount > 0 ? `，${failedCount} 个请求失败` : ""}，请联网后重试。`
        );
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "离线缓存失败");
    } finally {
      setDownloading(false);
      setDlProgress("");
    }
  };

  const handleClearOffline = async () => {
    if (!activeBook) return;
    await clearOfflineBookCache(activeBook.id);
    setOfflineInfo({
      cachedChapters: 0,
      cachedReaderChapters: 0,
      hasEpub: false,
      hasMeta: false,
      approxBytes: 0,
      isComplete: false,
    });
    setStatusMsg("已清除本书离线缓存。");
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeBook) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await api.importAnnJson(activeBook.id, json, importMode);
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
        <strong>外观与阅读视图</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭外观面板">
          <X size={15} />
        </button>
      </div>

      {/* Three-mode reading selector */}
      <div className="field-group">
        <span className="field-label">阅读模式</span>
        <div className="segmented-3">
          {(["plain", "immersive", "intensive"] as ReadingMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`seg-btn ${mode === m ? "active" : ""}`}
              onClick={() => void updatePreferences({ mode: m })}
            >
              {m === "plain" ? "原文" : m === "immersive" ? "轻读" : "精读"}
            </button>
          ))}
        </div>
      </div>

      {/* Light-reading density & 6 smart toggles */}
      {mode === "immersive" && (
        <div className="field-group">
          <span className="field-label">轻读标注密度</span>
          <div className="segmented-3">
            {(["minimal", "moderate", "rich"] as ReadingDensity[]).map((d) => (
              <button
                key={d}
                type="button"
                className={`seg-btn ${density === d ? "active" : ""}`}
                onClick={() => void updatePreferences({ density: d })}
              >
                {d === "minimal" ? "极少" : d === "moderate" ? "适中" : "丰富"}
              </button>
            ))}
          </div>
          <span className="muted-text">{DENSITY_DESC[density]}</span>

          <div className="toggle-check-grid">
            <label className="check-item">
              <input
                type="checkbox"
                checked={hideMastered}
                onChange={(e) => void updatePreferences({ hideMastered: e.target.checked })}
              />
              <span>隐藏已掌握普通词</span>
            </label>
            <label className="check-item">
              <input
                type="checkbox"
                checked={reduceRepeats}
                onChange={(e) => void updatePreferences({ reduceRepeats: e.target.checked })}
              />
              <span>减少重复提示</span>
            </label>
            <label className="check-item">
              <input
                type="checkbox"
                checked={preferIdiom}
                onChange={(e) => void updatePreferences({ preferIdiom: e.target.checked })}
              />
              <span>优先地道搭配</span>
            </label>
            <label className="check-item">
              <input
                type="checkbox"
                checked={preferNuance}
                onChange={(e) => void updatePreferences({ preferNuance: e.target.checked })}
              />
              <span>优先熟词僻义</span>
            </label>
            <label className="check-item">
              <input
                type="checkbox"
                checked={keepPersonalMarks}
                onChange={(e) => void updatePreferences({ keepPersonalMarks: e.target.checked })}
              />
              <span>同步个人标记与星标</span>
            </label>
            <label className="check-item">
              <input
                type="checkbox"
                checked={showCrossBookVocabInLight}
                onChange={(e) =>
                  void updatePreferences({ showCrossBookVocabInLight: e.target.checked })
                }
              />
              <span>显示跨书复习词</span>
            </label>
          </div>
        </div>
      )}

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
            精读同步标记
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

      {/* Offline whole-book download */}
      {activeBook && (
        <div className="field-group offline-box">
          <div className="inspector-section-header">
            <span className="field-label">离线阅读缓存（不含在线词典）</span>
            {offlineInfo && (
              <span className="muted-text">
                {offlineInfo.cachedChapters}/{activeChapterCount} 章
                {offlineInfo.approxBytes > 0
                  ? ` · 约 ${(offlineInfo.approxBytes / 1024 / 1024).toFixed(1)} MB`
                  : ""}
              </span>
            )}
          </div>
          <div className="field-inline">
            <button
              type="button"
              className="pill-btn sm"
              disabled={downloading}
              onClick={() => void handleDownloadOffline()}
            >
              <HardDriveDownload size={12} /> {downloading ? dlProgress : "下载整书供离线阅读"}
            </button>
            {offlineInfo && offlineInfo.cachedChapters > 0 && (
              <button type="button" className="pill-btn sm ghost" onClick={() => void handleClearOffline()}>
                <Trash2 size={12} /> 清除
              </button>
            )}
          </div>
        </div>
      )}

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
          <select
            className="select-ctrl compact"
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as "auto" | "pack_update")}
            title="选择导入模式"
          >
            <option value="auto">智能识别（恢复备份或合并）</option>
            <option value="pack_update">仅更新预制讲解</option>
          </select>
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
