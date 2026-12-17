import { EyeOff, Pause, Play, Repeat, SkipBack, SkipForward, X } from "lucide-react";

import { useReaderStore } from "../store/readerStore";

interface ShadowingBarProps {
  onTogglePlay: () => void;
  onStepParagraph: (delta: -1 | 1) => void;
}

export function ShadowingBar({ onTogglePlay, onStepParagraph }: ShadowingBarProps) {
  const shadowingBarOpen = useReaderStore((s) => s.shadowingBarOpen);
  const ttsPlaying = useReaderStore((s) => s.ttsPlaying);
  const blindListening = useReaderStore((s) => s.blindListening);
  const singleSentenceLoop = useReaderStore((s) => s.singleSentenceLoop);
  const shadowingPauseSec = useReaderStore((s) => s.shadowingPauseSec);
  const articleSpeed = useReaderStore((s) => s.articleSpeed);
  const setTtsState = useReaderStore((s) => s.setTtsState);
  const updatePreferences = useReaderStore((s) => s.updatePreferences);

  if (!shadowingBarOpen) return null;

  return (
    <div className="shadowing-bar" role="region" aria-label="精听与影子跟读工具条">
      <button
        type="button"
        className="pill-btn sm"
        onClick={() => onStepParagraph(-1)}
        title="上一段"
      >
        <SkipBack size={12} /> 上段
      </button>

      <button
        type="button"
        className={`pill-btn sm ${ttsPlaying ? "primary" : ""}`}
        onClick={onTogglePlay}
      >
        {ttsPlaying ? <Pause size={12} /> : <Play size={12} />}
        <span>{ttsPlaying ? "暂停" : "连读"}</span>
      </button>

      <button
        type="button"
        className="pill-btn sm"
        onClick={() => onStepParagraph(1)}
        title="下一段"
      >
        下段 <SkipForward size={12} />
      </button>

      <button
        type="button"
        className={`pill-btn sm ${singleSentenceLoop ? "primary" : ""}`}
        onClick={() => setTtsState({ singleSentenceLoop: !singleSentenceLoop })}
        title="单句/单段循环精听"
      >
        <Repeat size={12} /> 单段循环
      </button>

      <button
        type="button"
        className={`pill-btn sm ${blindListening ? "primary" : ""}`}
        onClick={() => setTtsState({ blindListening: !blindListening })}
        title="盲听模式：模糊正文，点击某段可显现核对"
      >
        <EyeOff size={12} /> 盲听模式
      </button>

      <label className="field-inline" title="每段结束后停顿秒数，留出跟读空隙">
        <span>跟读停顿 {shadowingPauseSec}s</span>
        <input
          type="range"
          className="shadowing-range"
          min={0}
          max={5}
          step={0.5}
          value={shadowingPauseSec}
          onChange={(e) => setTtsState({ shadowingPauseSec: parseFloat(e.target.value) })}
        />
      </label>

      <label className="field-inline" title="连读语速">
        <span>{articleSpeed.toFixed(2)}x</span>
        <input
          type="range"
          className="shadowing-range"
          min={0.5}
          max={2.0}
          step={0.05}
          value={articleSpeed}
          onChange={(e) => void updatePreferences({ articleSpeed: parseFloat(e.target.value) })}
        />
      </label>

      <button
        type="button"
        className="icon-btn"
        onClick={() => setTtsState({ shadowingBarOpen: false })}
        aria-label="收起精听工具条"
      >
        <X size={13} />
      </button>
    </div>
  );
}
