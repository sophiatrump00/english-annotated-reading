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
