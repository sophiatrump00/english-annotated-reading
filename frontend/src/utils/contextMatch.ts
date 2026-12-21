/**
 * Pure local annotation matching for text selection (instant & offline-safe).
 *
 * Priorities:
 * 1. Exact term match in same chapter + paragraph, disambiguated by prefix/suffix/context.
 * 2. Longer annotated phrase/idiom enclosing the selected word or multi-word sub-phrase
 *    (e.g. selecting "hold with" matches "didn't hold with").
 */
import type { Annotation } from "../types/api";

export interface LocalSelectionLike {
  chapterIndex: number;
  paragraphId: string;
  exact: string;
  prefix?: string;
  suffix?: string;
  contextSentence?: string;
  cfi?: string;
}

export interface LocalContextMatchResult {
  sentenceMatch: {
    annotation_id: string;
    exact: string;
    category_key: string;
    short_gloss: string;
    note: string;
    has_chinese: boolean;
    source: string;
    state: string;
  } | null;
  enclosingPhrase: {
    annotation_id: string;
    exact: string;
    category_key: string;
    short_gloss: string;
    note: string;
    has_chinese: boolean;
  } | null;
}

const VOCAB_CATS = new Set(["vocab", "idiom", "nuance"]);

export function hasChinese(text?: string | null): boolean {
  return Boolean(text && /[\u4e00-\u9fff]/.test(text));
}

export function normalizeMatchText(text: string): string {
  return (text || "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9'\- ]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function contextOverlapScore(ann: Annotation, sel: LocalSelectionLike): number {
  let score = 0;
  if (sel.cfi && ann.cfi && sel.cfi === ann.cfi) {
    score += 200;
  }
  const nPre = normalizeMatchText(sel.prefix || "");
  const nSuf = normalizeMatchText(sel.suffix || "");
  const nCtx = normalizeMatchText(sel.contextSentence || "");
  const aPre = normalizeMatchText(ann.prefix || "");
  const aSuf = normalizeMatchText(ann.suffix || "");
  const aCtx = normalizeMatchText(ann.context_sentence || "");

  if (nPre && aPre) {
    if (aPre.endsWith(nPre) || nPre.endsWith(aPre)) score += 40;
    else if (aPre.includes(nPre.slice(-12)) || nPre.includes(aPre.slice(-12))) score += 20;
  }
  if (nSuf && aSuf) {
    if (aSuf.startsWith(nSuf) || nSuf.startsWith(aSuf)) score += 40;
    else if (aSuf.includes(nSuf.slice(0, 12)) || nSuf.includes(aSuf.slice(0, 12))) score += 20;
  }
  if (nCtx && aCtx) {
    if (nCtx === aCtx) score += 30;
    else if (aCtx.includes(nCtx) || nCtx.includes(aCtx)) score += 15;
  }
  return score;
}

export function matchSelectionToLocalAnnotations(
  sel: LocalSelectionLike,
  annotations: Annotation[]
): LocalContextMatchResult {
  const norm = normalizeMatchText(sel.exact);
  if (!norm) return { sentenceMatch: null, enclosingPhrase: null };

  const pool = annotations.filter(
    (a) =>
      a.state !== "deleted" &&
      a.chapter_index === sel.chapterIndex &&
      (!sel.paragraphId || a.paragraph_id === sel.paragraphId)
  );

  let sentenceMatch: LocalContextMatchResult["sentenceMatch"] = null;
  let enclosingPhrase: LocalContextMatchResult["enclosingPhrase"] = null;

  const exactHits = pool.filter((a) => normalizeMatchText(a.exact) === norm);
  if (exactHits.length > 0) {
    exactHits.sort((a, b) => {
      const ov = contextOverlapScore(b, sel) - contextOverlapScore(a, sel);
      if (ov !== 0) return ov;
      const ua = a.origin === "user" || a.state === "edited" ? 0 : 1;
      const ub = b.origin === "user" || b.state === "edited" ? 0 : 1;
      if (ua !== ub) return ua - ub;
      const za = hasChinese(a.short_gloss) ? 0 : 1;
      const zb = hasChinese(b.short_gloss) ? 0 : 1;
      if (za !== zb) return za - zb;
      return (VOCAB_CATS.has(a.category_key) ? 0 : 1) - (VOCAB_CATS.has(b.category_key) ? 0 : 1);
    });
    const best = exactHits[0];
    sentenceMatch = {
      annotation_id: best.id,
      exact: best.exact,
      category_key: best.category_key,
      short_gloss: best.short_gloss,
      note: best.note,
      has_chinese: hasChinese(best.short_gloss),
      source: best.origin === "user" || best.state === "edited" ? "个人修改" : "本书批注",
      state: best.state,
    };
  }

  // Match single word OR multi-word sub-phrase inside a longer annotated phrase/idiom
  const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(norm)}(?![A-Za-z0-9])`, "i");
  const phraseHits = pool.filter((a) => {
    if (!VOCAB_CATS.has(a.category_key)) return false;
    const normAnn = normalizeMatchText(a.exact);
    return normAnn.length > norm.length && re.test(normAnn);
  });
  if (phraseHits.length > 0) {
    phraseHits.sort((a, b) => {
      const ov = contextOverlapScore(b, sel) - contextOverlapScore(a, sel);
      if (ov !== 0) return ov;
      const rank = (k: string) => (k === "idiom" ? 0 : k === "nuance" ? 1 : 2);
      const rc = rank(a.category_key) - rank(b.category_key);
      if (rc !== 0) return rc;
      const za = hasChinese(a.short_gloss) ? 0 : 1;
      const zb = hasChinese(b.short_gloss) ? 0 : 1;
      if (za !== zb) return za - zb;
      return normalizeMatchText(a.exact).length - normalizeMatchText(b.exact).length;
    });
    const ph = phraseHits[0];
    enclosingPhrase = {
      annotation_id: ph.id,
      exact: ph.exact,
      category_key: ph.category_key,
      short_gloss: ph.short_gloss,
      note: ph.note,
      has_chinese: hasChinese(ph.short_gloss),
    };
  }

  return { sentenceMatch, enclosingPhrase };
}
