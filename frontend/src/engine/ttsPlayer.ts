import { api } from "../api/client";

type SpeakOptions = {
  text: string;
  speed: number;
  engine?: string;
  loop?: boolean;
  onStart?: () => void;
  onEnd?: () => void;
};

class UnifiedTTSPlayer {
  private audio: HTMLAudioElement | null = null;
  private isLooping = false;
  private currentAbort = false;

  stop(): void {
    this.currentAbort = true;
    this.isLooping = false;
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.audio = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  async speak({ text, speed, engine = "edge", loop = false, onStart, onEnd }: SpeakOptions): Promise<void> {
    this.stop();
    this.currentAbort = false;
    this.isLooping = loop;
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) {
      onEnd?.();
      return;
    }

    // Try backend unified US-English TTS proxy & cache first
    if (engine !== "browser") {
      try {
        const res = await api.synthesizeTTS({ text: clean, engine });
        if (this.currentAbort) return;

        const audio = new Audio(res.audio_url);
        audio.playbackRate = Math.max(0.5, Math.min(2.0, speed));
        audio.loop = loop;
        this.audio = audio;

        audio.onplay = () => onStart?.();
        audio.onended = () => {
          if (!this.isLooping) {
            this.audio = null;
            onEnd?.();
          }
        };
        audio.onerror = () => {
          this.fallbackWebSpeech(clean, speed, loop, onStart, onEnd);
        };

        await audio.play();
        return;
      } catch {
        if (this.currentAbort) return;
      }
    }

    this.fallbackWebSpeech(clean, speed, loop, onStart, onEnd);
  }

  private fallbackWebSpeech(
    text: string,
    speed: number,
    loop: boolean,
    onStart?: () => void,
    onEnd?: () => void
  ): void {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onEnd?.();
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    utt.lang = "en-US";
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => v.lang === "en-US" && /Natural|Ava|Andrew|Aria|Samantha|Google US/i.test(v.name)) ||
      voices.find((v) => v.lang.startsWith("en-US")) ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utt.voice = preferred;
    utt.rate = Math.max(0.5, Math.min(2.0, speed));

    utt.onstart = () => onStart?.();
    utt.onend = () => {
      if (this.currentAbort) return;
      if (this.isLooping && loop) {
        this.fallbackWebSpeech(text, speed, true, onStart, onEnd);
      } else {
        onEnd?.();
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
