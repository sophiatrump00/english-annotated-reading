from __future__ import annotations

from app.pipeline.anchor_verifier import verify_annotations_and_links
from app.pipeline.generator import generate_study_pack_for_chapters
from app.pipeline.models import ParsedChapter, ParsedParagraph


def test_anchor_verifier_handles_exact_curly_quotes_and_hallucinations():
    chapters = [
        ParsedChapter(
            index=0,
            title="Ch 1",
            paragraphs=[
                ParsedParagraph(
                    pid="c01-p001",
                    tag="p",
                    text='Clara studied the "green-sealed" envelope, then watched the harbour board.',
                ),
                ParsedParagraph(
                    pid="c01-p002",
                    tag="p",
                    text="They offered her a quiet desk far from the storm.",
                ),
            ],
        )
    ]

    raw_anns = [
        # Exact match
        {
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "harbour board",
            "short_gloss": "港务局",
            "note": "British spelling harbour",
        },
        # Curly quotes + extra spacing -> should auto-correct to exact text slice
        {
            "category_key": "nuance",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "\u201cgreen-sealed\u201d   envelope",
            "short_gloss": "绿蜡封信封",
            "note": "normalized quote repair",
        },
        # Hallucinated text -> must be dropped
        {
            "category_key": "vocab",
            "chapter_index": 0,
            "paragraph_id": "c01-p001",
            "exact": "nonexistent phantom phrase",
            "short_gloss": "bad",
            "note": "hallucinated",
        },
    ]

    raw_links = [
        {
            "link_type": "coreference",
            "label": "They -> harbour board",
            "from_chapter": 0,
            "from_pid": "c01-p001",
            "from_exact": "harbour board",
            "to_chapter": 0,
            "to_pid": "c01-p002",
            "to_exact": "They",
        },
        {
            "link_type": "coreference",
            "label": "Broken link",
            "from_chapter": 0,
            "from_pid": "c01-p001",
            "from_exact": "missing span",
            "to_chapter": 0,
            "to_pid": "c01-p002",
            "to_exact": "They",
        },
    ]

    result = verify_annotations_and_links(chapters, raw_anns, raw_links)
    assert result.total_raw == 5
    assert result.verified_count == 3
    assert result.dropped_count == 2
    assert len(result.annotations) == 2
    assert result.annotations[1]["exact"] == '"green-sealed" envelope'
    assert len(result.links) == 1


def test_mock_generator_passes_100_percent_anchor_verification():
    chapters = [
        ParsedChapter(
            index=0,
            title="Part 1",
            paragraphs=[
                ParsedParagraph(
                    pid="a01-p001",
                    tag="p",
                    text="The secret of these vernacular dwellings, which planners study as passive thermal batteries, lies in nocturnal cooling.",
                ),
                ParsedParagraph(
                    pid="a01-p002",
                    tag="p",
                    text="They absorb solar radiation sluggishly and prevent streets from banking excessive heat.",
                ),
            ],
        )
    ]
    pack = generate_study_pack_for_chapters(chapters, generation_mode="article", provider_override="mock")
    assert pack["verification"]["pass_rate"] == 1.0
    assert len(pack["annotations"]) >= 2
    assert len(pack["links"]) >= 1
