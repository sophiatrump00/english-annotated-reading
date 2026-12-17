import { api } from "../api/client";

export interface WordTiming {
  word: string;
  offset_ms: number;
  duration_ms: number;
}

type SpeakOptions = {
  text: string;
  speed: number;
  engine?: string;
  loop?: boolean;
  pauseAfterMs?: number;
  onStart?: () => void;
  onWordChange?: (wordIndex: number, timing: WordTiming) => void;
  onEnd?: () => void;
};

class UnifiedTTSPlayer {
  private audio: HTMLAudioElement | null = null;
  private isLooping = false;
  private currentAbort = false;
  private rafId: number | null = null;
  private pauseTimerId: number | null = null;
  private lastWordIdx = -1;

  stop(): void {
    this.currentAbort = true;
    this.isLooping = false;
    this.lastWordIdx = -1;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pauseTimerId !== null) {
      window.clearTimeout(this.pauseTimerId);
      this.pauseTimerId = null;
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.audio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  private scheduleEnd(pauseAfterMs: number, onEnd?: () => void): void {
    if (this.currentAbort) return;
    if (pauseAfterMs > 0) {
      this.pauseTimerId = window.setTimeout(() => {
        this.pauseTimerId = null;
        if (!this.currentAbort) onEnd?.();
      }, pauseAfterMs);
    } else {
      onEnd?.();
    }
  }

  private startTimingLoop(
    audio: HTMLAudioElement,
    timings: WordTiming[],
    onWordChange?: (idx: number, timing: WordTiming) => void
  ): void {
    if (!onWordChange || timings.length === 0) return;
    const tick = () => {
      if (this.currentAbort || !this.audio || this.audio !== audio) return;
      const ms = audio.currentTime * 1000;
      let activeIdx = -1;
      for (let i = 0; i < timings.length; i++) {
        if (ms >= timings[i].offset_ms) {
          activeIdx = i;
        } else {
          break;
        }
      }
      if (activeIdx >= 0 && activeIdx !== this.lastWordIdx) {
        this.lastWordIdx = activeIdx;
        onWordChange(activeIdx, timings[activeIdx]);
      }
      if (!audio.paused && !audio.ended) {
        this.rafId = requestAnimationFrame(tick);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  async speak({
    text,
    speed,
    engine = "edge",
    loop = false,
    pauseAfterMs = 0,
    onStart,
    onWordChange,
    onEnd,
  }: SpeakOptions): Promise<void> {
    this.stop();
    this.currentAbort = false;
    this.isLooping = loop;
    this.lastWordIdx = -1;

    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) {
      onEnd?.();
      return;
    }

    if (engine !== "browser") {
      try {
        const res = await api.synthesizeTTS({ text: clean, engine });
        if (this.currentAbort) return;

        const audio = new Audio(res.audio_url);
        audio.playbackRate = Math.max(0.5, Math.min(2.0, speed));
        audio.loop = loop && pauseAfterMs === 0;
        this.audio = audio;

        const timings: WordTiming[] = Array.isArray(res.word_timings) ? res.word_timings : [];

        audio.onplay = () => {
          onStart?.();
          this.startTimingLoop(audio, timings, onWordChange);
        };
        audio.onended = () => {
          if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
          }
          if (this.currentAbort) return;
          if (this.isLooping && pauseAfterMs > 0) {
            this.pauseTimerId = window.setTimeout(() => {
              this.pauseTimerId = null;
              if (!this.currentAbort && this.audio === audio) {
                this.lastWordIdx = -1;
                audio.currentTime = 0;
                void audio.play();
              }
            }, pauseAfterMs);
            return;
          }
          if (!this.isLooping) {
            this.audio = null;
            this.scheduleEnd(pauseAfterMs, onEnd);
          }
        };
        audio.onerror = () => {
          this.fallbackWebSpeech(clean, speed, loop, pauseAfterMs, onStart, onWordChange, onEnd);
        };

        await audio.play();
        return;
      } catch {
        if (this.currentAbort) return;
      }
    }

    this.fallbackWebSpeech(clean, speed, loop, pauseAfterMs, onStart, onWordChange, onEnd);
  }

  private fallbackWebSpeech(
    text: string,
    speed: number,
    loop: boolean,
    pauseAfterMs: number,
    onStart?: () => void,
    onWordChange?: (idx: number, timing: WordTiming) => void,
    onEnd?: () => void
  ): void {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      this.scheduleEnd(pauseAfterMs, onEnd);
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = "en-US";
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find(
        (v) => v.lang === "en-US" && /Natural|Ava|Andrew|Aria|Samantha|Google US/i.test(v.name)
      ) ||
      voices.find((v) => v.lang.startsWith("en-US")) ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utt.voice = preferred;
    utt.rate = Math.max(0.5, Math.min(2.0, speed));

    const words = text.split(/\s+/).filter(Boolean);
    let cursor = 0;

    utt.onstart = () => onStart?.();
    utt.onboundary = (ev) => {
      if (!onWordChange || ev.name !== "word") return;
      const charIdx = ev.charIndex;
      const slice = text.slice(charIdx);
      const wordMatch = slice.match(/^\S+/);
      if (wordMatch) {
        const w = wordMatch[0];
        const foundIdx = words.findIndex((item, idx) => idx >= cursor && item.includes(w.slice(0, 3)));
        if (foundIdx >= 0) {
          cursor = foundIdx;
          onWordChange(foundIdx, { word: w, offset_ms: 0, duration_ms: 200 });
        }
      }
    };
    utt.onend = () => {
      if (this.currentAbort) return;
      if (this.isLooping && loop) {
        this.pauseTimerId = window.setTimeout(() => {
          this.pauseTimerId = null;
          if (!this.currentAbort) {
            this.fallbackWebSpeech(text, speed, true, pauseAfterMs, onStart, onWordChange, onEnd);
          }
        }, pauseAfterMs);
      } else {
        this.scheduleEnd(pauseAfterMs, onEnd);
      }
    };
    window.speechSynthesis.speak(utt);
  }

  setPlaybackRate(speed: number): void {
    if (this.audio) {
      this.audio.playbackRate = Math.max(0.5, Math.min(2.0, speed));
    }
  }
}

export const ttsPlayer = new UnifiedTTSPlayer();
