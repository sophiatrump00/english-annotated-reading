import type { Annotation, LinkItem } from "../types/api";

export interface FoliateViewLike {
  getCFI: (index: number, range: Range) => string;
}

export function collectTextNodes(root: Node): Array<{ node: Text; start: number; end: number }> {
  const doc = root.ownerDocument || (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const list: Array<{ node: Text; start: number; end: number }> = [];
  let offset = 0;
  let cur = walker.nextNode();
  while (cur) {
    const t = cur as Text;
    const len = t.nodeValue?.length ?? 0;
    if (len > 0) {
      list.push({ node: t, start: offset, end: offset + len });
      offset += len;
    }
    cur = walker.nextNode();
  }
  return list;
}

export function findRangeInElement(
  root: Element,
  exact: string,
  prefix = "",
  suffix = ""
): Range | null {
  const nodes = collectTextNodes(root);
  if (nodes.length === 0) return null;
  const fullText = nodes.map((n) => n.node.nodeValue ?? "").join("");

  const candidates: number[] = [];
  let searchPos = 0;
  while (true) {
    const idx = fullText.indexOf(exact, searchPos);
    if (idx === -1) break;
    candidates.push(idx);
    searchPos = idx + 1;
  }

  // Fallback whitespace-normalized matching if exact substring differs slightly
  let matchStart = -1;
  let matchEnd = -1;
  if (candidates.length > 0) {
    let bestScore = -1;
    for (const st of candidates) {
      let score = 0;
      if (prefix) {
        const preWindow = fullText.slice(Math.max(0, st - prefix.length - 8), st);
        if (preWindow.includes(prefix)) score += prefix.length * 2;
      }
      if (suffix) {
        const sufWindow = fullText.slice(st + exact.length, st + exact.length + suffix.length + 8);
        if (sufWindow.includes(suffix)) score += suffix.length * 2;
      }
      if (score > bestScore) {
        bestScore = score;
        matchStart = st;
        matchEnd = st + exact.length;
      }
    }
  } else {
    const escaped = exact.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const re = new RegExp(escaped);
    const m = re.exec(fullText);
    if (m) {
      matchStart = m.index;
      matchEnd = m.index + m[0].length;
    }
  }

  if (matchStart < 0 || matchEnd <= matchStart) return null;

  const doc = root.ownerDocument;
  const range = doc.createRange();
  let startSet = false;
  for (const item of nodes) {
    if (!startSet && matchStart >= item.start && matchStart < item.end) {
      range.setStart(item.node, matchStart - item.start);
      startSet = true;
    }
    if (startSet && matchEnd >= item.start && matchEnd <= item.end) {
      range.setEnd(item.node, matchEnd - item.start);
      return range;
    }
  }
  return null;
}

export function resolveAnchorRangeInDoc(
  doc: Document,
  paragraphId: string,
  exact: string,
  prefix = "",
  suffix = ""
): Range | null {
  if (!exact) return null;
  if (paragraphId) {
    const paraEl =
      doc.querySelector(`[data-pid="${CSS.escape(paragraphId)}"]`) ||
      doc.getElementById(paragraphId);
    if (paraEl) {
      const r = findRangeInElement(paraEl, exact, prefix, suffix);
      if (r) return r;
    }
  }
  if (doc.body) {
    return findRangeInElement(doc.body, exact, prefix, suffix);
  }
  return null;
}

export function compileMissingCfisForSection(
  view: FoliateViewLike,
  doc: Document,
  sectionIndex: number,
  annotations: Annotation[],
  links: LinkItem[],
  logicalChapterIndex: number = sectionIndex
): {
  annUpdates: Array<{ id: string; cfi: string }>;
  linkUpdates: Array<{ id: string; from_cfi?: string; to_cfi?: string }>;
} {
  const annUpdates: Array<{ id: string; cfi: string }> = [];
  for (const ann of annotations) {
    if (ann.chapter_index !== logicalChapterIndex || ann.cfi) continue;
    const range = resolveAnchorRangeInDoc(doc, ann.paragraph_id, ann.exact, ann.prefix, ann.suffix);
    if (range) {
      try {
        const cfi = view.getCFI(sectionIndex, range);
        if (cfi) annUpdates.push({ id: ann.id, cfi });
      } catch {
        // skip unresolvable CFI
      }
    }
  }

  const linkUpdates: Array<{ id: string; from_cfi?: string; to_cfi?: string }> = [];
  for (const lnk of links) {
    let from_cfi: string | undefined;
    let to_cfi: string | undefined;
    if (lnk.from_chapter === logicalChapterIndex && !lnk.from_cfi) {
      const r = resolveAnchorRangeInDoc(doc, lnk.from_pid, lnk.from_exact, lnk.from_prefix, lnk.from_suffix);
      if (r) {
        try {
          from_cfi = view.getCFI(sectionIndex, r);
        } catch {
          // ignore
        }
      }
    }
    if (lnk.to_chapter === logicalChapterIndex && !lnk.to_cfi) {
      const r = resolveAnchorRangeInDoc(doc, lnk.to_pid, lnk.to_exact, lnk.to_prefix, lnk.to_suffix);
      if (r) {
        try {
          to_cfi = view.getCFI(sectionIndex, r);
        } catch {
          // ignore
        }
      }
    }
    if (from_cfi || to_cfi) {
      linkUpdates.push({ id: lnk.id, ...(from_cfi ? { from_cfi } : {}), ...(to_cfi ? { to_cfi } : {}) });
    }
  }

  return { annUpdates, linkUpdates };
}
