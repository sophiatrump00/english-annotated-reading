"""Real-browser end-to-end regression tests using Playwright Chromium.

Covers the 9 browser-side failure modes documented in reading-quality-review.html
against an isolated uvicorn process + temporary SQLite DB + built frontend/dist.
Never touches ./data or the running port 8080 production container.
"""
from __future__ import annotations

import io
import os
import socket
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import httpx
import pytest

playwright = pytest.importorskip("playwright.sync_api")

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _wait_ready(url: str, timeout: float = 20.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            r = httpx.get(f"{url}/api/health", timeout=1.0)
            if r.status_code == 200:
                return
        except Exception:
            pass
        time.sleep(0.2)
    raise RuntimeError(f"Test server at {url} did not become ready within {timeout}s")


@pytest.fixture(scope="module")
def e2e_server(tmp_path_factory):
    if not FRONTEND_DIST.is_dir() or not (FRONTEND_DIST / "index.html").is_file():
        pytest.skip("frontend/dist not built")

    tmp_dir = tmp_path_factory.mktemp("ear_e2e")
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "DATABASE_URL": f"sqlite:///{tmp_dir / 'e2e.db'}",
        "DATA_DIR": str(tmp_dir),
        "STATIC_DIR": str(FRONTEND_DIST),
        "LLM_PROVIDER": "mock",
        "TTS_DEFAULT_ENGINE": "mock",
        "CATALOG_ON_START": "false",
    }
    log_file = open(tmp_dir / "uvicorn.log", "w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=str(Path(__file__).resolve().parents[1]),
        env=env,
        stdout=log_file,
        stderr=subprocess.STDOUT,
    )
    try:
        _wait_ready(base_url)
        yield base_url
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        log_file.close()


@pytest.fixture(scope="module")
def browser():
    # Reuse host-cached Chromium binary if default playwright revision isn't installed
    fallback_chrome = Path.home() / ".cache/ms-playwright/chromium-1200/chrome-linux64/chrome"
    with playwright.sync_playwright() as p:
        try:
            b = p.chromium.launch()
        except Exception:
            if fallback_chrome.is_file():
                b = p.chromium.launch(executable_path=str(fallback_chrome))
            else:
                raise
        yield b
        b.close()


def _create_sample_book(base_url: str, title: str, text: str, study_pack: dict, mode: str = "novel") -> dict:
    r = httpx.post(
        f"{base_url}/api/books/from-text",
        json={
            "title": title,
            "generation_mode": mode,
            "auto_generate": False,
            "text": text,
            "study_pack": study_pack,
        },
        timeout=15.0,
    )
    r.raise_for_status()
    return r.json()["book"]


def _count_svg_marks(page) -> int:
    """Count drawn overlayer annotation shapes via foliate-view's public renderer API."""
    n = page.evaluate(
        """() => {
            const view = document.querySelector('foliate-view');
            const contents = view?.renderer?.getContents?.() || [];
            let count = 0;
            for (const c of contents) {
                const svg = c?.overlayer?.element;
                if (svg) {
                    count += svg.querySelectorAll('line, path, rect, polygon, polyline').length;
                }
            }
            return count;
        }"""
    )
    return int(n or 0)


def _wait_svg_marks(page, timeout: float = 3.5) -> int:
    deadline = time.monotonic() + timeout
    marks = _count_svg_marks(page)
    while marks == 0 and time.monotonic() < deadline:
        page.wait_for_timeout(150)
        marks = _count_svg_marks(page)
    return marks


def _open_book_from_library(page, base_url: str, title: str) -> None:
    page.goto(base_url, wait_until="networkidle")
    card = page.locator(".book-card", has_text=title).first
    card.wait_for(state="visible", timeout=10000)
    card.locator("button", has_text="阅读").click()
    page.locator(".foliate-stage").wait_for(state="visible", timeout=10000)
    # Wait for EPUB overlay message to disappear
    page.locator(".stage-overlay-msg").wait_for(state="hidden", timeout=10000)


def _select_text_in_reader(page, target_text: str) -> bool:
    for frame in page.frames:
        if frame == page.main_frame:
            continue
        try:
            ok = frame.evaluate(
                """(needle) => {
                    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                    let node = walker.nextNode();
                    while (node) {
                        const val = node.nodeValue || '';
                        const idx = val.indexOf(needle);
                        if (idx >= 0) {
                            const r = document.createRange();
                            r.setStart(node, idx);
                            r.setEnd(node, idx + needle.length);
                            const sel = window.getSelection();
                            sel.removeAllRanges();
                            sel.addRange(r);
                            document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                            return true;
                        }
                        node = walker.nextNode();
                    }
                    return false;
                }""",
                target_text,
            )
            if ok:
                return True
        except Exception:
            pass
    return False


def _click_mark_in_reader(page, target_text: str) -> bool:
    for frame in page.frames:
        if frame == page.main_frame:
            continue
        try:
            rect = frame.evaluate(
                """(needle) => {
                    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                    let node = walker.nextNode();
                    while (node) {
                        const val = node.nodeValue || '';
                        const idx = val.indexOf(needle);
                        if (idx >= 0) {
                            const r = document.createRange();
                            r.setStart(node, idx);
                            r.setEnd(node, idx + needle.length);
                            const b = r.getBoundingClientRect();
                            if (b.width > 0 && b.height > 0) {
                                return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
                            }
                        }
                        node = walker.nextNode();
                    }
                    return null;
                }""",
                target_text,
            )
            if rect:
                frame.evaluate(
                    """({x, y}) => {
                        const el = document.elementFromPoint(x, y) || document.body;
                        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
                    }""",
                    rect,
                )
                return True
        except Exception:
            pass
    return False


def _build_cover_epub_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("mimetype", b"application/epub+zip", compress_type=zipfile.ZIP_STORED)
        zf.writestr(
            "META-INF/container.xml",
            '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
            '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        )
        zf.writestr(
            "OEBPS/content.opf",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">'
            '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">'
            '<dc:identifier id="uid">urn:uuid:e2e-cover-1</dc:identifier>'
            '<dc:title>E2E Cover EPUB</dc:title><dc:language>en</dc:language></metadata>'
            '<manifest>'
            '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
            '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>'
            '<item id="img" href="cover.png" media-type="image/png"/>'
            '</manifest>'
            '<spine><itemref idref="cover"/><itemref idref="ch1"/></spine></package>',
        )
        zf.writestr(
            "OEBPS/nav.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
            '<head><title>TOC</title></head><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">Ch 1</a></li></ol></nav></body></html>',
        )
        zf.writestr(
            "OEBPS/cover.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Cover</title></head>'
            '<body><div><img src="cover.png" alt="Cover"/></div></body></html>',
        )
        zf.writestr(
            "OEBPS/ch1.xhtml",
            '<?xml version="1.0" encoding="utf-8"?>'
            '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Ch 1</title></head>'
            '<body><h1>Chapter 1</h1><p>Mr. Dursley made drills and smiled proudly.</p></body></html>',
        )
        # 1x1 PNG bytes
        zf.writestr(
            "OEBPS/cover.png",
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
            b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82",
        )
    return buf.getvalue()


def test_reopen_marks_persist_and_iframe_esc(e2e_server, browser):
    """Issues 02 & 10: light-reading marks survive repeated reopens; Esc inside iframe closes popover."""
    _create_sample_book(
        e2e_server,
        "E2E Reopen Book",
        "# Chapter 1\n\nMr. Dursley made drills in the morning.\n\nThey didn\u2019t hold with such nonsense.\n",
        {
            "annotations": [
                {
                    "category_key": "nuance",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "drills",
                    "short_gloss": "钻具",
                    "note": "公司生产的机械钻具。",
                },
                {
                    "category_key": "idiom",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p002",
                    "exact": "didn\u2019t hold with",
                    "short_gloss": "不赞同",
                    "note": "常用于否定语境。",
                },
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        for attempt in range(4):
            _open_book_from_library(page, e2e_server, "E2E Reopen Book")
            marks = _wait_svg_marks(page, timeout=3.5)
            assert marks > 0, f"attempt {attempt + 1}: expected SVG marks > 0 after open/reopen, got {marks}"
            if attempt < 3:
                page.get_by_role("button", name="返回书架").or_(page.locator(".back-btn")).first.click()
                page.locator(".book-card", has_text="E2E Reopen Book").wait_for(state="visible", timeout=8000)

        # Click 'drills' mark -> QuickGlossPopover shows '钻具'
        assert _click_mark_in_reader(page, "drills")
        popover = page.locator(".quick-gloss-popover")
        popover.wait_for(state="visible", timeout=5000)
        assert "钻具" in popover.inner_text()

        # Dispatch Escape inside the iframe document -> popover closes
        iframe_dispatched = False
        for frame in page.frames:
            if frame == page.main_frame:
                continue
            try:
                frame.evaluate("() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
                iframe_dispatched = True
            except Exception:
                pass
        assert iframe_dispatched
        popover.wait_for(state="hidden", timeout=4000)
    finally:
        ctx.close()


def test_offline_selection_matches_local_chinese_and_phrase(e2e_server, browser):
    """Issue 05: selecting drills & hold with works offline immediately and matches enclosing idiom."""
    _create_sample_book(
        e2e_server,
        "E2E Local Select Book",
        "# Chapter 1\n\nMr. Dursley made drills.\n\nThey didn\u2019t hold with such nonsense.\n",
        {
            "annotations": [
                {
                    "category_key": "nuance",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "drills",
                    "short_gloss": "钻具",
                    "note": "机械钻具",
                },
                {
                    "category_key": "idiom",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p002",
                    "exact": "didn\u2019t hold with",
                    "short_gloss": "很不以为然",
                    "note": "否定语境常用",
                },
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        dict_calls = []

        def abort_dict(route):
            dict_calls.append(route.request.url)
            route.fulfill(status=503, content_type="application/json", body='{"detail":"offline"}')

        page.route("**/api/dictionary/**", abort_dict)
        _open_book_from_library(page, e2e_server, "E2E Local Select Book")
        page.wait_for_timeout(700)

        assert _select_text_in_reader(page, "drills")
        card = page.locator(".quick-lookup-card")
        card.wait_for(state="visible", timeout=5000)
        assert "钻具" in card.inner_text()
        assert len(dict_calls) == 0, f"expected zero online dictionary calls for local match, got {dict_calls}"

        # Select multi-word sub-phrase 'hold with' -> matches enclosing 'didn’t hold with'
        assert _select_text_in_reader(page, "hold with")
        page.wait_for_timeout(300)
        text = card.inner_text()
        assert "didn\u2019t hold with" in text
        assert "很不以为然" in text
        assert "持有" not in text
    finally:
        ctx.close()


def test_appreciation_503_draft_preserved_and_retry_persists(e2e_server, browser):
    """Issue 03: failed appreciation edit keeps draft & retry button after closing and reopening card."""
    _create_sample_book(
        e2e_server,
        "E2E Draft Book",
        "# Chapter 1\n\nNo owls flew past the house that bright morning.\n",
        {
            "annotations": [
                {
                    "category_key": "rhetoric",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "No owls flew past the house",
                    "short_gloss": "反讽留白",
                    "note": "原始笔记",
                    "extra_data": {
                        "appreciation": {
                            "craft_tags": ["冷面幽默"],
                            "plain_rewrite": "It was a normal morning.",
                            "why_it_works": "原始拆解文本",
                            "takeaway": "暗示反常",
                        }
                    },
                }
            ]
        },
        mode="article",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    fail_patch = {"flag": True}

    def handle_patch(route):
        if route.request.method == "PATCH" and fail_patch["flag"]:
            route.fulfill(status=503, content_type="application/json", body='{"detail":"temporary failure"}')
        else:
            route.continue_()

    page.route("**/api/annotations/**", handle_patch)
    try:
        _open_book_from_library(page, e2e_server, "E2E Draft Book")
        page.wait_for_timeout(700)

        # Select appreciation card from checklist
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".appreciation-card").wait_for(state="visible", timeout=5000)

        # Edit why_it_works and click 完成 while PATCH returns 503
        page.locator(".craft-why .inline-edit-trigger").click()
        ta = page.locator(".craft-why textarea")
        ta.fill("草稿新拆解内容-503")
        page.locator(".craft-why button", has_text="完成").click()
        page.locator("button", has_text="保存失败·重试").wait_for(state="visible", timeout=5000)

        # Navigate back to checklist and reopen card -> draft & retry button MUST survive
        page.locator("button", has_text="本页清单").click()
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".appreciation-card").wait_for(state="visible", timeout=5000)
        assert "草稿新拆解内容-503" in page.locator(".craft-why").inner_text()
        retry_btn = page.locator("button", has_text="保存失败·重试")
        retry_btn.wait_for(state="visible", timeout=4000)

        # Allow PATCH to succeed and retry -> persisted after reload
        fail_patch["flag"] = False
        retry_btn.click()
        page.locator(".save-status-pill.saved").wait_for(state="visible", timeout=5000)

        page.reload(wait_until="networkidle")
        _open_book_from_library(page, e2e_server, "E2E Draft Book")
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".appreciation-card").wait_for(state="visible", timeout=5000)
        assert "草稿新拆解内容-503" in page.locator(".craft-why").inner_text()
    finally:
        ctx.close()


def test_offline_download_failure_not_reported_ready_and_single_edit_no_conflict(e2e_server, browser):
    """Issue 06: incomplete offline download does not report ready; single offline edit doesn't self-conflict."""
    _create_sample_book(
        e2e_server,
        "E2E Offline Book",
        "# Chapter 1\n\nChapter one text with drills.\n\n# Chapter 2\n\nChapter two text.\n\n# Chapter 3\n\nChapter three text.\n",
        {
            "annotations": [
                {
                    "category_key": "rhetoric",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "Chapter one text with drills.",
                    "short_gloss": "首章示例",
                    "extra_data": {
                        "appreciation": {
                            "craft_tags": ["示例"],
                            "plain_rewrite": "One.",
                            "why_it_works": "初始离线拆解",
                            "takeaway": "记住",
                        }
                    },
                }
            ]
        },
        mode="article",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers="block")
    page = ctx.new_page()
    try:
        # Block chapters 1 and 2 with 503 during offline download
        def block_ch(route):
            route.fulfill(status=503, content_type="application/json", body='{"detail":"offline"}')

        page.route("**/study-pack/chapters/1", block_ch)
        page.route("**/study-pack/chapters/2", block_ch)

        _open_book_from_library(page, e2e_server, "E2E Offline Book")
        page.wait_for_timeout(600)

        page.locator("button", has_text="外观").first.click()
        page.locator("button", has_text="下载整书供离线阅读").click()
        notice = page.locator(".floating-popover .notice-text")
        notice.wait_for(state="visible", timeout=8000)
        msg = notice.inner_text()
        assert "整书离线包已就绪" not in msg, f"should NOT claim ready when chapters failed: {msg}"
        assert "未完成" in msg
        page.locator("button[aria-label='关闭外观面板']").click()

        # Simulate offline edit once -> reconnect -> NO self-conflict banner
        ctx.set_offline(True)
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".craft-why .inline-edit-trigger").click()
        page.locator(".craft-why textarea").fill("单次离线编辑不冲突")
        page.locator(".craft-why button", has_text="完成").click()
        page.wait_for_timeout(500)

        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        page.wait_for_timeout(1200)
        assert page.locator(".conflict-banner").count() == 0
    finally:
        ctx.close()


def test_whole_book_notes_and_appreciation_pagination(e2e_server, browser):
    """Issue 07: whole-book notes persist on reopen; appreciations paginate past 100 items."""
    lines = ["# Chapter 1\n"]
    anns = []
    for i in range(1, 106):
        pid = f"c01-p{i:03d}"
        sent = f"Distinct literary sentence number {i:03d} shines softly."
        lines.append(sent)
        anns.append(
            {
                "category_key": "rhetoric",
                "chapter_index": 0,
                "paragraph_id": pid,
                "exact": sent,
                "short_gloss": f"赏析-{i:03d}",
            }
        )
    _create_sample_book(
        e2e_server,
        "E2E Notes 105",
        "\n\n".join(lines),
        {"annotations": anns},
        mode="article",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Notes 105")
        page.wait_for_timeout(700)

        # Open left sidebar -> 笔记 -> 全书总结 -> create note
        page.keyboard.press("[")
        page.locator(".drawer-tab-btn", has_text="笔记").click()
        page.locator(".left-drawer button", has_text="全书总结").click()
        page.locator(".left-drawer button", has_text="复述模板").click()
        page.locator(".left-drawer textarea").fill("我的全书总结内容-E2E")
        page.locator(".left-drawer button", has_text="完成").click()
        page.wait_for_timeout(400)

        # Return to library and reopen -> whole-book note MUST still appear
        page.get_by_role("button", name="返回书架").or_(page.locator(".back-btn")).first.click()
        _open_book_from_library(page, e2e_server, "E2E Notes 105")
        page.keyboard.press("[")
        page.locator(".drawer-tab-btn", has_text="笔记").click()
        page.locator(".left-drawer button", has_text="全书总结").click()
        page.locator(".left-drawer", has_text="我的全书总结内容-E2E").wait_for(state="visible", timeout=5000)

        # Switch to 佳句赏析 -> paginate past 100 items to reach all 105
        page.locator(".left-drawer button", has_text="佳句赏析").click()
        page.locator(".left-drawer", has_text="全书共 105 张").wait_for(state="visible", timeout=5000)
        load_more = page.locator(".left-drawer button", has_text="加载更多")
        while load_more.count() > 0 and load_more.first.is_visible():
            load_more.first.click()
            page.wait_for_timeout(400)
        count = page.locator(".left-drawer .checklist-item.appreciation-item").count()
        assert count == 105, f"expected all 105 appreciation items after pagination, got {count}"
    finally:
        ctx.close()


def test_global_search_jumps_to_paragraph_without_cfi(e2e_server, browser):
    """Issue 08: global search without CFI lands on target paragraph c02-p040 instead of chapter start."""
    ch2_paras = []
    for i in range(1, 46):
        if i == 40:
            ch2_paras.append(f"Deep inside the impenetrable thicket of paragraph forty, shadows gathered quietly.")
        else:
            ch2_paras.append(f"Paragraph {i:02d} contains ordinary narrative filler text to span many pages across chapter two.")
    text = "# Chapter 1\n\nOpening chapter paragraph.\n\n# Chapter 2\n\n" + "\n\n".join(ch2_paras)
    _create_sample_book(
        e2e_server,
        "E2E Search Jump Book",
        text,
        {
            "annotations": [
                {
                    "category_key": "vocab",
                    "chapter_index": 1,
                    "paragraph_id": "c02-p040",
                    "exact": "impenetrable",
                    "short_gloss": "密不透风的",
                }
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        page.goto(e2e_server, wait_until="networkidle")
        page.keyboard.press("Control+k")
        search_input = page.locator(".cmd-input")
        search_input.wait_for(state="visible", timeout=5000)
        search_input.fill("impenetrable")
        hit = page.locator(".cmd-item", has_text="impenetrable").first
        hit.wait_for(state="visible", timeout=5000)
        hit.click()
        page.locator(".foliate-stage").wait_for(state="visible", timeout=10000)
        page.locator(".stage-overlay-msg").wait_for(state="hidden", timeout=10000)
        page.wait_for_timeout(1200)

        in_viewport = False
        for frame in page.frames:
            if frame == page.main_frame:
                continue
            try:
                ok = frame.evaluate(
                    """() => {
                        const el = document.querySelector('[data-pid="c02-p040"]');
                        if (!el) return false;
                        const r = el.getBoundingClientRect();
                        const vw = window.innerWidth || document.documentElement.clientWidth;
                        const vh = window.innerHeight || document.documentElement.clientHeight;
                        return r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh;
                    }"""
                )
                if ok:
                    in_viewport = True
                    break
            except Exception:
                pass
        assert in_viewport, "expected paragraph c02-p040 to be visible inside viewport after search jump"
    finally:
        ctx.close()


def test_native_epub_with_cover_renders_annotations(e2e_server, browser):
    """Issue 08: native EPUB with image cover (spine 0) renders ch1 annotations on spine 1."""
    epub_bytes = _build_cover_epub_bytes()
    r = httpx.post(
        f"{e2e_server}/api/books/upload",
        files={"file": ("e2e_cover.epub", epub_bytes, "application/epub+zip")},
        data={"generation_mode": "novel", "auto_generate": "false"},
        timeout=15.0,
    )
    r.raise_for_status()
    book_id = r.json()["book"]["id"]
    httpx.post(
        f"{e2e_server}/api/books/{book_id}/annotations",
        json={
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p002",
            "exact": "drills",
            "short_gloss": "钻具",
        },
        timeout=10.0,
    ).raise_for_status()

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Cover EPUB")
        # Navigate next to move off cover (spine 0) to chapter 1 (spine 1) if needed
        page.wait_for_timeout(500)
        if _count_svg_marks(page) == 0:
            page.locator("button[aria-label='下一页']").click()
            page.wait_for_timeout(800)
        marks = _wait_svg_marks(page, timeout=3.5)
        assert marks > 0, f"expected SVG marks > 0 on ch1 of cover EPUB, got {marks}"
    finally:
        ctx.close()


def test_mobile_scrolled_inspector_collapsed_and_viewport_scoped(e2e_server, browser):
    """Issue 10: at 390x844 in scrolled intensive mode, inspector stays collapsed & checklist clips to viewport."""
    paras = [f"Paragraph {i:02d} discusses careful urban planning and design details." for i in range(1, 61)]
    anns = [
        {"category_key": "rhetoric", "chapter_index": 0, "paragraph_id": "c01-p001", "exact": paras[0], "short_gloss": "首段佳句"},
        {"category_key": "rhetoric", "chapter_index": 0, "paragraph_id": "c01-p055", "exact": paras[54], "short_gloss": "远段佳句"},
    ]
    book = _create_sample_book(
        e2e_server,
        "E2E Mobile Scroll",
        "# Chapter 1\n\n" + "\n\n".join(paras),
        {"annotations": anns},
        mode="article",
    )
    httpx.patch(
        f"{e2e_server}/api/books/{book['id']}",
        json={"preferences": {"mode": "intensive", "flow": "scrolled"}},
        timeout=10.0,
    ).raise_for_status()

    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Mobile Scroll")
        page.wait_for_timeout(700)
        # Mobile intensive mode must NOT auto-open the inspector drawer
        assert page.locator(".inspector-pane").count() == 0

        # Open checklist manually via ']' shortcut
        page.keyboard.press("]")
        pane = page.locator(".inspector-pane")
        pane.wait_for(state="visible", timeout=5000)
        txt = pane.inner_text()
        assert "c01-p001" in txt
        assert "c01-p055" not in txt, f"distant paragraph c01-p055 leaked into mobile viewport checklist: {txt}"
    finally:
        ctx.close()


def _select_occurrence_in_reader(page, target_text: str, occurrence_index: int = 0) -> bool:
    for frame in page.frames:
        if frame == page.main_frame:
            continue
        try:
            ok = frame.evaluate(
                """({needle, occIdx}) => {
                    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
                    let seen = 0;
                    let node = walker.nextNode();
                    while (node) {
                        const val = node.nodeValue || '';
                        let start = 0;
                        while (true) {
                            const idx = val.indexOf(needle, start);
                            if (idx === -1) break;
                            if (seen === occIdx) {
                                const r = document.createRange();
                                r.setStart(node, idx);
                                r.setEnd(node, idx + needle.length);
                                const sel = window.getSelection();
                                sel.removeAllRanges();
                                sel.addRange(r);
                                document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                                return true;
                            }
                            seen += 1;
                            start = idx + needle.length;
                        }
                        node = walker.nextNode();
                    }
                    return false;
                }""",
                {"needle": target_text, "occIdx": occurrence_index},
            )
            if ok:
                return True
        except Exception:
            pass
    return False


def test_offline_conflict_choose_server_clears_draft_and_non_conflict_clears_pending(e2e_server, browser):
    """Recheck issue 01: choosing server version clears draft & retry; non-conflict sync clears pending."""
    book = _create_sample_book(
        e2e_server,
        "E2E Conflict Sync Book",
        "# Chapter 1\n\nNo owls flew past the house that bright morning.\n",
        {
            "annotations": [
                {
                    "category_key": "rhetoric",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "No owls flew past the house",
                    "short_gloss": "反讽留白",
                    "note": "初始笔记",
                    "extra_data": {
                        "appreciation": {
                            "craft_tags": ["冷面幽默"],
                            "plain_rewrite": "It was normal.",
                            "why_it_works": "初始拆解文本",
                            "takeaway": "留白",
                        }
                    },
                }
            ]
        },
        mode="article",
    )
    ann_id = httpx.get(f"{e2e_server}/api/books/{book['id']}/study-pack", timeout=10.0).json()["annotations"][0]["id"]

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Conflict Sync Book")
        page.wait_for_timeout(600)

        # Part A: Non-conflict offline edit -> reconnect 200 -> reopen has NO 未保存/待同步
        ctx.set_offline(True)
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".craft-why .inline-edit-trigger").click()
        page.locator(".craft-why textarea").fill("无冲突离线新稿")
        page.locator(".craft-why button", has_text="完成").click()
        page.wait_for_timeout(400)

        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        page.wait_for_timeout(1200)
        assert page.locator(".conflict-banner").count() == 0

        # Close and reopen card -> must show new text and NO 未保存 / 待同步 / 重试
        page.locator("button", has_text="本页清单").click()
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".appreciation-card").wait_for(state="visible", timeout=5000)
        assert "无冲突离线新稿" in page.locator(".craft-why").inner_text()
        assert page.locator("button", has_text="重试").count() == 0
        pill_txt = page.locator(".save-status-pill").inner_text()
        assert "未保存" not in pill_txt and "待同步" not in pill_txt

        # Part B: Conflict offline edit -> other client updates -> choose 采用服务端版本
        ctx.set_offline(True)
        page.locator(".craft-why .inline-edit-trigger").click()
        page.locator(".craft-why textarea").fill("离线冲突稿")
        page.locator(".craft-why button", has_text="完成").click()
        page.wait_for_timeout(400)

        # Another device updates same field on server
        time.sleep(0.05)
        r_other = httpx.patch(
            f"{e2e_server}/api/annotations/{ann_id}",
            json={"extra_data": {"appreciation": {"why_it_works": "来自另一台设备"}}, "merge_extra_data": True},
            timeout=10.0,
        )
        r_other.raise_for_status()

        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        banner = page.locator(".conflict-banner")
        banner.wait_for(state="visible", timeout=6000)

        # Choose server version
        banner.locator("button", has_text="采用服务端版本").click()
        banner.wait_for(state="hidden", timeout=5000)
        page.wait_for_timeout(500)

        # Open card MUST immediately show server text with NO retry button
        assert "来自另一台设备" in page.locator(".craft-why").inner_text()
        assert "离线冲突稿" not in page.locator(".craft-why").inner_text()
        assert page.locator("button", has_text="重试").count() == 0

        # Close and reopen card -> still server text, NO 未保存 / 待同步 / 重试
        page.locator("button", has_text="本页清单").click()
        page.locator(".checklist-item.appreciation-item").first.click()
        page.locator(".appreciation-card").wait_for(state="visible", timeout=5000)
        assert "来自另一台设备" in page.locator(".craft-why").inner_text()
        assert page.locator("button", has_text="重试").count() == 0
        pill_txt2 = page.locator(".save-status-pill").inner_text()
        assert "未保存" not in pill_txt2 and "待同步" not in pill_txt2

        # Server still holds "来自另一台设备"
        srv = httpx.get(f"{e2e_server}/api/books/{book['id']}/study-pack", timeout=10.0).json()["annotations"][0]
        assert srv["extra_data"]["appreciation"]["why_it_works"] == "来自另一台设备"
    finally:
        ctx.close()


def test_offline_jump_to_unread_chapter_after_download(e2e_server, browser):
    """Recheck issue 03: after full offline download, going offline and jumping to unread chapter renders HTML."""
    _create_sample_book(
        e2e_server,
        "E2E Offline Jump Book",
        "# Chapter 1\n\nOpening chapter one sentence.\n\n# Chapter 2\n\nQuiet middle chapter two.\n\n# Chapter 3\n\nUnvisited chapter three features peculiar owls in the mist.\n",
        {
            "annotations": [
                {
                    "category_key": "nuance",
                    "chapter_index": 2,
                    "paragraph_id": "c03-p001",
                    "exact": "peculiar",
                    "short_gloss": "奇特的",
                }
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Offline Jump Book")
        page.wait_for_timeout(700)

        # Download full offline pack (must include reader/chapters HTML)
        page.locator("button", has_text="外观").first.click()
        page.locator("button", has_text="下载整书供离线阅读").click()
        notice = page.locator(".floating-popover .notice-text")
        notice.wait_for(state="visible", timeout=10000)
        assert "整书离线包已就绪" in notice.inner_text(), f"unexpected status: {notice.inner_text()}"
        page.locator("button[aria-label='关闭外观面板']").click()

        # Go offline WITHOUT closing reader and jump straight to Chapter 3 via TOC
        ctx.set_offline(True)
        page.keyboard.press("[")
        toc_ch3 = page.locator(".left-drawer button, .left-drawer a", has_text="Chapter 3").first
        toc_ch3.wait_for(state="visible", timeout=5000)
        toc_ch3.click()
        page.wait_for_timeout(1200)

        iframe_text = ""
        for frame in page.frames:
            if frame == page.main_frame:
                continue
            try:
                t = frame.evaluate("() => document.body?.innerText || ''")
                if t:
                    iframe_text += "\n" + t
            except Exception:
                pass
        assert "peculiar owls" in iframe_text, f"expected chapter 3 text offline, got: {iframe_text!r}"
        assert '"detail"' not in iframe_text, f"raw JSON error rendered in reader: {iframe_text!r}"
        assert _wait_svg_marks(page, timeout=3.5) > 0
    finally:
        ctx.close()


def test_same_paragraph_duplicate_drills_selection(e2e_server, browser):
    """Recheck issue 04: selecting 1st vs 2nd 'drills' in the same paragraph shows distinct meanings."""
    _create_sample_book(
        e2e_server,
        "E2E Duplicate Drills",
        "# Chapter 1\n\nHe sold drills for digging. The army used drills for training.\n",
        {
            "annotations": [
                {
                    "category_key": "nuance",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "drills",
                    "prefix": "He sold ",
                    "suffix": " for digging.",
                    "context_sentence": "He sold drills for digging.",
                    "short_gloss": "钻具",
                    "note": "机械工具",
                },
                {
                    "category_key": "nuance",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "drills",
                    "prefix": "The army used ",
                    "suffix": " for training.",
                    "context_sentence": "The army used drills for training.",
                    "short_gloss": "操练",
                    "note": "军事训练",
                },
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Duplicate Drills")
        page.wait_for_timeout(700)

        assert _select_occurrence_in_reader(page, "drills", 0)
        card = page.locator(".quick-lookup-card")
        card.wait_for(state="visible", timeout=5000)
        assert "钻具" in card.inner_text()
        assert "操练" not in card.inner_text()

        assert _select_occurrence_in_reader(page, "drills", 1)
        page.wait_for_timeout(300)
        txt2 = card.inner_text()
        assert "操练" in txt2, f"expected '操练' for 2nd drills, got: {txt2}"
        assert "钻具" not in txt2
    finally:
        ctx.close()


def test_rapid_back_to_library_persists_last_page_progress(e2e_server, browser):
    """Recheck issue 05: turning a page and immediately returning to library saves last page CFI."""
    paras = [
        f"Paragraph {i:02d} tells a vivid story about coastal winds, stone harbors, and brass lanterns glowing through fog."
        for i in range(1, 55)
    ]
    book = _create_sample_book(
        e2e_server,
        "E2E Rapid Progress Book",
        "# Chapter 1\n\n" + "\n\n".join(paras),
        {"annotations": []},
        mode="novel",
    )
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Rapid Progress Book")
        page.wait_for_timeout(700)

        start_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
        page.locator("button[aria-label='下一页']").click()
        # Wait just until foliate reports a new location CFI, then exit within ~100ms
        deadline = time.monotonic() + 3.0
        new_cfi = start_cfi
        while time.monotonic() < deadline:
            new_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
            if new_cfi and new_cfi != start_cfi:
                break
            page.wait_for_timeout(20)
        assert new_cfi and new_cfi != start_cfi

        page.wait_for_timeout(80)
        page.get_by_role("button", name="返回书架").click()
        page.locator(".book-card", has_text="E2E Rapid Progress Book").wait_for(state="visible", timeout=8000)
        page.wait_for_timeout(400)

        stored = httpx.get(f"{e2e_server}/api/books/{book['id']}", timeout=10.0).json()["reading_progress"]["cfi"]
        assert stored == new_cfi, f"expected stored CFI {new_cfi}, got {stored}"

        _open_book_from_library(page, e2e_server, "E2E Rapid Progress Book")
        page.wait_for_timeout(700)
        reopened_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
        assert reopened_cfi == new_cfi
    finally:
        ctx.close()


def test_switching_selection_clears_online_dictionary_loading_state(e2e_server, browser):
    """Recheck issue 06: switching from slow online lookup to local word resets '正在在线查词'."""
    _create_sample_book(
        e2e_server,
        "E2E Dict Loading Reset",
        "# Chapter 1\n\nMr. Dursley was the director of a firm that made drills.\n",
        {
            "annotations": [
                {
                    "category_key": "nuance",
                    "chapter_index": 0,
                    "paragraph_id": "c01-p001",
                    "exact": "drills",
                    "short_gloss": "钻具",
                    "note": "机械钻具",
                }
            ]
        },
        mode="novel",
    )

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    # Delay dictionary lookup asynchronously in the browser so we don't block Playwright's sync loop
    page.add_init_script(
        """() => {
            const origFetch = window.fetch.bind(window);
            window.fetch = (input, init) => {
                const url = typeof input === 'string' ? input : (input && input.url) || '';
                if (url.includes('/api/dictionary/lookup')) {
                    return new Promise((resolve) => {
                        setTimeout(() => {
                            resolve(new Response(
                                JSON.stringify({
                                    term: 'director',
                                    zh_glosses: [{ pos: 'noun', gloss: '主管', source: 'Wiktionary' }],
                                    meanings: [],
                                    external_links: {},
                                }),
                                { status: 200, headers: { 'Content-Type': 'application/json' } }
                            ));
                        }, 1200);
                    });
                }
                return origFetch(input, init);
            };
        }"""
    )
    try:
        _open_book_from_library(page, e2e_server, "E2E Dict Loading Reset")
        page.wait_for_timeout(700)

        # Start slow lookup on 'director'
        assert _select_text_in_reader(page, "director")
        card = page.locator(".quick-lookup-card")
        card.wait_for(state="visible", timeout=5000)
        assert "正在在线查词" in card.inner_text()

        # Before response arrives, switch to local 'drills'
        assert _select_text_in_reader(page, "drills")
        page.wait_for_timeout(250)
        txt_now = card.inner_text()
        assert "钻具" in txt_now
        assert "正在在线查词" not in txt_now
        assert "查更多在线义项" in txt_now

        # Wait past delayed 'director' response -> still clean
        page.wait_for_timeout(1500)
        txt_after = card.inner_text()
        assert "钻具" in txt_after
        assert "主管" not in txt_after
        assert "正在在线查词" not in txt_after
        assert "查更多在线义项" in txt_after
    finally:
        ctx.close()


def _read_offline_queue(page) -> list[dict]:
    return page.evaluate(
        """() => new Promise((resolve) => {
            try {
                const req = indexedDB.open('ear_offline_v1', 1);
                req.onsuccess = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains('mutations')) return resolve([]);
                    const tx = db.transaction('mutations', 'readonly');
                    const getAll = tx.objectStore('mutations').getAll();
                    getAll.onsuccess = () => resolve(getAll.result || []);
                    getAll.onerror = () => resolve([]);
                };
                req.onerror = () => resolve([]);
            } catch {
                resolve([]);
            }
        })"""
    )


def test_offline_reopen_preserves_unsynced_reading_progress(e2e_server, browser):
    """Round 3 issue 1: offline jump to ch3 -> back to library -> reopen offline keeps ch3 CFI."""
    paras_ch1 = [f"Ch1 paragraph {i:02d} about morning tea and bright curtains." for i in range(1, 20)]
    paras_ch2 = [f"Ch2 paragraph {i:02d} about trains rushing past the green valley." for i in range(1, 20)]
    paras_ch3 = [f"Ch3 paragraph {i:02d} about peculiar owls soaring silently at dusk." for i in range(1, 35)]
    text = (
        "# Chapter 1\n\n" + "\n\n".join(paras_ch1)
        + "\n\n# Chapter 2\n\n" + "\n\n".join(paras_ch2)
        + "\n\n# Chapter 3\n\n" + "\n\n".join(paras_ch3)
    )
    book = _create_sample_book(e2e_server, "E2E Offline Reopen Progress", text, {"annotations": []}, mode="novel")

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Offline Reopen Progress")
        page.wait_for_timeout(700)
        page.evaluate("() => navigator.serviceWorker.ready")

        # Download full offline pack while on Chapter 1
        page.locator("button", has_text="外观").first.click()
        page.locator("button", has_text="下载整书供离线阅读").click()
        notice = page.locator(".floating-popover .notice-text")
        notice.wait_for(state="visible", timeout=10000)
        assert "整书离线包已就绪" in notice.inner_text()
        page.locator("button[aria-label='关闭外观面板']").click()

        ch1_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
        assert ch1_cfi

        # Go offline, jump to Chapter 3 and turn one page
        ctx.set_offline(True)
        page.keyboard.press("[")
        toc_ch3 = page.locator(".left-drawer button, .left-drawer a", has_text="Chapter 3").first
        toc_ch3.wait_for(state="visible", timeout=5000)
        toc_ch3.click()
        page.wait_for_timeout(900)
        page.locator("button[aria-label='下一页']").click()
        page.wait_for_timeout(900)

        ch3_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
        assert ch3_cfi and ch3_cfi != ch1_cfi

        queue_before = _read_offline_queue(page)
        prog_before = [m for m in queue_before if m.get("kind") == "progress"]
        assert prog_before and prog_before[0]["payload"]["chapter_index"] == 2
        assert prog_before[0]["payload"]["cfi"] == ch3_cfi

        # Return to library and reopen STILL offline
        page.get_by_role("button", name="返回书架").click()
        card = page.locator(".book-card", has_text="E2E Offline Reopen Progress").first
        card.wait_for(state="visible", timeout=8000)
        card.locator("button", has_text="阅读").click()
        page.locator("foliate-view").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(1400)

        reopened_cfi = page.evaluate("() => document.querySelector('foliate-view')?.lastLocation?.cfi || ''")
        assert reopened_cfi == ch3_cfi, f"expected reopened CFI {ch3_cfi}, got {reopened_cfi}"
        queue_after = _read_offline_queue(page)
        prog_after = [m for m in queue_after if m.get("kind") == "progress"]
        assert prog_after and prog_after[0]["payload"]["chapter_index"] == 2
        assert prog_after[0]["payload"]["cfi"] == ch3_cfi

        # Reconnect -> flush queue and persist Chapter 3 to server
        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        page.wait_for_timeout(300)
        sync_pill = page.locator(".sync-pill")
        if sync_pill.count() > 0 and sync_pill.first.is_visible():
            sync_pill.first.click()
        deadline = time.monotonic() + 5.0
        stored_cfi = ""
        while time.monotonic() < deadline:
            stored_cfi = httpx.get(f"{e2e_server}/api/books/{book['id']}", timeout=10.0).json()["reading_progress"].get("cfi", "")
            if stored_cfi == ch3_cfi:
                break
            page.wait_for_timeout(200)
        assert stored_cfi == ch3_cfi, f"expected server CFI {ch3_cfi}, got {stored_cfi}"
    finally:
        ctx.close()


def test_offline_reload_restores_queued_appreciation_draft_in_card(e2e_server, browser):
    """Round 3 issue 3: offline edit -> offline reload -> card shows queued draft text and '待同步'."""
    text = "# Chapter 1\n\nThe old lantern swayed in the cold harbor wind like a tired sentinel.\n"
    study_pack = {
        "annotations": [
            {
                "category_key": "rhetoric",
                "chapter_index": 0,
                "paragraph_id": "c01-p001",
                "exact": "like a tired sentinel",
                "short_gloss": "像疲惫的哨兵",
                "note": "",
                "extra_data": {
                    "appreciation": {
                        "craft_tags": ["比喻"],
                        "plain_rewrite": "The lantern hung there.",
                        "why_it_works": "初始缓存示例",
                        "takeaway": "拟人化比喻",
                    }
                },
            }
        ]
    }
    book = _create_sample_book(e2e_server, "E2E Offline Draft Reload", text, study_pack, mode="article")

    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_book_from_library(page, e2e_server, "E2E Offline Draft Reload")
        page.wait_for_timeout(700)
        page.evaluate("() => navigator.serviceWorker.ready")

        # Download offline pack
        page.locator("button", has_text="外观").first.click()
        page.locator("button", has_text="下载整书供离线阅读").click()
        notice = page.locator(".floating-popover .notice-text")
        notice.wait_for(state="visible", timeout=10000)
        assert "整书离线包已就绪" in notice.inner_text()
        page.locator("button[aria-label='关闭外观面板']").click()

        # Go offline and edit why_it_works
        ctx.set_offline(True)
        page.locator(".checklist-item", has_text="like a tired sentinel").first.click()
        page.locator(".editable-surface[title*='妙处拆解']").click()
        ta = page.locator("textarea.textarea-ctrl").first
        ta.fill("离线重启草稿-三测")
        ta.blur()
        page.wait_for_timeout(500)
        assert "待同步" in page.locator(".save-status-pill").inner_text()

        # Reload page while offline (falls back to SW cache)
        page.reload(wait_until="domcontentloaded")
        card_off = page.locator(".book-card", has_text="E2E Offline Draft Reload").first
        card_off.wait_for(state="visible", timeout=10000)
        card_off.locator("button", has_text="阅读").click()
        page.locator("foliate-view").wait_for(state="visible", timeout=10000)
        page.wait_for_timeout(900)

        page.locator(".checklist-item", has_text="like a tired sentinel").first.click()
        page.wait_for_timeout(400)
        card_text = page.locator(".editorial-card").inner_text()
        assert "离线重启草稿-三测" in card_text, f"expected draft text after offline reload, got: {card_text}"
        assert "待同步" in page.locator(".save-status-pill").inner_text()

        # Go online and sync via topbar pending button (or automatic flush)
        ctx.set_offline(False)
        page.evaluate("() => window.dispatchEvent(new Event('online'))")
        page.wait_for_timeout(300)
        sync_pill = page.locator(".sync-pill")
        if sync_pill.count() > 0 and sync_pill.first.is_visible():
            sync_pill.first.click()
        deadline = time.monotonic() + 5.0
        why_server = ""
        while time.monotonic() < deadline:
            anns = httpx.get(f"{e2e_server}/api/books/{book['id']}/study-pack", timeout=10.0).json()["annotations"]
            why_server = anns[0]["extra_data"]["appreciation"]["why_it_works"]
            if why_server == "离线重启草稿-三测":
                break
            page.wait_for_timeout(200)
        assert why_server == "离线重启草稿-三测"

        # Online reload confirms server persistence
        page.reload(wait_until="domcontentloaded")
        card_on = page.locator(".book-card", has_text="E2E Offline Draft Reload").first
        card_on.wait_for(state="visible", timeout=10000)
        card_on.locator("button", has_text="阅读").click()
        page.locator(".checklist-item", has_text="like a tired sentinel").first.click()
        page.wait_for_timeout(400)
        assert "离线重启草稿-三测" in page.locator(".editorial-card").inner_text()
    finally:
        ctx.close()



def test_shared_marks_scope_inflection_senses_and_overlap(e2e_server, browser):
    """Use a different book so none of the source rows are in the chapter cache."""
    source = _create_sample_book(
        e2e_server, "Marked source", "# One\n\nRun and take your time. Never mind.", {}
    )
    other = _create_sample_book(
        e2e_server, "Reading repeats",
        "# Two\n\nShe ran to the station. They take care of children. Never mind.\n\nKeep running.", {}
    )

    def mark(exact, gloss, category="vocab", scope="global"):
        resp = httpx.post(
            f"{e2e_server}/api/books/{source['id']}/annotations",
            json={
                "exact": exact, "short_gloss": gloss, "category_key": category,
                "note": "最初的笔记", "sync_scope": scope, "paragraph_id": "c01-p001",
            }
        )
        resp.raise_for_status()
        return resp.json()["id"]

    run = mark("run", "跑步")
    mark("take", "拿走")
    mark("take care of", "照料", "idiom")
    sentence = mark("Never mind.", "没关系", "rhetoric")
    mark("station", "车站", scope="book")
    ctx = browser.new_context(viewport={"width": 1220, "height": 800})
    page = ctx.new_page()
    page.set_default_timeout(5000)
    try:
        _open_book_from_library(page, e2e_server, other["title"])
        assert _wait_svg_marks(page, timeout=6) >= 4
        card = page.get_by_role("dialog", name="我的标记")
        assert _click_mark_in_reader(page, "station")
        assert not card.is_visible()
        assert _click_mark_in_reader(page, "take care of")
        card.get_by_text("照料", exact=True).wait_for()
        card.get_by_role("button", name="take", exact=True).click()
        card.get_by_text("拿走", exact=True).wait_for()
        card.get_by_role("button", name="关闭标记").click()

        assert _click_mark_in_reader(page, "ran")
        card.get_by_text("跑步", exact=True).wait_for()
        assert "最初的笔记" in card.inner_text()
        card.get_by_role("button", name="编辑").click()
        card.get_by_label("笔记").fill("跨书编辑")
        card.get_by_role("button", name="保存").click()
        card.get_by_text("跨书编辑").wait_for()
        card.get_by_role("button", name="新增义项").click()
        card.get_by_label("释义").fill("赶往")
        card.get_by_role("button", name="保存").click()
        card.get_by_text("赶往", exact=True).wait_for()
        stored = httpx.get(f"{e2e_server}/api/books/{other['id']}/study-pack").json()["annotations"]
        assert len(stored) == 1
        assert stored[0]["exact"] == "ran"
        assert stored[0]["context_sentence"] == "She ran to the station."
        assert stored[0]["short_gloss"] == "赶往"
        card.get_by_role("button", name="关闭标记").click()

        assert _click_mark_in_reader(page, "running")
        card.get_by_role("button", name="2. 跑步").click()
        card.get_by_text("跨书编辑").wait_for()
        card.get_by_role("button", name="已掌握", exact=True).click()
        card.wait_for(state="hidden")
        saved = httpx.get(f"{e2e_server}/api/books/{source['id']}/study-pack").json()["annotations"]
        original = next(row for row in saved if row["id"] == run)
        assert original["mastery_level"] == 3 and original["note"] == "跨书编辑"
        assert _click_mark_in_reader(page, "ran")
        card.get_by_text("赶往", exact=True).wait_for()
        card.get_by_role("button", name="取消标记", exact=True).click()
        card.get_by_role("button", name="确认取消标记").click()
        card.wait_for(state="hidden")
        page.wait_for_timeout(300)
        assert not httpx.get(f"{e2e_server}/api/books/{other['id']}/study-pack").json()["annotations"]
        assert _click_mark_in_reader(page, "running")
        assert not card.is_visible()
        assert _click_mark_in_reader(page, "Never mind.")
        card.get_by_text("没关系", exact=True).wait_for()
        card.get_by_label("标记同步范围").select_option("book")
        card.wait_for(state="hidden")
        saved = httpx.get(f"{e2e_server}/api/books/{source['id']}/study-pack").json()["annotations"]
        assert next(row for row in saved if row["id"] == sentence)["sync_scope"] == "book"
    finally:
        ctx.close()


def test_mark_from_selection_repeat_across_chapters_and_disable_forms(e2e_server, browser):
    book = _create_sample_book(
        e2e_server, "My own marks",
        "# Chapter 1\n\nWe write at dawn.\n\n# Chapter 2\n\nWe wrote at noon. We write at night.", {},
    )
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    page.set_default_timeout(6000)
    page.route("**/api/dictionary**", lambda r: r.fulfill(json={"zh_glosses": []}))
    try:
        _open_book_from_library(page, e2e_server, book["title"])
        assert _select_text_in_reader(page, "write")
        lookup = page.locator(".quick-lookup-card")
        lookup.get_by_label("标记同步范围").select_option("book")
        lookup.locator("input").fill("书写")
        lookup.get_by_role("button", name="加入生词本").click()
        lookup.wait_for(state="hidden")
        assert _wait_svg_marks(page) >= 1
        page.locator("button[aria-label='下一页']").click()
        page.wait_for_function(
            """() => document.querySelector("foliate-view")?.renderer?.getContents()
            .some(c => c.doc?.body?.textContent?.includes("at noon") && c.overlayer?.element.querySelectorAll("line").length === 2)"""
        )
        assert _wait_svg_marks(page) == 2
        assert _click_mark_in_reader(page, "wrote")
        card = page.get_by_role("dialog", name="我的标记")
        card.get_by_text("书写", exact=True).wait_for()
        assert card.get_by_label("标记同步范围").input_value() == "book"
        assert card.bounding_box()["width"] <= 390
        card.get_by_role("button", name="关闭标记").click()
        page.locator("button", has_text="外观").click()
        page.get_by_role("button", name="设置", exact=True).click()
        modal = page.get_by_role("dialog", name="系统设置中心")
        modal.get_by_role("button", name="词典与标记").click()
        forms = modal.get_by_label("关联单词的不同词形")
        assert forms.is_checked()
        forms.uncheck()
        with page.expect_response("**/api/vocab/highlights?*"):
            modal.get_by_role("button", name="保存并生效").click()
        modal.locator(".modal-footer").get_by_role("button", name="关闭").click()
        page.wait_for_timeout(300)
        assert _count_svg_marks(page) == 1
        assert _click_mark_in_reader(page, "wrote")
        assert not card.is_visible()
        assert _click_mark_in_reader(page, "write")
        card.get_by_role("button", name="取消标记", exact=True).click()
        card.get_by_role("button", name="确认取消标记").click()
        card.wait_for(state="hidden")
        page.wait_for_timeout(300)
        assert _count_svg_marks(page) == 0
        assert not httpx.get(f"{e2e_server}/api/books/{book['id']}/study-pack").json()["annotations"]
    finally:
        httpx.patch(f"{e2e_server}/api/settings", json={"match_word_forms": "true"})
        ctx.close()


def test_preset_star_sync_cancel_keeps_book_annotation(e2e_server, browser):
    book = _create_sample_book(
        e2e_server, "Existing annotations",
        "# Chapter 1\n\nHe looked into sailing. He looked into rowing.",
        {"annotations": [{
            "chapter_index": 0, "paragraph_id": "c01-p001", "category_key": "idiom",
            "exact": "looked into", "short_gloss": "调查", "prefix": "He ", "suffix": " sailing.",
        }]},
    )
    ctx = browser.new_context(viewport={"width": 1200, "height": 780})
    page = ctx.new_page()
    page.set_default_timeout(6000)
    try:
        _open_book_from_library(page, e2e_server, book["title"])
        assert _wait_svg_marks(page) == 1
        assert _click_mark_in_reader(page, "looked into")
        first = page.locator(".quick-gloss-popover")
        first.get_by_label("标记同步范围").select_option("book")
        first.get_by_role("button", name="星标并同步").click()
        first.wait_for(state="hidden")
        page.wait_for_function(
            """() => document.querySelector("foliate-view")?.renderer?.getContents()
            .some(c => c.overlayer?.element.querySelectorAll("line").length === 2)"""
        )
        assert _click_mark_in_reader(page, "looked into")
        card = page.get_by_role("dialog", name="我的标记")
        card.get_by_text("调查", exact=True).wait_for()
        assert card.get_by_label("标记同步范围").input_value() == "book"
        card.get_by_role("button", name="取消标记", exact=True).click()
        card.get_by_role("button", name="确认取消标记").click()
        card.wait_for(state="hidden")
        saved = httpx.get(f"{e2e_server}/api/books/{book['id']}/study-pack").json()["annotations"]
        assert len(saved) == 1 and not saved[0]["starred"] and not saved[0]["in_personal_review"]
        assert saved[0]["short_gloss"] == "调查"
        assert _wait_svg_marks(page) == 1
    finally:
        ctx.close()


def test_intensive_preset_phrase_with_personal_word_and_restore(e2e_server, browser):
    book = _create_sample_book(
        e2e_server, "Phrase and word",
        "# Chapter 1\n\nWe turn down the radio.\n\nIt turns very slowly.",
        {"annotations": [{
            "chapter_index": 0, "paragraph_id": "c01-p001", "category_key": "idiom",
            "exact": "turn down", "short_gloss": "调低",
        }]},
        mode="article",
    )
    httpx.post(f"{e2e_server}/api/books/{book['id']}/annotations", json={
        "exact": "turn", "short_gloss": "转动", "paragraph_id": "c01-p001", "sync_scope": "book",
    }).raise_for_status()
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    page.set_default_timeout(5000)
    try:
        _open_book_from_library(page, e2e_server, book["title"])
        page.wait_for_function(
            """() => document.querySelector("foliate-view")?.renderer?.getContents()
            .some(c => c.overlayer && new Set(Array.from(c.overlayer.element.querySelectorAll("line"),
                line => line.getAttribute('y1'))).size === 2)"""
        )
        assert _click_mark_in_reader(page, "turn down")
        card = page.get_by_role("dialog", name="我的标记")
        card.get_by_text("调低", exact=True).wait_for()
        card.get_by_role("button", name="turn", exact=True).click()
        card.get_by_text("转动", exact=True).wait_for()
        card.get_by_role("button", name="已掌握", exact=True).click()
        card.wait_for(state="hidden")
        assert _select_text_in_reader(page, "turns")
        page.get_by_role("button", name="查看标记", exact=True).click()
        card.get_by_role("button", name="恢复学习", exact=True).click()
        card.wait_for(state="hidden")
        page.wait_for_function(
            """() => document.querySelector("foliate-view")?.renderer?.getContents()
            .some(c => c.doc.getSelection().isCollapsed && c.overlayer?.element.querySelectorAll("line").length === 2)"""
        )
        assert _click_mark_in_reader(page, "turns")
        card.get_by_text("转动", exact=True).wait_for()
    finally:
        ctx.close()
