import { useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";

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
  const currentChapterLabel = useReaderStore((s) => s.currentChapterLabel);
  const mode = useReaderStore((s) => s.mode);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const articleSpeed = useReaderStore((s) => s.articleSpeed);
  const ttsPlaying = useReaderStore((s) => s.ttsPlaying);
  const ttsScope = useReaderStore((s) => s.ttsScope);
  const leftDrawerOpen = useReaderStore((s) => s.leftDrawerOpen);
  const rightDrawerOpen = useReaderStore((s) => s.rightDrawerOpen);
  const shadowingBarOpen = useReaderStore((s) => s.shadowingBarOpen);

  const updatePreferences = useReaderStore((s) => s.updatePreferences);
  const setLeftDrawer = useReaderStore((s) => s.setLeftDrawer);
  const setRightDrawerOpen = useReaderStore((s) => s.setRightDrawerOpen);
  const setTtsState = useReaderStore((s) => s.setTtsState);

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
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn"
          onClick={onBackToLibrary}
          title="返回书架"
          aria-label="返回书架"
        >
          <ArrowLeft size={16} />
        </button>

        <button
          type="button"
          className={`icon-btn ${leftDrawerOpen ? "active" : ""}`}
          onClick={() => setLeftDrawer(!leftDrawerOpen)}
          title="切换左侧抽屉：目录 / 搜索 / 人物 / 笔记 ([)"
          aria-label="左侧栏"
        >
          <PanelLeft size={16} />
        </button>

        <div className="topbar-breadcrumb">
          <span className="topbar-book-title" title={activeBook?.title}>
            {activeBook?.title || "阅读器"}
          </span>
          {currentChapterLabel && (
            <span className="topbar-chapter-label">/ {currentChapterLabel}</span>
          )}
        </div>
      </div>

      <nav className="topbar-controls" aria-label="阅读控制栏">
        <button
          type="button"
          className={`micro-pill ${mode === "intensive" ? "active" : ""}`}
          onClick={() =>
            updatePreferences({ mode: mode === "immersive" ? "intensive" : "immersive" })
          }
          title="切换沉浸与精读模式 (I)"
        >
          <Sparkles size={13} />
          <span>{mode === "immersive" ? "沉浸" : "精读"}</span>
        </button>

        <div className="tts-capsule">
          <button
            type="button"
            className={`micro-pill micro-pill-left ${ttsPlaying ? "active" : ""}`}
            onClick={onTogglePlayArticle}
            title="美音连读 / 暂停 (Space)"
          >
            {ttsPlaying ? <Pause size={13} /> : <Play size={13} />}
            <span>朗读</span>
          </button>
          <button
            type="button"
            className="micro-pill micro-pill-mid"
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
            title="点击切换倍速，长按或右键精细调节"
          >
            {activeSpeed.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}x
          </button>
          <button
            type="button"
            className={`micro-pill micro-pill-right ${shadowingBarOpen ? "active" : ""}`}
            onClick={() => setTtsState({ shadowingBarOpen: !shadowingBarOpen })}
            title="展开/收起精听跟读工具条"
            aria-label="精听跟读控制"
          >
            <ChevronDown size={13} />
          </button>
        </div>

        <button
          type="button"
          className="micro-pill"
          onClick={onToggleMenu}
          title="外观、双语、生词淡显、图例与导出"
        >
          <SlidersHorizontal size={13} />
          <span>外观</span>
        </button>

        <button
          type="button"
          className={`icon-btn ${rightDrawerOpen ? "active" : ""}`}
          onClick={() => setRightDrawerOpen(!rightDrawerOpen)}
          title="切换右侧精读工作台 (])"
          aria-label="右侧精读栏"
        >
          <PanelRight size={16} />
        </button>
      </nav>

      {showSlider && (
        <div className="floating-popover speed-popover">
          <div className="inspector-section-header">
            <span className="muted-text">
              {ttsScope === "word" ? "词句点读语速" : "全文连读语速"}
            </span>
            <strong>{activeSpeed.toFixed(2)}x</strong>
          </div>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.05"
            value={activeSpeed}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (ttsScope === "word") updatePreferences({ wordSpeed: v });
              else updatePreferences({ articleSpeed: v });
            }}
          />
          <div className="inspector-section-header">
            <span className="muted-text">0.5x – 2.0x</span>
            <button type="button" className="pill-btn sm" onClick={() => setShowSlider(false)}>
              完成
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
