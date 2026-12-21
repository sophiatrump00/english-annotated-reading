const SENTENCE_BOUNDARY_RE = /[.!?]["\u201d\u2019)\]]*\s+/g;

export function extractSentenceAtOffset(paragraphText: string, start: number, end: number): string {
  const cleanPara = paragraphText || "";
  if (!cleanPara) return "";
  let sentStart = 0;
  let sentEnd = cleanPara.length;
  SENTENCE_BOUNDARY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SENTENCE_BOUNDARY_RE.exec(cleanPara)) !== null) {
    const mEnd = m.index + m[0].length;
    if (mEnd <= start) {
      sentStart = mEnd;
    } else if (m.index + m[0].trimEnd().length >= end) {
      sentEnd = m.index + m[0].trimEnd().length;
      break;
    }
  }
  return cleanPara.slice(sentStart, sentEnd).trim() || cleanPara.trim();
}

export function extractSelectionContext(
  rawBefore: string,
  rawSelected: string,
  rawAfter: string
): {
  exact: string;
  prefix: string;
  suffix: string;
  contextSentence: string;
  paragraphText: string;
  startOffset: number;
} {
  const leadingMatch = rawSelected.match(/^\s*/);
  const trailingMatch = rawSelected.match(/\s*$/);
  const leadingWs = leadingMatch ? leadingMatch[0] : "";
  const trailingWs = trailingMatch ? trailingMatch[0] : "";
  const core = rawSelected.slice(leadingWs.length, rawSelected.length - trailingWs.length);

  const normBefore = `${rawBefore}${leadingWs}`.replace(/\s+/g, " ").trimStart();
  const normExact = core.replace(/\s+/g, " ").trim();
  const normAfter = `${trailingWs}${rawAfter}`.replace(/\s+/g, " ").trimEnd();

  const startOffset = normBefore.length;
  const paragraphText = `${normBefore}${normExact}${normAfter}`;
  const prefix = normBefore.slice(Math.max(0, normBefore.length - 24));
  const suffix = normAfter.slice(0, 24);
  const contextSentence = extractSentenceAtOffset(
    paragraphText,
    startOffset,
    startOffset + normExact.length
  );

  return {
    exact: normExact,
    prefix,
    suffix,
    contextSentence,
    paragraphText,
    startOffset,
  };
}

export function extractSentenceFromParagraph(paragraphText: string, exact: string): string {
  const cleanPara = (paragraphText || "").replace(/\s+/g, " ").trim();
  if (!cleanPara) return exact;
  const sentences = cleanPara
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const lowerExact = exact.trim().toLowerCase();
  const hit = sentences.find((s) => s.toLowerCase().includes(lowerExact));
  return hit || cleanPara.slice(0, 260);
}

export function makeClozeParts(sentence: string, exact: string): { before: string; blank: string; after: string } {
  const src = (sentence || "").trim();
  const target = (exact || "").trim();
  if (!src || !target) {
    return { before: src, blank: target, after: "" };
  }
  const idx = src.toLowerCase().indexOf(target.toLowerCase());
  if (idx < 0) {
    return { before: src, blank: target, after: "" };
  }
  return {
    before: src.slice(0, idx),
    blank: src.slice(idx, idx + target.length),
    after: src.slice(idx + target.length),
  };
}

export function normalizeTermKey(term: string): string {
  return term.trim().toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

export function isSingleWordOrShortPhrase(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 3 && text.trim().length <= 42;
}
