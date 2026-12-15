import { useRef, useState } from "react";
import { BookOpen, Pause, Play, SlidersHorizontal, Sparkles } from "lucide-react";

import { useReaderStore } from "../store/readerStore";

const SPEED_PRESETS = [0.75, 0.85, 1.0, 1.15, 1.25, 1.5];

interface TopBarProps {
  faded: boolean;
  onTogglePlayArticle: () => void;
  onToggleMenu: () => void;
  onBackToLibrary: () => void;
}

export function TopBar({
  faded,
  onTogglePlayArticle,
  onToggleMenu,
  onBackToLibrary,
}: TopBarProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const mode = useReaderStore((s) => s.mode);
  const linkMode = useReaderStore((s) => s.linkMode);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const articleSpeed = useReaderStore((s) => s.articleSpeed);
  const ttsPlaying = useReaderStore((s) => s.ttsPlaying);
  const ttsScope = useReaderStore((s) => s.ttsScope);
  const updatePreferences = useReaderStore((s) => s.updatePreferences);

  const [showSlider, setShowSlider] = useState(false);
  const pressTimerRef = useRef<number | null>(null);

  const activeSpeed = ttsScope === "word" ? wordSpeed : articleSpeed;

  const cycleSpeed = () => {
    const idx = SPEED_PRESETS.findIndex((p) => Math.abs(p - activeSpeed) < 0.04);
    const next = SPEED_PRESETS[(idx + 1) % SPEED_PRESETS.length];
    if (ttsScope === "word") updatePreferences({ wordSpeed: next });
    else updatePreferences({ articleSpeed: next });
  };

  return (
    <header className={`reader-topbar ${faded ? "faded" : ""}`}>
      <div className="topbar-title-area">
        <BookOpen size={14} />
        <span
          className="topbar-book-title"
          onClick={onBackToLibrary}
          title="返回书架"
        >
          {activeBook?.title || "阅读器"}
        </span>
      </div>

      {/* 严格克制到 4 个微控件 */}
      <nav className="topbar-4-controls" aria-label="极简阅读控制栏">
        {/* 1. 沉浸 ↔ 精读 */}
        <button
          type="button"
          className={`micro-pill ${mode === "intensive" ? "active" : ""}`}
          onClick={() => updatePreferences({ mode: mode === "immersive" ? "intensive" : "immersive" })}
          title="切换沉浸模式与精读模式"
        >
          <Sparkles size={13} />
          <span>{mode === "immersive" ? "沉浸" : "精读"}</span>
        </button>

        {/* 2. 连线常驻淡化 ↔ 聚焦显示 */}
        <button
          type="button"
          className={`micro-pill ${linkMode === "always-faint" ? "active" : ""}`}
          onClick={() =>
            updatePreferences({
              linkMode: linkMode === "always-faint" ? "focus-only" : "always-faint",
            })
          }
          title="切换连线：常驻淡化 / 聚焦显示"
        >
          <span>{linkMode === "always-faint" ? "连线淡显" : "连线聚焦"}</span>
        </button>

        {/* 3. 美音朗读 + 独立记忆双语速胶囊 */}
        <div className="tts-capsule">
          <button
            type="button"
            className={`micro-pill micro-pill-left ${ttsPlaying ? "active" : ""}`}
            onClick={onTogglePlayArticle}
            title="全文美音连读 / 暂停"
          >
            {ttsPlaying ? <Pause size={13} /> : <Play size={13} />}
            <span>朗读</span>
          </button>
          <button
            type="button"
            className="micro-pill micro-pill-right"
            onPointerDown={() => {
              pressTimerRef.current = window.setTimeout(() => {
                pressTimerRef.current = null;
                setShowSlider((v) => !v);
              }, 420);
            }}
            onPointerUp={() => {
              if (pressTimerRef.current) {
                window.clearTimeout(pressTimerRef.current);
                pressTimerRef.current = null;
                cycleSpeed();
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setShowSlider((v) => !v);
            }}
            title="点击切换预设倍速，长按或右键精细调节 0.5x–2.0x"
          >
            {activeSpeed.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}x
          </button>
        </div>

        {/* 4. 图例 & 主题 */}
        <button
          type="button"
          className="micro-pill"
          onClick={onToggleMenu}
          title="四套主题、图例过滤、回顾清单与导出"
        >
          <SlidersHorizontal size={13} />
          <span>图例 &amp; 主题</span>
        </button>
      </nav>

      {showSlider && (
        <div className="floating-popover speed-popover">
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 8 }}>
            <span>{ttsScope === "word" ? "词句点读语速（独立记忆）" : "全文连读语速（独立记忆）"}</span>
            <strong style={{ color: "var(--accent)" }}>{activeSpeed.toFixed(2)}x</strong>
          </div>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.05"
            value={activeSpeed}
            style={{ width: "100%", accentColor: "var(--accent)" }}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (ttsScope === "word") updatePreferences({ wordSpeed: v });
              else updatePreferences({ articleSpeed: v });
            }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 11.5, color: "var(--ink-muted)" }}>
            <span>0.5x</span>
            <button
              type="button"
              style={{ border: "none", background: "transparent", color: "var(--accent)", cursor: "pointer", fontSize: 11.5 }}
              onClick={() => setShowSlider(false)}
            >
              完成
            </button>
            <span>2.0x</span>
          </div>
        </div>
      )}
    </header>
  );
}
