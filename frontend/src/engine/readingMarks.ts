import type { Annotation, ReadingMark } from "../types/api";
import { collectTextNodes, type FoliateViewLike } from "./anchorToCfi";
import { extractSelectionContext } from "../utils/textContext";

// Keep offsets in the original UTF-16 string for DOM Ranges, even across inline elements.
function tokenize(text: string) {
  const tokens = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}_]+(?:['’‐‑-][\p{L}\p{M}\p{N}_]+)*|\s+|./gu)) {
    const key = m[0].toLowerCase().replace(/\s+/gu, " ").replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"').replace(/[‐‑]/g, "-");
    tokens.push({ key, start: m.index!, end: m.index! + m[0].length });
  }
  return tokens;
}

interface Branch {
  next: Map<string, Branch>;
  marks: ReadingMark[];
}

export interface MarkSpan {
  start: number;
  end: number;
  marks: ReadingMark[];
}

export function buildMarkIndex(marks: ReadingMark[]) {
  const root: Branch = { next: new Map(), marks: [] };
  for (const mark of marks) {
    for (const variant of [mark.exact, ...mark.forms]) {
      let branch = root;
      for (const { key } of tokenize(variant.trim())) {
        let next = branch.next.get(key);
        if (!next) {
          next = { next: new Map(), marks: [] };
          branch.next.set(key, next);
        }
        branch = next;
      }
      if (branch !== root && !branch.marks.includes(mark)) branch.marks.push(mark);
    }
  }
  return root;
}

export function findMarkSpans(text: string, index: Branch): MarkSpan[] {
  const tokens = tokenize(text);
  const hits: MarkSpan[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let branch = index;
    for (let j = i; j < tokens.length; j++) {
      const next = branch.next.get(tokens[j].key);
      if (!next) break;
      branch = next;
      if (next.marks.some((m) => m.level < 3)) {
        hits.push({ start: tokens[i].start, end: tokens[j].end, marks: next.marks });
      }
    }
  }
  return hits;
}

export function marksForSelection(text: string, index: Branch) {
  let branch = index;
  for (const { key } of tokenize(text.trim())) {
    const next = branch.next.get(key);
    if (!next) return [];
    branch = next;
  }
  return branch.marks;
}

// Only draw the outer span. Keep the inner ranges so adding a meaning for a
// component word uses that word's own context and CFI, not the whole phrase.
export function groupMarkSpans<T extends MarkSpan>(spans: T[]): T[][] {
  const groups: T[][] = [];
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  for (const span of sorted) {
    const group = groups.at(-1);
    if (group && span.end <= group[0].end) group.push(span);
    else groups.push([span]);
  }
  return groups;
}

export interface MarkOccurrence extends MarkSpan {
  cfi: string;
  chapterIndex: number;
  paragraphId: string;
  exact: string;
  text: string;
}

export function occurrenceSelection(hit: MarkOccurrence) {
  const { text, start, end, cfi, chapterIndex, paragraphId } = hit;
  const { exact, prefix, suffix, contextSentence, paragraphText } =
    extractSelectionContext(text.slice(0, start), text.slice(start, end), text.slice(end));
  return { cfi, chapterIndex, paragraphId, exact, prefix, suffix, contextSentence, paragraphText };
}

export function matchSection(
  view: FoliateViewLike, doc: Document, section: number, chapter: number, index: Branch
): MarkOccurrence[][] {
  const results: MarkOccurrence[][] = [];
  if (!index.next.size) return results;
  const paragraphs = Array.from(doc.querySelectorAll("[data-pid], p, li, h1, h2, h3, h4, h5, h6, blockquote, td"));
  if (!paragraphs.length && doc.body) paragraphs.push(doc.body);
  for (const el of paragraphs) {
    if (el.querySelector("[data-pid], p, li, td")) continue;
    const text = el.textContent ?? "";
    const groups = groupMarkSpans(findMarkSpans(text, index));
    if (!groups.length) continue;
    const nodes = collectTextNodes(el);
    const paragraphId = el.getAttribute("data-pid") || el.id || "";
    for (const group of groups) {
      const hits: MarkOccurrence[] = [];
      for (const { start, end, marks } of group) {
        const first = nodes.find((n) => n.end > start);
        const last = nodes.find((n) => n.end >= end);
        if (!first || !last) continue;
        const range = doc.createRange();
        range.setStart(first.node, start - first.start);
        range.setEnd(last.node, end - last.start);
        try {
          const cfi = view.getCFI(section, range);
          hits.push({ marks, cfi, chapterIndex: chapter, paragraphId, exact: text.slice(start, end), text, start, end });
        } catch {
          // A detached section will be indexed on remount.
        }
      }
      if (hits.length) results.push(hits);
    }
  }
  return results;
}

// Book presets are anchored to one occurrence. Merge a preset with personal
// marks only at that range, never at every identical string in the paragraph.
export function mergeAnchoredMarks(
  groups: MarkOccurrence[][],
  visible: Annotation[],
  chapter: number,
  resolve: (cfi: string) => Range | Element,
): MarkOccurrence[][] {
  if (!groups.length) return groups;
  const paragraphs = new Map<string, MarkOccurrence[]>();
  const result: MarkOccurrence[][] = [];
  for (const group of groups) {
    const pid = group[0].paragraphId;
    if (!pid) {
      result.push(group);
      continue;
    }
    const hits = paragraphs.get(pid) ?? [];
    hits.push(...group);
    paragraphs.set(pid, hits);
  }
  for (const ann of visible) {
    if (ann.chapter_index !== chapter || !ann.cfi || ann.mastery_level >= 3 || ann.origin !== "external") continue;
    const hits = paragraphs.get(ann.paragraph_id);
    if (!hits || hits.some((h) => h.cfi === ann.cfi || h.marks.some((m) => m.id === ann.id))) continue;
    try {
      const range = resolve(ann.cfi);
      if (!("startContainer" in range)) continue;
      const root = range.startContainer.parentElement?.closest("[data-pid]");
      if (!root || root.getAttribute("data-pid") !== ann.paragraph_id || !root.contains(range.endContainer)) continue;
      const before = range.cloneRange();
      before.selectNodeContents(root);
      before.setEnd(range.startContainer, range.startOffset);
      const start = before.toString().length;
      const end = start + range.toString().length;
      if (!hits.some((h) => (start <= h.start && end >= h.end) || (start >= h.start && end <= h.end))) continue;
      hits.push({
        cfi: ann.cfi, chapterIndex: chapter, paragraphId: ann.paragraph_id,
        start, end, text: hits[0].text, exact: ann.exact,
        marks: [{ id: ann.id, exact: ann.exact, category_key: ann.category_key,
          style: ann.style, level: ann.mastery_level, personal: false, forms: [] }],
      });
    } catch {
      // Unresolved preset anchors are handled by the regular rendering pass.
    }
  }
  for (const hits of paragraphs.values()) result.push(...groupMarkSpans(hits));
  return result;
}
