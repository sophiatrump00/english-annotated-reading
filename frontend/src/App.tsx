import { useEffect, useRef, useState } from "react";

import { FoliateReader, type FoliateReaderHandle } from "./components/FoliateReader";
import { InspectorPanel } from "./components/InspectorPanel";
import { LegendThemePanel } from "./components/LegendThemePanel";
import { LibraryView } from "./components/LibraryView";
import { SelectionMenu } from "./components/SelectionMenu";
import { SettingsModal } from "./components/SettingsModal";
import { TopBar } from "./components/TopBar";
import { ttsPlayer } from "./engine/ttsPlayer";
import { useReaderStore } from "./store/readerStore";

export function App() {
  const activeBook = useReaderStore((s) => s.activeBook);
  const closeBook = useReaderStore((s) => s.closeBook);
  const wordSpeed = useReaderStore((s) => s.wordSpeed);
  const articleSpeed = useReaderStore((s) => s.articleSpeed);
  const ttsPlaying = useReaderStore((s) => s.ttsPlaying);
  const ttsScope = useReaderStore((s) => s.ttsScope);
  const ttsEngine = useReaderStore((s) => s.ttsEngine);
  const setTtsState = useReaderStore((s) => s.setTtsState);

  const readerRef = useRef<FoliateReaderHandle | null>(null);
  const [faded, setFaded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Sync live playbackRate when user adjusts speed capsule while playing
  useEffect(() => {
    ttsPlayer.setPlaybackRate(ttsScope === "word" ? wordSpeed : articleSpeed);
  }, [wordSpeed, articleSpeed, ttsScope]);

  const handleSpeakWord = (text: string, loop = false) => {
    setTtsState({ ttsScope: "word", ttsPlaying: false, ttsLooping: loop });
    ttsPlayer.speak({
      text,
      speed: wordSpeed,
      engine: ttsEngine,
      loop,
      onEnd: () => {
        if (!loop) setTtsState({ ttsLooping: false });
      },
    });
  };

  const handleTogglePlayArticle = () => {
    if (ttsPlaying) {
      ttsPlayer.stop();
      readerRef.current?.highlightParagraph(null);
      setTtsState({ ttsPlaying: false, ttsLooping: false });
      return;
    }

    const paras = readerRef.current?.getVisibleParagraphs() || [];
    if (paras.length === 0) return;

    setTtsState({ ttsScope: "article", ttsPlaying: true, ttsLooping: false });
    let idx = 0;

    const playNext = () => {
      if (!useReaderStore.getState().ttsPlaying) return;
      if (idx >= paras.length) {
        readerRef.current?.highlightParagraph(null);
        setTtsState({ ttsPlaying: false });
        return;
      }
      const p = paras[idx++];
      readerRef.current?.highlightParagraph(p.pid);
      ttsPlayer.speak({
        text: p.text,
        speed: useReaderStore.getState().articleSpeed,
        engine: useReaderStore.getState().ttsEngine,
        loop: false,
        onEnd: playNext,
      });
    };

    playNext();
  };

  if (!activeBook) {
    return <LibraryView />;
  }

  return (
    <div className="reader-shell">
      <TopBar
        faded={faded}
        onTogglePlayArticle={handleTogglePlayArticle}
        onToggleMenu={() => setMenuOpen((o) => !o)}
        onBackToLibrary={() => {
          ttsPlayer.stop();
          setMenuOpen(false);
          closeBook();
        }}
      />

      {menuOpen && (
        <LegendThemePanel
          onClose={() => setMenuOpen(false)}
          onJumpToCfi={(cfi) => readerRef.current?.goTo(cfi)}
          onOpenSettings={() => setSettingsOpen(true)}
          onBackToLibrary={() => {
            ttsPlayer.stop();
            setMenuOpen(false);
            closeBook();
          }}
        />
      )}

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      <SelectionMenu onSpeakSelection={(text) => handleSpeakWord(text, false)} />

      <div className="reader-body">
        <FoliateReader ref={readerRef} bookId={activeBook.id} onScrollFade={setFaded} />
        <InspectorPanel
          onSpeakWord={handleSpeakWord}
          onJumpToCfi={(cfi) => readerRef.current?.goTo(cfi)}
        />
      </div>
    </div>
  );
}

export default App;
