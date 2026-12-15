from __future__ import annotations

from app.config import settings
from app.services.settings_service import load_runtime_settings, reset_runtime_settings


def test_runtime_settings_crud_masking_and_diagnostics(client, db_session):
    reset_runtime_settings(db_session)

    # 1. GET /api/settings returns defaults with system stats
    res = client.get("/api/settings")
    assert res.status_code == 200
    data = res.json()
    assert data["llm_provider"] == "mock"
    assert data["has_gemini_api_key"] is False
    assert "system" in data

    # 2. PATCH updates runtime settings & persists in PostgreSQL/DB
    patch_res = client.patch(
        "/api/settings",
        json={
            "llm_provider": "openai",
            "openai_api_key": "sk-test-secret-12345678",
            "openai_base_url": "https://api.deepseek.com/v1",
            "openai_model": "deepseek-chat",
            "edge_tts_voice": "en-US-AndrewMultilingualNeural",
            "default_generation_mode": "novel",
        },
    )
    assert patch_res.status_code == 200
    patched = patch_res.json()
    assert patched["llm_provider"] == "openai"
    assert patched["has_openai_api_key"] is True
    assert patched["openai_api_key_masked"] == "sk-t••••5678"
    assert "sk-test-secret-12345678" not in str(patched)
    assert settings.edge_tts_voice == "en-US-AndrewMultilingualNeural"

    # Simulate container restart: clear in-memory value and reload from DB
    settings.edge_tts_voice = "en-US-AvaMultilingualNeural"
    load_runtime_settings(db_session)
    assert settings.edge_tts_voice == "en-US-AndrewMultilingualNeural"
    assert settings.openai_api_key == "sk-test-secret-12345678"

    # 3. Omitting secret preserves it; explicit clear removes it
    patch_keep = client.patch("/api/settings", json={"openai_model": "gpt-4o-mini"})
    assert patch_keep.json()["has_openai_api_key"] is True

    patch_clear = client.patch("/api/settings", json={"clear_openai_api_key": True})
    assert patch_clear.json()["has_openai_api_key"] is False

    # 4. Diagnostics endpoints
    llm_mock = client.post("/api/settings/test-llm", json={"llm_provider": "mock"})
    assert llm_mock.status_code == 200
    assert llm_mock.json()["ok"] is True

    llm_missing = client.post("/api/settings/test-llm", json={"llm_provider": "gemini"})
    assert llm_missing.status_code == 200
    assert llm_missing.json()["ok"] is False
    assert "Key" in llm_missing.json()["message"]

    tts_test = client.post("/api/settings/test-tts", json={"engine": "mock"})
    assert tts_test.status_code == 200
    assert tts_test.json()["ok"] is True
    assert tts_test.json()["audio_url"].startswith("/api/tts/audio/")

    # 5. Reset restores defaults
    reset_res = client.post("/api/settings/reset")
    assert reset_res.status_code == 200
    assert reset_res.json()["llm_provider"] == "mock"
    assert reset_res.json()["system"]["overrides_count"] == 0
