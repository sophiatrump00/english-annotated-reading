from dataclasses import dataclass, field


@dataclass
class ParsedParagraph:
    pid: str
    tag: str  # p | blockquote | h2 | h3 | li
    text: str
    html: str = ""


@dataclass
class ParsedChapter:
    index: int
    title: str
    paragraphs: list[ParsedParagraph] = field(default_factory=list)


@dataclass
class ParsedImage:
    filename: str
    media_type: str
    content: bytes


@dataclass
class ParsedDocument:
    title: str
    author: str
    source_type: str
    chapters: list[ParsedChapter]
    images: list[ParsedImage] = field(default_factory=list)
    original_epub_bytes: bytes | None = None
