from __future__ import annotations

import base64
import hashlib
import io
import re
import struct
import wave
from pathlib import Path
from typing import Any

import edge_tts
import httpx
from sqlalchemy.orm import Session

from app.config import settings
from app.models import TTSCache


def compute_tts_cache_key(engine: str, voice: str, text: str) -> str:
    normalized = re.sub(r"\s+", " ", text.strip())
    raw = f"{engine}|{voice}|{normalized}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def _estimate_word_timings(text: str, total_ms: int) -> list[dict[str, Any]]:
    words = re.findall(r"\S+", text)
    if not words or total_ms <= 0:
        return []
    total_chars = sum(max(1, len(w)) for w in words)
    cursor = 0.0
    timings: list[dict[str, Any]] = []
    for w in words:
        dur = total_ms * (max(1, len(w)) / total_chars)
        timings.append(
            {
                "word": w,
                "offset_ms": int(round(cursor)),
                "duration_ms": max(40, int(round(dur))),
            }
        )
        cursor += dur
    return timings


def _wav_duration_ms(wav_bytes: bytes) -> int:
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if rate > 0:
                return int(round((frames / rate) * 1000))
    except Exception:
        pass
    return 0


def _build_silent_wav(duration_ms: int = 450, sample_rate: int = 24000) -> bytes:
    num_samples = int(sample_rate * (duration_ms / 1000.0))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        # Subtle low-amplitude sine pulse so browsers recognize valid audible PCM
        frames = bytearray()
        for i in range(num_samples):
            val = 0 if i > 1200 else int(300 * (1.0 - i / 1200))
            frames.extend(struct.pack("<h", val))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


async def _synthesize_edge_tts(text: str, voice: str) -> tuple[bytes, str, list[dict[str, Any]], int]:
    last_exc: Exception | None = None
    for attempt in range(2):
        try:
            communicate = edge_tts.Communicate(text=text, voice=voice, boundary="WordBoundary")
            audio_chunks: list[bytes] = []
            timings: list[dict[str, Any]] = []
            max_end_ms = 0

            async for chunk in communicate.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio_chunks.append(chunk["data"])
                elif ctype == "WordBoundary":
                    offset_ms = int(chunk.get("offset", 0) / 10_000)
                    dur_ms = int(chunk.get("duration", 0) / 10_000)
                    max_end_ms = max(max_end_ms, offset_ms + dur_ms)
                    timings.append(
                        {
                            "word": chunk.get("text", ""),
                            "offset_ms": offset_ms,
                            "duration_ms": dur_ms,
                        }
                    )

            audio_bytes = b"".join(audio_chunks)
            if not audio_bytes:
                raise RuntimeError("Edge-TTS returned empty audio stream")
            if max_end_ms == 0:
                max_end_ms = max(400, len(text.split()) * 360)
            if not timings:
                timings = _estimate_word_timings(text, max_end_ms)
            return audio_bytes, ".mp3", timings, max_end_ms
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                continue
    raise last_exc or RuntimeError("Edge-TTS failed")


def _synthesize_gemini_tts(
    text: str,
    voice: str,
    style: str,
) -> tuple[bytes, str, list[dict[str, Any]], int]:
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured")

    from google import genai

    client = genai.Client(api_key=settings.gemini_api_key, http_options={"api_version": "v1beta"})
    interaction = client.interactions.create(
        model=settings.gemini_tts_model,
        input=[
            {
                "type": "user_input",
                "content": [
                    {
                        "type": "text",
                        "text": text,
                        "annotations": [
                            {
                                "type": "speech_metadata",
                                "style": style,
                            }
                        ],
                    }
                ],
            }
        ],
        response_format={
            "type": "audio",
            "mime_type": "audio/wav",
            "sample_rate": 24000,
        },
        generation_config={
            "speech_config": [{"voice": voice}],
        },
    )
    if not interaction.output_audio or not interaction.output_audio.data:
        raise RuntimeError("Gemini TTS did not return audio data")

    wav_bytes = base64.b64decode(interaction.output_audio.data)
    dur_ms = _wav_duration_ms(wav_bytes) or max(400, len(text.split()) * 380)
    timings = _estimate_word_timings(text, dur_ms)
    return wav_bytes, ".wav", timings, dur_ms


def _synthesize_openai_tts(text: str, voice: str) -> tuple[bytes, str, list[dict[str, Any]], int]:
    if not settings.openai_tts_base_url:
        raise RuntimeError("OPENAI_TTS_BASE_URL is not configured")
    headers = {"Content-Type": "application/json"}
    if settings.openai_tts_api_key:
        headers["Authorization"] = f"Bearer {settings.openai_tts_api_key}"
    url = settings.openai_tts_base_url.rstrip("/") + "/audio/speech"
    resp = httpx.post(
        url,
        headers=headers,
        json={
            "model": settings.openai_tts_model,
            "voice": voice,
            "input": text,
            "response_format": "mp3",
        },
        timeout=60.0,
    )
    resp.raise_for_status()
    audio_bytes = resp.content
    dur_ms = max(400, len(text.split()) * 360)
    return audio_bytes, ".mp3", _estimate_word_timings(text, dur_ms), dur_ms


class TTSService:
    async def synthesize(
        self,
        db: Session,
        text: str,
        engine: str | None = None,
        voice: str | None = None,
        style: str = "natural, clear American English narration",
    ) -> dict[str, Any]:
        clean_text = re.sub(r"\s+", " ", text.strip())
        if not clean_text:
            raise ValueError("TTS text cannot be empty")

        resolved_engine = (engine or settings.tts_default_engine or "edge").lower()
        if resolved_engine == "gemini":
            resolved_voice = voice or settings.gemini_tts_voice
        elif resolved_engine == "openai":
            resolved_voice = voice or settings.openai_tts_voice
        elif resolved_engine == "mock":
            resolved_voice = voice or "mock-en-US"
        else:
            resolved_engine = "edge"
            resolved_voice = voice or settings.edge_tts_voice

        cache_key = compute_tts_cache_key(resolved_engine, resolved_voice, clean_text)
        cached_row = db.get(TTSCache, cache_key)
        if cached_row and Path(cached_row.audio_path).is_file():
            mime = "audio/wav" if cached_row.audio_path.endswith(".wav") else "audio/mpeg"
            return {
                "cache_key": cache_key,
                "engine": cached_row.engine,
                "voice": cached_row.voice,
                "audio_url": f"/api/tts/audio/{cache_key}",
                "mime_type": mime,
                "duration_ms": cached_row.duration_ms,
                "word_timings": cached_row.word_timings,
                "cached": True,
            }

        if resolved_engine == "mock":
            dur = max(350, len(clean_text.split()) * 220)
            audio_bytes = _build_silent_wav(dur)
            ext = ".wav"
            timings = _estimate_word_timings(clean_text, dur)
            dur_ms = dur
        elif resolved_engine == "gemini":
            audio_bytes, ext, timings, dur_ms = _synthesize_gemini_tts(clean_text, resolved_voice, style)
        elif resolved_engine == "openai":
            audio_bytes, ext, timings, dur_ms = _synthesize_openai_tts(clean_text, resolved_voice)
        else:
            audio_bytes, ext, timings, dur_ms = await _synthesize_edge_tts(clean_text, resolved_voice)

        settings.tts_dir.mkdir(parents=True, exist_ok=True)
        out_path = settings.tts_dir / f"{cache_key}{ext}"
        out_path.write_bytes(audio_bytes)

        if cached_row is None:
            cached_row = TTSCache(
                cache_key=cache_key,
                engine=resolved_engine,
                voice=resolved_voice,
                audio_path=str(out_path),
                word_timings=timings,
                duration_ms=dur_ms,
            )
            db.add(cached_row)
        else:
            cached_row.audio_path = str(out_path)
            cached_row.word_timings = timings
            cached_row.duration_ms = dur_ms
        db.commit()

        mime = "audio/wav" if ext == ".wav" else "audio/mpeg"
        return {
            "cache_key": cache_key,
            "engine": resolved_engine,
            "voice": resolved_voice,
            "audio_url": f"/api/tts/audio/{cache_key}",
            "mime_type": mime,
            "duration_ms": dur_ms,
            "word_timings": timings,
            "cached": False,
        }


tts_service = TTSService()
