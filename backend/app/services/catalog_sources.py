"""Read book sources only. Never pull code into the application or write to the checkout."""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from urllib.parse import quote

import httpx

from app.config import settings

MAX_BYTES = 32 * 1024 * 1024


@dataclass(frozen=True)
class Source:
    key: str
    text: Path
    pack: Path | None
    origin: str
    revision: str


def pairs(paths: set[str]):
    """Only whole books in books/ or books/<name>/; skip source PDFs and chapter drafts."""
    for path in sorted(paths):
        p = PurePosixPath(path)
        if (len(p.parts) not in (1, 2) or p.is_absolute() or "\\" in path or len(path) > 512
                or any(part.startswith(".") for part in p.parts)
                or p.suffix.lower() not in {".md", ".markdown", ".txt"}
                or p.stem.lower() in {"readme", "license", "changelog", "agents"}
                or re.fullmatch(r"ch(?:apter)?[-_ ]*\d+", p.stem, re.I)
                or p.parts[0] in {"packs", "chapters"}):
            continue
        names = (str(p.with_suffix(".full.ann.json")), str(p.with_suffix(".ann.json")))
        yield path, next((n for n in names if n in paths), None)


def git_blob(raw: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(raw) + raw, usedforsecurity=False).hexdigest()


def read_local(root: Path) -> dict[str, Path]:
    files = {}
    for pattern in ("*", "*/*"):
        for p in root.glob(pattern):
            if p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(root.resolve()):
                files[p.relative_to(root).as_posix()] = p
    return files


def github_index(client: httpx.Client, repo: str, branch: str) -> tuple[str, dict[str, str]]:
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo) or not re.fullmatch(r"[\w./-]+", branch):
        raise ValueError("请检查 GitHub 仓库名和分支设置")
    url = f"https://api.github.com/repos/{repo}/git/trees/{quote(branch, safe='')}"
    response = client.get(url, params={"recursive": "1"})
    response.raise_for_status()
    result = response.json()
    if result.get("truncated") or not re.fullmatch("[0-9a-f]{40}", result["sha"]):
        raise ValueError("GitHub 目录不完整")
    files = {
        item["path"][6:]: item["sha"] for item in result["tree"]
        if item["path"].startswith("books/") and item["type"] == "blob"
        and item.get("mode") in ("100644", "100755")
    }
    return result["sha"], {k: files[k] for pair in pairs(set(files)) for k in pair if k}


def fetch_file(client, url: str, expected: str, target: Path) -> None:
    with client.stream("GET", url) as resp:
        resp.raise_for_status()
        data = bytearray()
        for part in resp.iter_bytes():
            if len(data) + len(part) > MAX_BYTES:
                raise ValueError("单个文件超过 32 MB")
            data.extend(part)
    if git_blob(bytes(data)) != expected:
        raise ValueError("GitHub 文件校验失败")
    tmp = target.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(target)


def describe_error(exc: Exception) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return f"GitHub 返回 HTTP {exc.response.status_code}"
    if isinstance(exc, httpx.HTTPError):
        return "暂时无法连接 GitHub"
    if isinstance(exc, ValueError):
        return str(exc)[:130]
    return "文件读取失败，请检查书目和目录权限"


def discover(remote: bool = True) -> tuple[list[Source], list[str]]:
    local = read_local(settings.books_dir)
    cache = settings.data_dir / "catalog"
    cache.mkdir(exist_ok=True, parents=True)
    repo, branch = settings.catalog_github.strip(), settings.catalog_branch
    manifest = cache / "index.json"
    warnings = []
    files = {}
    fresh = False
    commit = ""
    with httpx.Client(timeout=httpx.Timeout(15, connect=5), headers={"User-Agent": "English-Reading"}) as client:
        if repo and remote:
            try:
                commit, files = github_index(client, repo, branch)
                tmp = manifest.with_suffix(".tmp")
                tmp.write_text(json.dumps([repo, branch, commit, files]), encoding="utf-8")
                tmp.replace(manifest)
                fresh = True
            except (KeyError, ValueError, OSError, httpx.HTTPError) as exc:
                warnings.append(f"{describe_error(exc)}，已使用本地书目和缓存。")
        if repo and not fresh and manifest.is_file():
            try:
                owner, ref, cached_commit, cached_files = json.loads(manifest.read_text(encoding="utf-8"))
                if (owner, ref) == (repo, branch):
                    commit, files = cached_commit, cached_files
            except (ValueError, OSError):
                warnings.append("缓存目录无效，已使用本地书目。")

        def resolve(path: str, use_remote: bool) -> tuple[Path, str, bool]:
            sha = files.get(path) if use_remote else None
            p = local.get(path)
            if p and p.stat().st_size <= MAX_BYTES:
                raw = p.read_bytes().replace(b"\r\n", b"\n")
                local_sha = git_blob(raw)
                if not sha or sha == local_sha:
                    return p, local_sha, True
            if not sha or not re.fullmatch("[0-9a-f]{40}", sha):
                raise ValueError("文件缺失或超过 32 MB")
            cached = cache / sha
            if not cached.is_file() or git_blob(cached.read_bytes()) != sha:
                if not fresh:
                    raise ValueError("远程版本尚未缓存")
                url = f"https://raw.githubusercontent.com/{repo}/{commit}/books/{quote(path)}"
                fetch_file(client, url, sha, cached)
            return cached, sha, False

        sources = []
        local_pairs = dict(pairs(set(local)))
        remote_pairs = dict(pairs(set(files)))
        for key in sorted(local_pairs.keys() | remote_pairs.keys()):
            # Resolve a matching pair from a single version, never mix partial downloads.
            options = ([True] if key in remote_pairs else []) + ([False] if key in local_pairs else [])
            for use_remote in options:
                try:
                    ann = (remote_pairs if use_remote else local_pairs)[key]
                    if use_remote and not ann and local_pairs.get(key):
                        continue  # a local matching pack takes precedence over plain text
                    text, source_sha, own_text = resolve(key, use_remote)
                    pack, pack_sha, own_pack = resolve(ann, use_remote) if ann else (None, "", True)
                    origin = "本地"
                    if use_remote:
                        origin = "GitHub" if fresh else "GitHub 缓存"
                        if own_text and own_pack:
                            origin = "本地 · " + origin
                    version = hashlib.sha256((source_sha + pack_sha).encode()).hexdigest()
                    sources.append(Source(key, text, pack, origin, version))
                    break
                except (OSError, ValueError, httpx.HTTPError) as exc:
                    warnings.append(f"{key} · {describe_error(exc)}")
    return sources, warnings
