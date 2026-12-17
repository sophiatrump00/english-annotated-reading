import { BookMarked, BookOpen, BrainCircuit, Plus, Search, Settings } from "lucide-react";

import { useReaderStore } from "../store/readerStore";

interface GlobalNavProps {
  onOpenImport?: () => void;
  onOpenSettings: () => void;
}

export function GlobalNav({ onOpenImport, onOpenSettings }: GlobalNavProps) {
  const activeView = useReaderStore((s) => s.activeView);
  const dueReviewCount = useReaderStore((s) => s.dueReviewCount);
  const setActiveView = useReaderStore((s) => s.setActiveView);
  const setCommandPaletteOpen = useReaderStore((s) => s.setCommandPaletteOpen);

  return (
    <header className="global-nav">
      <div className="global-nav-inner">
        <div className="field-inline">
          <button
            type="button"
            className="global-brand"
            onClick={() => setActiveView("library")}
          >
            <BookOpen size={18} strokeWidth={1.85} />
            <span className="global-brand-text">Editorial Reading</span>
          </button>

          <nav className="global-nav-links" aria-label="主导航">
            <button
              type="button"
              className={`nav-tab-btn ${activeView === "library" ? "active" : ""}`}
              onClick={() => setActiveView("library")}
            >
              <BookMarked size={14} />
              <span>书架</span>
            </button>
            <button
              type="button"
              className={`nav-tab-btn ${activeView === "vocab" ? "active" : ""}`}
              onClick={() => setActiveView("vocab", "vocab")}
            >
              <BrainCircuit size={14} />
              <span>
                生词本<span className="hide-mobile">与复习</span>
              </span>
              {dueReviewCount > 0 && (
                <span className="badge-count warm">{dueReviewCount}</span>
              )}
            </button>
          </nav>
        </div>

        <div className="global-nav-actions">
          <button
            type="button"
            className="pill-btn"
            onClick={() => setCommandPaletteOpen(true)}
            title="全局搜索 (⌘K / Ctrl+K)"
            aria-label="全局搜索"
          >
            <Search size={13} />
            <span className="hide-mobile">搜索</span>
            <kbd className="kbd-chip">⌘K</kbd>
          </button>

          {onOpenImport && (
            <button
              type="button"
              className="pill-btn primary"
              onClick={onOpenImport}
            >
              <Plus size={14} />
              <span>
                导入<span className="hide-mobile">文稿</span>
              </span>
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={onOpenSettings}
            title="系统设置"
            aria-label="系统设置"
          >
            <Settings size={16} />
          </button>
        </div>
      </div>
    </header>
  );
}
