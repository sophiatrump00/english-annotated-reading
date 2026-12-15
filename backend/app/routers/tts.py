from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import TTSCache
from app.schemas import TTSSynthesizeRequest, TTSSynthesizeResponse
from app.tts.service import tts_service

router = APIRouter(prefix="/api/tts", tags=["tts"])


@router.post("/synthesize", response_model=TTSSynthesizeResponse)
async def synthesize_speech(req: TTSSynthesizeRequest, db: Session = Depends(get_db)):
    try:
        result = await tts_service.synthesize(
            db=db,
            text=req.text,
            engine=req.engine,
            voice=req.voice,
            style=req.style,
        )
        return TTSSynthesizeResponse(**result)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"TTS provider unavailable: {exc}") from exc


@router.get("/audio/{cache_key}")
def get_cached_audio(cache_key: str, db: Session = Depends(get_db)):
    row = db.get(TTSCache, cache_key)
    if not row:
        raise HTTPException(status_code=404, detail="Cached audio not found")
    path = Path(row.audio_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Cached audio file missing on disk")
    media_type = "audio/wav" if path.suffix.lower() == ".wav" else "audio/mpeg"
    return FileResponse(path=path, media_type=media_type)


@router.get("/voices")
def list_tts_voices():
    return {
        "default_engine": settings.tts_default_engine,
        "engines": {
            "edge": [
                {"id": "en-US-AvaMultilingualNeural", "label": "Ava (US Female · Natural)"},
                {"id": "en-US-AndrewMultilingualNeural", "label": "Andrew (US Male · Warm)"},
                {"id": "en-US-JennyNeural", "label": "Jenny (US Female · Crisp)"},
            ],
            "gemini": [
                {"id": "Kore", "label": "Kore (Gemini 3.8 TTS · Balanced)", "model": settings.gemini_tts_model},
                {"id": "Puck", "label": "Puck (Gemini 3.8 TTS · Expressive)", "model": settings.gemini_tts_model},
            ],
        },
    }
