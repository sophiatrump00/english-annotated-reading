from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.services.settings_service import (
    get_masked_settings,
    reset_runtime_settings,
    test_llm_connection,
    update_runtime_settings,
)
from app.tts.service import tts_service

router = APIRouter(prefix="/api/settings", tags=["settings"])


class SettingsPatchRequest(BaseModel):
    llm_provider: Literal["mock", "gemini", "openai", "anthropic"] | None = None
    gemini_api_key: str | None = None
    clear_gemini_api_key: bool | None = None
    gemini_model: str | None = None
    openai_api_key: str | None = None
    clear_openai_api_key: bool | None = None
    openai_base_url: str | None = None
    openai_model: str | None = None
    anthropic_api_key: str | None = None
    clear_anthropic_api_key: bool | None = None
    anthropic_model: str | None = None

    tts_default_engine: Literal["edge", "gemini", "openai", "browser", "mock"] | None = None
    edge_tts_voice: str | None = None
    gemini_tts_model: str | None = None
    gemini_tts_voice: str | None = None
    openai_tts_base_url: str | None = None
    openai_tts_api_key: str | None = None
    clear_openai_tts_api_key: bool | None = None
    openai_tts_model: str | None = None
    openai_tts_voice: str | None = None

    pdf_engine: Literal["pymupdf4llm", "docling"] | None = None
    default_generation_mode: Literal["article", "novel"] | None = None
    gemini_prompt_template: str | None = None

    dict_provider: Literal["auto", "oxford", "wiktionary", "free_only", "custom"] | None = None
    oxford_app_id: str | None = None
    oxford_app_key: str | None = None
    clear_oxford_app_key: bool | None = None
    dict_custom_api_url: str | None = None
    dict_custom_api_key: str | None = None
    clear_dict_custom_api_key: bool | None = None
    match_word_forms: Literal["true", "false"] | None = None
    dict_ai_fallback_enabled: str | None = None
    appreciation_labels: str | None = None


class TestDictionaryRequest(BaseModel):
    word: str = "impenetrable"
    provider: str | None = None
    oxford_app_id: str | None = None
    oxford_app_key: str | None = None
    dict_custom_api_url: str | None = None
    dict_custom_api_key: str | None = None


class TestLLMRequest(BaseModel):
    llm_provider: str | None = None
    gemini_api_key: str | None = None
    gemini_model: str | None = None
    openai_api_key: str | None = None
    openai_base_url: str | None = None
    openai_model: str | None = None
    anthropic_api_key: str | None = None
    anthropic_model: str | None = None


class TestTTSRequest(BaseModel):
    engine: str | None = None
    voice: str | None = None
    text: str = "Welcome to your quiet English reading space."


@router.get("")
def read_settings(db: Session = Depends(get_db)) -> dict[str, Any]:
    return get_masked_settings(db)


@router.patch("")
def save_settings(req: SettingsPatchRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    return update_runtime_settings(db, req.model_dump(exclude_unset=True))


@router.post("/reset")
def reset_settings(db: Session = Depends(get_db)) -> dict[str, Any]:
    return reset_runtime_settings(db)


@router.post("/test-llm")
def test_llm(req: TestLLMRequest | None = None) -> dict[str, Any]:
    return test_llm_connection(req.model_dump(exclude_none=True) if req else None)


@router.post("/test-dictionary")
async def test_dictionary(req: TestDictionaryRequest | None = None) -> dict[str, Any]:
    from app.services.dictionary_service import lookup_word_online

    payload = req or TestDictionaryRequest()
    res = await lookup_word_online(
        payload.word.strip() or "impenetrable",
        modules=["zh", "en", "morphology", "etymology"],
        provider_override=payload.provider,
        oxford_app_id_override=payload.oxford_app_id,
        oxford_app_key_override=payload.oxford_app_key,
        custom_url_override=payload.dict_custom_api_url,
        custom_key_override=payload.dict_custom_api_key,
    )
    ok = bool(res.get("zh_glosses") or res.get("meanings"))
    status = res.get("provider_status", {})
    return {
        "ok": ok,
        "word": res.get("word"),
        "lemma": res.get("lemma"),
        "source": res.get("source"),
        "provider_status": status,
        "zh_count": len(res.get("zh_glosses") or []),
        "en_count": len(res.get("meanings") or []),
        "sample_zh": (res.get("zh_glosses") or [None])[0],
        "has_morphology": (res.get("morphology") or {}).get("status") == "ok",
        "has_etymology": (res.get("etymology") or {}).get("status") == "ok",
        "message": (
            f"查词成功（来源：{res.get('source') or 'none'}，中文义项 {len(res.get('zh_glosses') or [])} 条，英文释义 {len(res.get('meanings') or [])} 条）"
            if ok
            else f"未获取到释义：{res.get('error_message') or status}"
        ),
    }


@router.post("/test-tts")
async def test_tts(req: TestTTSRequest | None = None, db: Session = Depends(get_db)) -> dict[str, Any]:
    payload = req or TestTTSRequest()
    engine = (payload.engine or settings.tts_default_engine or "edge").lower()
    if engine == "browser":
        return {
            "ok": True,
            "engine": "browser",
            "voice": "en-US",
            "audio_url": "",
            "cached": False,
            "message": "已选浏览器原生 Web Speech API（离线兜底）",
        }
    try:
        res = await tts_service.synthesize(
            db=db,
            text=payload.text,
            engine=engine,
            voice=payload.voice,
        )
        return {
            "ok": True,
            "engine": res["engine"],
            "voice": res["voice"],
            "audio_url": res["audio_url"],
            "cached": res["cached"],
            "message": f"语音合成成功（{res['engine']} · {res['voice']}）",
        }
    except Exception as exc:
        return {
            "ok": False,
            "engine": engine,
            "voice": payload.voice or "",
            "audio_url": "",
            "cached": False,
            "message": f"TTS 测试失败：{exc}",
        }
