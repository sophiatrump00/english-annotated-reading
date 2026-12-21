from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "postgresql+psycopg://postgres:postgres@db:5432/annotated_reading"
    data_dir: Path = Path("./data")
    static_dir: Path = Path("/app/static")
    samples_dir: Path = Path("/app/samples")

    books_dir: Path = Path("./books")
    catalog_on_start: bool = False
    catalog_github: str = ""
    catalog_branch: str = "main"

    # LLM settings
    llm_provider: str = "mock"  # mock | gemini | openai | anthropic
    gemini_api_key: str = ""
    gemini_model: str = "gemini-4-hydrogen"

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"

    anthropic_api_key: str = ""
    anthropic_model: str = "claude-3-5-sonnet-latest"

    # TTS settings
    tts_default_engine: str = "edge"  # edge | gemini | openai | mock
    edge_tts_voice: str = "en-US-AvaMultilingualNeural"
    gemini_tts_model: str = "gemini-3.8-flash-lite-tts"
    gemini_tts_voice: str = "Kore"

    openai_tts_base_url: str = ""
    openai_tts_api_key: str = ""
    openai_tts_model: str = "kokoro"
    openai_tts_voice: str = "af_bella"

    # Ingestion settings
    pdf_engine: str = "pymupdf4llm"  # pymupdf4llm | docling
    default_generation_mode: str = "article"  # article | novel

    # Online EN->ZH dictionary settings (no local offline dictionary database)
    dict_provider: str = "auto"  # auto | oxford | wiktionary | free_only | custom
    oxford_app_id: str = ""
    oxford_app_key: str = ""
    dict_custom_api_url: str = ""
    dict_custom_api_key: str = ""
    match_word_forms: str = "true"
    dict_ai_fallback_enabled: str = "false"  # "true" | "false"

    # Global editable appreciation card section labels (JSON string)
    appreciation_labels: str = (
        '{"section_title":"文笔妙处赏析",'
        '"plain_rewrite":"平淡写法",'
        '"original_sentence":"作者原句",'
        '"why_it_works":"妙处拆解",'
        '"takeaway":"可借鉴笔法"}'
    )

    # Gemini Web intensive-reading prompt template
    gemini_prompt_template: str = (
        "我正在精读《{book_title}》。请帮我深度解析以下选段/词句：\n\n"
        "【目标片段】\n{selection}\n\n"
        "【所在段落上下文】\n{context}\n\n"
        "请用清晰紧凑的 Markdown 格式输出：\n"
        "1. **语境释义与核心意象**（结合上下文说明为何用此词/句式）\n"
        "2. **语法主干与从句切分**（若是长难句请标出主谓宾及修饰关系）\n"
        "3. **地道译文**（自然流畅的中文）\n"
        "4. **常见搭配与 1 句可迁移仿写例句**"
    )

    @property
    def epubs_dir(self) -> Path:
        return self.data_dir / "epubs"

    @property
    def tts_dir(self) -> Path:
        return self.data_dir / "tts"


settings = Settings()
