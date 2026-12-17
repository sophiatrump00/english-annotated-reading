import { useCallback, useEffect, useRef, useState } from "react";

import { ExportModal } from "./components/ExportModal";
import { FoliateReader, type FoliateReaderHandle } from "./components/FoliateReader";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { InspectorPanel } from "./components/InspectorPanel";
import { LeftSidebar } from "./components/LeftSidebar";
import { LegendThemePanel } from "./components/LegendThemePanel";
import { LibraryView } from "./components/LibraryView";
import { SelectionMenu } from "./components/SelectionMenu";
import { SettingsModal } from "./components/SettingsModal";
import { ShadowingBar } from "./components/ShadowingBar";
import { TopBar } from "./components/TopBar";
import { VocabCenterView } from "./components/VocabCenterView";
import { ttsPlayer } from "./engine/ttsPlayer";
import { useReaderStore } from "./store/readerStore";

export function App() {
  const activeView = useReaderStore((s) => s.activeView);
  const activeBook = useReaderStore((s) => s.activeBook);
  const books = useReaderStore((s) => s.books);
  const annotations = useReaderStore((s) => s.annotations);
  const selected = useReaderStore((s) => s.selected);
  const mode = useReaderStore((s) => s.mode);
  const leftDrawerOpen = useReaderStore((s) => s.leftDrawerOpen);
  const rightDrawerOpen = useReaderStore((s) => s.rightDrawerOpen);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const articleSpeed = useReaderStore((s) => s.articleSpeed);
  const ttsPlaying = useReaderStore((s) => s.ttsPlaying);
  const ttsScope = useReaderStore((s) => s.ttsScope);
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const shadowingPauseSec = useReaderStore((s) => s.shadowingPauseSec);
  const singleSentenceLoop = useReaderStore((s) => s.singleSentenceLoop);
  const toastMessage = useReaderStore((s) => s.toastMessage);

  const closeBook = useReaderStore((s) => s.closeBook);
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const loadBootstrapMeta = useReaderStore((s) => s.loadBootstrapMeta);
  const setCommandPaletteOpen = useReaderStore((s) => s.setCommandPaletteOpen);
  const setSelected = useReaderStore((s) => s.setSelected);
  const setLeftDrawer = useReaderStore((s) => s.setLeftDrawer);
  const setRightDrawerOpen = useReaderStore((s) => s.setRightDrawerOpen);
  const updatePreferences = useReaderStore((s) => s.updatePreferences);
  const updateAnnotation = useReaderStore((s) => s.updateAnnotation);

  const readerRef = useRef<FoliateReaderHandle | null>(null);
  const playIdxRef = useRef<number>(0);
  const [faded, setFaded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    void loadBootstrapMeta();
  }, [loadBootstrapMeta]);

  useEffect(() => {
    ttsPlayer.setPlaybackRate(ttsScope === "word" ? wordSpeed : articleSpeed);
  }, [wordSpeed, articleSpeed, ttsScope]);

  const handleSpeakWord = useCallback(
    (text: string, loop = false) => {
      setTtsState({ ttsScope: "word", ttsPlaying: false, ttsLooping: loop });
      void ttsPlayer.speak({
        text,
        speed: wordSpeed,
        engine: ttsEngine,
        loop,
        onEnd: () => {
          if (!loop) setTtsState({ ttsLooping: false });
        },
      });
    },
    [setTtsState, ttsEngine, wordSpeed]
  );

  const stopPlayback = useCallback(() => {
    ttsPlayer.stop();
    readerRef.current?.highlightParagraph(null);
    setTtsState({
      ttsPlaying: false,
      ttsLooping: false,
      activeTtsPid: null,
      activeTtsWordIndex: -1,
    });
  }, [setTtsState]);

  const playFromParagraphIndex = useCallback(
    (startIndex: number) => {
      const paras = readerRef.current?.getVisibleParagraphs() || [];
      if (paras.length === 0) {
        stopPlayback();
        return;
      }

      const idx = Math.max(0, Math.min(paras.length - 1, startIndex));
      playIdxRef.current = idx;
      const current = paras[idx];
      setTtsState({
        ttsScope: "article",
        ttsPlaying: true,
        activeTtsPid: current.pid,
        activeTtsWordIndex: -1,
      });
      readerRef.current?.highlightParagraph(current.pid);

      const st = useReaderStore.getState();
      void ttsPlayer.speak({
        text: current.text,
        speed: st.articleSpeed,
        engine: st.ttsEngine,
        loop: st.singleSentenceLoop,
        pauseAfterMs: st.shadowingPauseSec * 1000,
        onWordChange: (wIdx, timing) => {
          readerRef.current?.highlightWord(current.pid, wIdx, timing.word);
        },
        onEnd: async () => {
          const latest = useReaderStore.getState();
          if (!latest.ttsPlaying) return;
          if (latest.singleSentenceLoop) {
            playFromParagraphIndex(idx);
            return;
          }
          const latestParas = readerRef.current?.getVisibleParagraphs() || [];
          if (idx + 1 < latestParas.length) {
            playFromParagraphIndex(idx + 1);
            return;
          }
          // Continuous auto page-turn when finishing current page
          const turned = await readerRef.current?.turnPageIfPossible();
          if (turned) {
            setTimeout(() => {
              if (useReaderStore.getState().ttsPlaying) {
                playFromParagraphIndex(0);
              }
            }, 220);
          } else {
            stopPlayback();
          }
        },
      });
    },
    [setTtsState, stopPlayback]
  );

  const handleTogglePlayArticle = useCallback(() => {
    if (ttsPlaying) {
      stopPlayback();
      return;
    }
    playFromParagraphIndex(0);
  }, [playFromParagraphIndex, stopPlayback, ttsPlaying]);

  const handlePlayFromPid = useCallback(
    (pid: string) => {
      const paras = readerRef.current?.getVisibleParagraphs() || [];
      const found = paras.findIndex((p) => p.pid === pid);
      playFromParagraphIndex(found >= 0 ? found : 0);
    },
    [playFromParagraphIndex]
  );

  const handleStepParagraph = useCallback(
    (delta: -1 | 1) => {
      const paras = readerRef.current?.getVisibleParagraphs() || [];
      if (paras.length === 0) return;
      const nextIdx = Math.max(0, Math.min(paras.length - 1, playIdxRef.current + delta));
      playFromParagraphIndex(nextIdx);
    },
    [playFromParagraphIndex]
  );

  // Global & Reader Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (activeView !== "reader" || !activeBook) return;

      if (e.key === "Escape") {
        setMenuOpen(false);
        setSettingsOpen(false);
        setExportOpen(false);
        return;
      }
      if (e.key === "ArrowRight") {
        void readerRef.current?.next();
      } else if (e.key === "ArrowLeft") {
        void readerRef.current?.prev();
      } else if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlayArticle();
      } else if (e.key === "[") {
        setLeftDrawer(!leftDrawerOpen);
      } else if (e.key === "]") {
        setRightDrawerOpen(!rightDrawerOpen);
      } else if (e.key.toLowerCase() === "i") {
        void updatePreferences({ mode: mode === "immersive" ? "intensive" : "immersive" });
      } else if (e.key.toLowerCase() === "s" && selected?.kind === "annotation") {
        const ann = annotations.find((a) => a.id === selected.id);
        if (ann) void updateAnnotation(ann.id, { starred: !ann.starred });
      } else if ((e.key.toLowerCase() === "j" || e.key.toLowerCase() === "k") && annotations.length > 0) {
        const curIdx =
          selected?.kind === "annotation"
            ? annotations.findIndex((a) => a.id === selected.id)
            : -1;
        const nextIdx =
          e.key.toLowerCase() === "j"
            ? (curIdx + 1) % annotations.length
            : (curIdx - 1 + annotations.length) % annotations.length;
        const target = annotations[nextIdx];
        setSelected({ kind: "annotation", id: target.id });
        if (target.cfi) void readerRef.current?.goTo(target.cfi);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeBook,
    activeView,
    annotations,
    handleTogglePlayArticle,
    leftDrawerOpen,
    mode,
    rightDrawerOpen,
    selected,
    setCommandPaletteOpen,
    setLeftDrawer,
    setRightDrawerOpen,
    setSelected,
    updateAnnotation,
    updatePreferences,
  ]);

  return (
    <>
      {activeView === "library" && <LibraryView />}

      {activeView === "vocab" && <VocabCenterView />}

      {activeView === "reader" && activeBook && (
        <div className="reader-shell">
          <TopBar
            faded={faded}
            onTogglePlayArticle={handleTogglePlayArticle}
            onToggleMenu={() => setMenuOpen((o) => !o)}
            onBackToLibrary={() => {
              stopPlayback();
              setMenuOpen(false);
              closeBook();
            }}
          />

          {menuOpen && (
            <LegendThemePanel
              onClose={() => setMenuOpen(false)}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenExport={() => setExportOpen(true)}
            />
          )}

          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
          <ExportModal
            open={exportOpen}
            books={books.length ? books : [activeBook]}
            initialBookId={activeBook.id}
            onClose={() => setExportOpen(false)}
          />

          <SelectionMenu onSpeakSelection={(text) => handleSpeakWord(text, false)} />

          <div className="reader-body">
            <LeftSidebar
              onJumpToTarget={(target) => void readerRef.current?.goTo(target)}
              onJumpToParagraph={async (pid) => {
                const ok = readerRef.current?.scrollToParagraph(pid);
                if (!ok) {
                  const m = pid.match(/^c(\d+)-/i);
                  if (m) {
                    await readerRef.current?.goTo(Math.max(0, Number(m[1]) - 1));
                    setTimeout(() => readerRef.current?.scrollToParagraph(pid), 180);
                  }
                }
              }}
              onSearchBook={(query) =>
                readerRef.current?.searchBook(query) || Promise.resolve([])
              }
              onClearSearch={() => readerRef.current?.clearSearch()}
            />

            <div className="reader-center-column">
              <ShadowingBar
                onTogglePlay={handleTogglePlayArticle}
                onStepParagraph={handleStepParagraph}
              />
              <FoliateReader
                ref={readerRef}
                bookId={activeBook.id}
                onScrollFade={setFaded}
                onParagraphPlayFrom={handlePlayFromPid}
              />
            </div>

            <InspectorPanel
              onSpeakWord={handleSpeakWord}
              onJumpToCfi={(cfi) => void readerRef.current?.goTo(cfi)}
            />
          </div>
        </div>
      )}

      <GlobalSearchModal />

      {toastMessage && (
        <div className="toast-banner" role="status">
          <span>{toastMessage}</span>
        </div>
      )}
    </>
  );
}

export default App;
