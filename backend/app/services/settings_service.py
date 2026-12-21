from __future__ import annotations

import re
import time
from typing import Any

import httpx
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.config import settings
from app.models import AppSetting, Book, TTSCache

SECRET_FIELDS: set[str] = {
    "gemini_api_key",
    "openai_api_key",
    "anthropic_api_key",
    "openai_tts_api_key",
    "oxford_app_key",
    "dict_custom_api_key",
}

CONFIGURABLE_FIELDS: tuple[str, ...] = (
    "llm_provider",
    "gemini_api_key",
    "gemini_model",
    "openai_api_key",
    "openai_base_url",
    "openai_model",
    "anthropic_api_key",
    "anthropic_model",
    "tts_default_engine",
    "edge_tts_voice",
    "gemini_tts_model",
    "gemini_tts_voice",
    "openai_tts_base_url",
    "openai_tts_api_key",
    "openai_tts_model",
    "openai_tts_voice",
    "pdf_engine",
    "default_generation_mode",
    "gemini_prompt_template",
    "dict_provider",
    "oxford_app_id",
    "oxford_app_key",
    "dict_custom_api_url",
    "dict_custom_api_key",
    "match_word_forms",
    "dict_ai_fallback_enabled",
    "appreciation_labels",
)

# Capture .env / environment startup defaults so reset restores cleanly
ENV_DEFAULTS: dict[str, str] = {
    field: str(getattr(settings, field, "")) for field in CONFIGURABLE_FIELDS
}


def mask_secret(val: str) -> str:
    if not val:
        return ""
    if len(val) <= 8:
        return "•" * len(val)
    return f"{val[:4]}••••{val[-4:]}"


def mask_database_url(url: str) -> str:
    return re.sub(r"://([^:/@]+):([^@]+)@", r"://\1:••••@", url)


def load_runtime_settings(db: Session) -> None:
    rows = list(db.scalars(select(AppSetting)).all())
    for row in rows:
        if row.key in CONFIGURABLE_FIELDS:
            setattr(settings, row.key, row.value)


def get_masked_settings(db: Session) -> dict[str, Any]:
    overrides_count = db.scalar(select(func.count()).select_from(AppSetting)) or 0
    books_count = db.scalar(select(func.count()).select_from(Book)) or 0
    tts_cache_count = db.scalar(select(func.count()).select_from(TTSCache)) or 0

    return {
        "llm_provider": settings.llm_provider,
        "gemini_model": settings.gemini_model,
        "has_gemini_api_key": bool(settings.gemini_api_key),
        "gemini_api_key_masked": mask_secret(settings.gemini_api_key),
        "openai_base_url": settings.openai_base_url,
        "openai_model": settings.openai_model,
        "has_openai_api_key": bool(settings.openai_api_key),
        "openai_api_key_masked": mask_secret(settings.openai_api_key),
        "anthropic_model": settings.anthropic_model,
        "has_anthropic_api_key": bool(settings.anthropic_api_key),
        "anthropic_api_key_masked": mask_secret(settings.anthropic_api_key),
        "tts_default_engine": settings.tts_default_engine,
        "edge_tts_voice": settings.edge_tts_voice,
        "gemini_tts_model": settings.gemini_tts_model,
        "gemini_tts_voice": settings.gemini_tts_voice,
        "openai_tts_base_url": settings.openai_tts_base_url,
        "openai_tts_model": settings.openai_tts_model,
        "openai_tts_voice": settings.openai_tts_voice,
        "has_openai_tts_api_key": bool(settings.openai_tts_api_key),
        "openai_tts_api_key_masked": mask_secret(settings.openai_tts_api_key),
        "pdf_engine": settings.pdf_engine,
        "default_generation_mode": settings.default_generation_mode,
        "gemini_prompt_template": settings.gemini_prompt_template,
        "dict_provider": settings.dict_provider,
        "oxford_app_id": settings.oxford_app_id,
        "has_oxford_app_key": bool(settings.oxford_app_key),
        "oxford_app_key_masked": mask_secret(settings.oxford_app_key),
        "dict_custom_api_url": settings.dict_custom_api_url,
        "has_dict_custom_api_key": bool(settings.dict_custom_api_key),
        "dict_custom_api_key_masked": mask_secret(settings.dict_custom_api_key),
        "match_word_forms": settings.match_word_forms == "true",
        "dict_ai_fallback_enabled": settings.dict_ai_fallback_enabled == "true",
        "appreciation_labels": settings.appreciation_labels,
        "system": {
            "database_masked": mask_database_url(settings.database_url),
            "data_dir": str(settings.data_dir),
            "books_count": books_count,
            "tts_cache_count": tts_cache_count,
            "overrides_count": overrides_count,
        },
    }


def _upsert_setting(db: Session, key: str, value: str) -> None:
    row = db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value
    setattr(settings, key, value)


def update_runtime_settings(db: Session, patch: dict[str, Any]) -> dict[str, Any]:
    for key in CONFIGURABLE_FIELDS:
        if key not in patch:
            continue
        val = patch[key]
        if val is None:
            continue
        _upsert_setting(db, key, str(val).strip())

    # Optional explicit clear flags for secret fields
    for secret_key in SECRET_FIELDS:
        if patch.get(f"clear_{secret_key}") is True:
            _upsert_setting(db, secret_key, "")

    db.commit()
    return get_masked_settings(db)


def reset_runtime_settings(db: Session) -> dict[str, Any]:
    db.execute(delete(AppSetting))
    db.commit()
    for key, default_val in ENV_DEFAULTS.items():
        setattr(settings, key, default_val)
    return get_masked_settings(db)


def test_llm_connection(overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    ov = overrides or {}
    provider = (ov.get("llm_provider") or settings.llm_provider or "mock").lower()
    t0 = time.perf_counter()

    if provider == "mock":
        return {
            "ok": True,
            "provider": "mock",
            "model": "built-in-mock",
            "latency_ms": 1,
            "message": "内置 Mock 引擎就绪（免 API Key，可完整生成双体裁样例注释与连线）",
        }

    if provider == "gemini":
        api_key = ov.get("gemini_api_key") or settings.gemini_api_key
        model = ov.get("gemini_model") or settings.gemini_model
        if not api_key:
            return {
                "ok": False,
                "provider": "gemini",
                "model": model,
                "latency_ms": 0,
                "message": "请先填写 Gemini API Key。",
            }
        try:
            from google import genai

            client = genai.Client(api_key=api_key)
            interaction = client.interactions.create(
                model=model,
                input="Reply with exactly one word: OK",
            )
            ms = int((time.perf_counter() - t0) * 1000)
            reply = (interaction.output_text or "").strip()[:60]
            return {
                "ok": True,
                "provider": "gemini",
                "model": model,
                "latency_ms": ms,
                "message": f"Gemini 连接成功 ({model}): {reply or 'OK'}",
            }
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            return {
                "ok": False,
                "provider": "gemini",
                "model": model,
                "latency_ms": ms,
                "message": f"Gemini 测试失败：{exc}",
            }

    if provider == "openai":
        api_key = ov.get("openai_api_key") or settings.openai_api_key
        base_url = (ov.get("openai_base_url") or settings.openai_base_url).rstrip("/")
        model = ov.get("openai_model") or settings.openai_model
        is_local = "localhost" in base_url or "127.0.0.1" in base_url or "host.docker.internal" in base_url
        if not api_key and not is_local:
            return {
                "ok": False,
                "provider": "openai",
                "model": model,
                "latency_ms": 0,
                "message": "请先填写 OpenAI 兼容 API Key（本地 Ollama/vLLM 除外）。",
            }
        try:
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            resp = httpx.post(
                f"{base_url}/chat/completions",
                headers=headers,
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": "Reply with OK"}],
                    "max_tokens": 8,
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            ms = int((time.perf_counter() - t0) * 1000)
            reply = resp.json()["choices"][0]["message"]["content"].strip()[:60]
            return {
                "ok": True,
                "provider": "openai",
                "model": model,
                "latency_ms": ms,
                "message": f"接口连通成功 ({model}): {reply or 'OK'}",
            }
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            return {
                "ok": False,
                "provider": "openai",
                "model": model,
                "latency_ms": ms,
                "message": f"OpenAI 兼容接口失败：{exc}",
            }

    if provider == "anthropic":
        api_key = ov.get("anthropic_api_key") or settings.anthropic_api_key
        model = ov.get("anthropic_model") or settings.anthropic_model
        if not api_key:
            return {
                "ok": False,
                "provider": "anthropic",
                "model": model,
                "latency_ms": 0,
                "message": "请先填写 Anthropic API Key。",
            }
        try:
            resp = httpx.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "max_tokens": 16,
                    "messages": [{"role": "user", "content": "Reply with OK"}],
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            ms = int((time.perf_counter() - t0) * 1000)
            reply = resp.json()["content"][0]["text"].strip()[:60]
            return {
                "ok": True,
                "provider": "anthropic",
                "model": model,
                "latency_ms": ms,
                "message": f"Claude 连接成功 ({model}): {reply or 'OK'}",
            }
        except Exception as exc:
            ms = int((time.perf_counter() - t0) * 1000)
            return {
                "ok": False,
                "provider": "anthropic",
                "model": model,
                "latency_ms": ms,
                "message": f"Anthropic 测试失败：{exc}",
            }

    return {
        "ok": False,
        "provider": provider,
        "model": "",
        "latency_ms": 0,
        "message": f"未知的 LLM 提供商：{provider}",
    }
