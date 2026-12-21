"""Offline English inflection lookup for the reader's lightweight mark index."""

import re
from functools import lru_cache


@lru_cache(maxsize=8192)
def word_forms(word: str) -> tuple[str, ...]:
    # Only expand whole English words. Phrases and sentences match literally.
    if not re.fullmatch(r"[a-z]+", word):
        return ()

    from lemminflect import getAllInflections, getAllLemmas

    forms: set[str] = set()
    for pos, lemmas in getAllLemmas(word).items():
        for lemma in lemmas:
            forms.add(lemma)
            for variants in getAllInflections(lemma, upos=pos).values():
                forms.update(variants)
    forms.discard(word)
    return tuple(sorted(forms))
