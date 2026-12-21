from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.config import settings
from app.database import SessionLocal, engine
from app.models import Base, seed_default_legend_categories
from app.routers import books, catalog, settings as settings_router, study_pack, tts, vocab
from app.services.settings_service import load_runtime_settings
from app.services.catalog import catalog as book_catalog


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.epubs_dir.mkdir(parents=True, exist_ok=True)
    settings.tts_dir.mkdir(parents=True, exist_ok=True)
    # Ensure schema exists if running without external migration (e.g. dev mode)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_default_legend_categories(db)
        load_runtime_settings(db)
    book_catalog.start("startup")
    yield


app = FastAPI(
    title="English Annotated Reading API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(books.router)
app.include_router(catalog.router)
app.include_router(study_pack.router)
app.include_router(tts.router)
app.include_router(settings_router.router)
app.include_router(vocab.router)


@app.get("/api/health")
def health_check():
    db_ok = False
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            db_ok = True
    except Exception:
        db_ok = False
    return {
        "status": "ok" if db_ok else "degraded",
        "database": "connected" if db_ok else "unreachable",
        "llm_provider": settings.llm_provider,
        "tts_default_engine": settings.tts_default_engine,
    }


static_root = Path(settings.static_dir)
if static_root.is_dir():
    assets_dir = static_root / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        candidate = static_root / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        index_file = static_root / "index.html"
        if index_file.is_file():
            return FileResponse(index_file)
        raise HTTPException(status_code=404, detail="Not found")
