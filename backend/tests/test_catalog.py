import json
from pathlib import Path

import httpx
import pytest
from sqlalchemy import select

from app.config import settings
from app.models import Annotation, Book, CatalogImport
from app.services.catalog import Catalog, inspect_source
from app.services.catalog_sources import discover, git_blob, pairs

TEXT = b"# Sample novel\nby Writer\n\n## Chapter 1\n\nAlice waited quietly.\n"
ANN = {"category_key": "vocab", "chapter_index": 0, "paragraph_id": "c01-p001",
       "exact": "waited", "note": "initial", "state": "edited"}


@pytest.fixture
def catalog_dir(tmp_path, monkeypatch):
    root = tmp_path / "books"
    root.mkdir()
    monkeypatch.setattr(settings, "books_dir", root)
    monkeypatch.setattr(settings, "catalog_github", "")
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    return root


def write_pair(root, ann=ANN):
    (root / "story.md").write_bytes(TEXT)
    pack = {"annotations": [ann]}
    (root / "story.full.ann.json").write_text(json.dumps(pack))
    return discover()[0][0]


def test_discovery_whole_books():
    files = {"story/story.md", "story/ch01.txt", "story/story.ann.json", "story/story.full.ann.json",
             "story/chapters/ch02.txt", "README.md", "work.pdf", "some.py", "../unsafe.md", "other.txt"}
    assert list(pairs(files)) == [("other.txt", None), ("story/story.md", "story/story.full.ann.json")]


def test_manual_sync_preserves_edits_and_progress(db_session, catalog_dir, client):
    db = db_session
    src = write_pair(catalog_dir)
    assert inspect_source(db, src)["state"] == "new"
    assert not db.scalar(select(Book))
    assert inspect_source(db, src, selected=True)["action"] == "new"
    assert inspect_source(db, src, automatic=True)["state"] == "ready"
    book = db.scalars(select(Book)).one()
    assert db.scalars(select(Annotation)).one().state == "edited"
    book.reading_progress = {"fraction": 0.55}
    db.commit()
    src = write_pair(catalog_dir, {**ANN, "note": "remote change"})
    assert inspect_source(db, src, automatic=True)["action"] == "update"
    db.expire_all()
    assert db.scalars(select(Annotation)).one().note == "initial"
    assert book.reading_progress["fraction"] == 0.55
    path = Path(book.epub_path)
    path.unlink()
    assert inspect_source(db, src, automatic=True)["action"] == "repair"
    assert path.exists()
    url = f"/api/books/{book.id}/reader/chapters/"
    assert 'data-pid="c01-p001"' in client.get(url+"0").text
    assert client.get(url+"23").status_code == 404
    assert client.delete(f"/api/books/{book.id}").status_code == 200
    assert inspect_source(db, src, automatic=True)["state"] == "removed"
    assert not db.scalar(select(Book))
    assert inspect_source(db, src, selected=True)["action"] == "removed"
    assert len(list(db.scalars(select(Book)))) == 1


def test_mismatched_pack_and_text_revision(db_session, catalog_dir):
    db = db_session
    bad = write_pair(catalog_dir, {**ANN, "exact": "missing"})
    with pytest.raises(ValueError):
        inspect_source(db, bad, automatic=True)
    assert not db.scalar(select(Book))
    assert not db.scalar(select(CatalogImport))
    assert not list(settings.epubs_dir.glob("*.epub"))
    src = write_pair(catalog_dir)
    inspect_source(db, src, automatic=True)
    (catalog_dir / "story.md").write_bytes(TEXT + b"\nAnother paragraph.\n")
    revision = discover()[0][0]
    assert inspect_source(db, revision, automatic=True)["state"] == "edition"
    assert len(list(db.scalars(select(Book)))) == 1
    inspect_source(db, revision, selected=True)
    assert len(list(db.scalars(select(Book)))) == 2


def test_remote_pull_cached_offline_and_local_fallback(catalog_dir, monkeypatch):
    monkeypatch.setattr(settings, "catalog_github", "author/project")
    content = {"books/remote.md": TEXT, "books/remote.full.ann.json": b'{"annotations":[]}'}
    calls = []
    offline = False

    def respond(request):
        assert request.method == "GET"
        calls.append(request.url.host)
        if offline:
            raise httpx.ConnectError("offline")
        if request.url.host == "api.github.com":
            entries = [dict(path=k, sha=git_blob(v), mode="100644", type="blob") for k, v in content.items()]
            return httpx.Response(200, json={"sha": "a"*40, "tree": entries})
        assert request.url.host == "raw.githubusercontent.com"
        return httpx.Response(200, content=content[request.url.path.split("/", 4)[4]])

    original = httpx.Client
    monkeypatch.setattr(httpx, "Client", lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    sources, errors = discover()
    assert not errors and sources[0].text.read_bytes() == TEXT
    assert calls.count("raw.githubusercontent.com") == 2
    assert not discover()[1]
    assert calls.count("raw.githubusercontent.com") == 2
    offline = True
    (catalog_dir / "local.md").write_bytes(TEXT)
    cached, errors = discover()
    assert errors and {s.key for s in cached} == {"local.md", "remote.md"}
    assert cached[-1].pack.read_bytes() == content["books/remote.full.ann.json"]


def test_no_parallel_scan(monkeypatch):
    cat = Catalog()
    monkeypatch.setattr(settings, "catalog_on_start", False)
    assert not cat.start("startup")
    with cat._lock:
        assert not cat.start("sync")
