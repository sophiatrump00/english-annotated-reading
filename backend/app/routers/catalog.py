from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.services.catalog import catalog

router = APIRouter(prefix="/api/catalog", tags=["catalog"])


class Selection(BaseModel):
    keys: list[str] = Field(min_length=1, max_length=500)


@router.get("")
def status():
    return catalog.status()


@router.post("/import", status_code=202)
def import_selected(selection: Selection):
    if not catalog.start("import", tuple(selection.keys)):
        raise HTTPException(409, "正在检查书目，请稍后再试")
    return catalog.status()


@router.post("/{action}", status_code=202)
def check(action: Literal["startup", "check", "sync"]):
    if not catalog.start(action) and action != "startup":
        raise HTTPException(409, "正在检查书目，请稍后再试")
    return catalog.status()
