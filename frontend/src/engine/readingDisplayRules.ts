/**
 * Pure, testable display rules engine for Plain / Light (immersive) / Intensive reading modes.
 *
 * Implements the 5-step filtering order from READING_UPGRADE_PLAN.md Section 2:
 * 1. Exclude deleted, user-disabled categories, and mode-disallowed hints (plain -> []).
 * 2. Preserve personal marks (starred, question, free_mark, origin=user) without consuming auto budget.
 * 3. Rank by contextual priority (learning & nuance > idiom > vocab); hide mastered ordinary vocab
 *    without hiding idiom or nuance senses of the same word.
 * 4. Deduplicate repeated same-sense terms on the page & resolve phrase-over-word overlap.
 * 5. Apply deterministic per-paragraph cap ordered by priority, position, and stable annotation id.
 */
import type { Annotation, LegendCategory, ReadingDensity, ReadingMode } from "../types/api";
import { normalizeTermKey } from "../utils/textContext";

export interface DisplayRuleOptions {
  mode: ReadingMode;
  density: ReadingDensity;
  hideMastered: boolean;
  reduceRepeats: boolean;
  preferIdiom: boolean;
  preferNuance: boolean;
  keepPersonalMarks: boolean;
  showCrossBookVocabInLight: boolean;
  legendCategories: LegendCategory[];
  /** Terms user is actively learning (lowercased -> mastery_level 0..2). */
  learningTerms?: Record<string, number>;
  /** Terms user has mastered (lowercased). */
  masteredTerms?: Set<string>;
  /** IDs temporarily force-shown (e.g. jump target from search/checklist). */
  forcedHighlightIds?: Set<string>;
  /** Restrict filtering to annotations visible in the current page/section when deduplicating. */
  visibleParagraphIds?: Set<string>;
}

export interface DisplaySelectionResult {
  visible: Annotation[];
  hidden: Annotation[];
  /** Set of annotation IDs preserved as personal marks (not counting against auto quota). */
  personalIds: Set<string>;
  /** Normalized terms already underlined on this view so cross-book highlight won't stack underneath. */
  coveredTerms: Set<string>;
  /** Per-paragraph exact spans already covered by annotations. */
  coveredByParagraph: Map<string, string[]>;
}

const PERSONAL_FLEX_CATS = new Set(["question", "free_mark"]);

function isPersonalMark(ann: Annotation): boolean {
  return Boolean(ann.starred || ann.origin === "user" || PERSONAL_FLEX_CATS.has(ann.category_key));
}

function getParagraphOrder(pid: string): number {
  const m = pid.match(/c(\d+)-p(\d+)/i);
  if (m) return Number(m[1]) * 100000 + Number(m[2]);
  const num = pid.match(/(\d+)/);
  return num ? Number(num[1]) : 999999;
}

function normalizeSenseKey(ann: Annotation): string {
  const term = normalizeTermKey(ann.exact) || ann.exact.trim().toLowerCase();
  const gloss = (ann.short_gloss || "").trim().toLowerCase().replace(/[\s，,；;。·（）()]/g, "").slice(0, 12);
  // Keep distinct senses separate (e.g. drills="钻具" vs drills="操练")
  return `${term}::${ann.category_key === "nuance" || ann.category_key === "idiom" ? gloss : gloss || "default"}`;
}

function categoryAllowedInMode(
  ann: Annotation,
  mode: ReadingMode,
  catMap: Map<string, LegendCategory>,
  density: ReadingDensity,
  opts: DisplayRuleOptions
): boolean {
  const cat = catMap.get(ann.category_key);
  if (cat && !cat.visible) return false;

  if (mode === "plain") return false;
  if (mode === "intensive") {
    return cat ? cat.show_in_intensive : true;
  }

  // Light reading (immersive)
  if (density === "rich") {
    return cat ? cat.show_in_immersive : true;
  }

  // Minimal density: only actively learning expressions (personal marks handled separately)
  if (density === "minimal") {
    const key = normalizeTermKey(ann.exact);
    return Boolean(ann.in_personal_review || (key && opts.learningTerms && key in opts.learningTerms));
  }

  // Moderate density (default): learning terms + idioms + nuances; avoid syntax/key_point/rhetoric spoilers
  if (ann.category_key === "idiom") return opts.preferIdiom;
  if (ann.category_key === "nuance") return opts.preferNuance;
  if (ann.category_key === "vocab") {
    const key = normalizeTermKey(ann.exact);
    return Boolean(ann.in_personal_review || (key && opts.learningTerms && key in opts.learningTerms));
  }
  return false;
}

function computePriority(ann: Annotation, opts: DisplayRuleOptions): number {
  const key = normalizeTermKey(ann.exact);
  const isLearning = Boolean(ann.in_personal_review || (key && opts.learningTerms && key in opts.learningTerms));
  if (isLearning) return 100;
  if (ann.category_key === "nuance") return opts.preferNuance ? 85 : 50;
  if (ann.category_key === "idiom") return opts.preferIdiom ? 80 : 45;
  if (ann.category_key === "vocab") return 60;
  if (ann.category_key === "rhetoric") return 40;
  if (ann.category_key === "syntax" || ann.category_key === "clause_box") return 35;
  if (ann.category_key === "key_point") return 30;
  return 20;
}

function isPhraseOverlappingWord(a: Annotation, b: Annotation): boolean {
  if (a.chapter_index !== b.chapter_index || a.paragraph_id !== b.paragraph_id) return false;
  if (a.id === b.id) return false;
  const la = a.exact.trim().toLowerCase();
  const lb = b.exact.trim().toLowerCase();
  return la.length > lb.length && la.includes(lb);
}

export function selectVisibleAnnotations(
  annotations: Annotation[],
  opts: DisplayRuleOptions
): DisplaySelectionResult {
  const catMap = new Map<string, LegendCategory>(
    opts.legendCategories.map((c) => [c.category_key, c])
  );
  const masteredSet = opts.masteredTerms ?? new Set<string>();
  const forcedIds = opts.forcedHighlightIds ?? new Set<string>();
  const personalIds = new Set<string>();
  const visible: Annotation[] = [];
  const hidden: Annotation[] = [];

  // Step 1: Plain mode returns zero automatic marks (only explicit forced jump target if any)
  if (opts.mode === "plain") {
    for (const ann of annotations) {
      if (ann.state === "deleted") continue;
      if (forcedIds.has(ann.id)) visible.push(ann);
      else hidden.push(ann);
    }
    return {
      visible,
      hidden,
      personalIds,
      coveredTerms: new Set(),
      coveredByParagraph: new Map(),
    };
  }

  // Separate active non-deleted items
  const pool = annotations.filter((a) => a.state !== "deleted");

  // Step 2: Personal marks & forced jump targets bypass auto-hint quotas
  const autoCandidates: Annotation[] = [];
  for (const ann of pool) {
    const personal = isPersonalMark(ann);
    if (forcedIds.has(ann.id)) {
      if (personal) personalIds.add(ann.id);
      visible.push(ann);
      continue;
    }
    if (ann.mastery_level >= 3) {
      hidden.push(ann);
      continue;
    }
    if (personal && opts.keepPersonalMarks) {
      const cat = catMap.get(ann.category_key);
      if (cat && !cat.visible && !ann.starred && ann.origin !== "user") {
        hidden.push(ann);
        continue;
      }
      personalIds.add(ann.id);
      visible.push(ann);
      continue;
    }

    if (!categoryAllowedInMode(ann, opts.mode, catMap, opts.density, opts)) {
      hidden.push(ann);
      continue;
    }

    // Step 3: Hide mastered ordinary vocab ONLY (never hide idiom or nuance senses of the same word!)
    if (opts.mode === "immersive" && opts.hideMastered && ann.category_key === "vocab") {
      const key = normalizeTermKey(ann.exact);
      if ((key && masteredSet.has(key)) || (ann.mastery_level ?? 0) >= 3) {
        hidden.push(ann);
        continue;
      }
    }

    autoCandidates.push(ann);
  }

  // Sort deterministically by priority desc, chapter/paragraph order asc, stable ID asc
  autoCandidates.sort((a, b) => {
    const pa = computePriority(a, opts);
    const pb = computePriority(b, opts);
    if (pa !== pb) return pb - pa;
    if (a.chapter_index !== b.chapter_index) return a.chapter_index - b.chapter_index;
    const oa = getParagraphOrder(a.paragraph_id);
    const ob = getParagraphOrder(b.paragraph_id);
    if (oa !== ob) return oa - ob;
    return a.id.localeCompare(b.id);
  });

  // In intensive mode, no density cap & no repeat suppression — show all allowed category marks
  if (opts.mode === "intensive") {
    visible.push(...autoCandidates);
  } else {
    // Step 4 & 5: Light reading repeat suppression, phrase-over-word overlap, and per-paragraph cap
    const maxPerParagraph = opts.density === "rich" ? Infinity : 1;
    const paraCounts = new Map<string, number>();
    const seenSenses = new Set<string>();

    // Seed seenSenses / phrase coverage with already-visible personal marks?
    // Note: personal marks do NOT consume auto quota, per spec.
    const selectedAuto: Annotation[] = [];

    // First pass: prefer longer phrases over contained single words within same paragraph
    for (const ann of autoCandidates) {
      const paraKey = `${ann.chapter_index}:${ann.paragraph_id}`;
      const senseKey = normalizeSenseKey(ann);

      if (opts.reduceRepeats && seenSenses.has(senseKey)) {
        hidden.push(ann);
        continue;
      }

      if (opts.density !== "rich") {
        // Skip a single word if a longer phrase containing it in the same paragraph is already selected
        const coveredByLonger = selectedAuto.some((chosen) => isPhraseOverlappingWord(chosen, ann));
        if (coveredByLonger) {
          hidden.push(ann);
          continue;
        }

        // If this phrase encloses an already-selected shorter auto word in the same paragraph,
        // replace the shorter word FIRST so it frees its paragraph slot ("phrase beats word").
        const shorterIdx = selectedAuto.findIndex((chosen) => isPhraseOverlappingWord(ann, chosen));
        if (shorterIdx >= 0) {
          const replaced = selectedAuto.splice(shorterIdx, 1)[0];
          hidden.push(replaced);
          const rParaKey = `${replaced.chapter_index}:${replaced.paragraph_id}`;
          paraCounts.set(rParaKey, Math.max(0, (paraCounts.get(rParaKey) ?? 1) - 1));
        }
      }

      const curCount = paraCounts.get(paraKey) ?? 0;
      if (curCount >= maxPerParagraph) {
        hidden.push(ann);
        continue;
      }

      selectedAuto.push(ann);
      paraCounts.set(paraKey, (paraCounts.get(paraKey) ?? 0) + 1);
      if (opts.reduceRepeats) {
        seenSenses.add(senseKey);
      }
    }

    visible.push(...selectedAuto);
  }

  // Compute covered terms / paragraph spans so cross-book vocab highlight does not stack over underlines
  const coveredTerms = new Set<string>();
  const coveredByParagraph = new Map<string, string[]>();
  for (const ann of visible) {
    const key = normalizeTermKey(ann.exact);
    if (key) coveredTerms.add(key);
    const pKey = `${ann.chapter_index}:${ann.paragraph_id}`;
    const list = coveredByParagraph.get(pKey) || [];
    list.push(ann.exact.trim().toLowerCase());
    coveredByParagraph.set(pKey, list);
  }

  return { visible, hidden, personalIds, coveredTerms, coveredByParagraph };
}

export function shouldShowCrossBookVocabHighlight(
  mode: ReadingMode,
  vocabHighlightEnabled: boolean,
  showCrossBookVocabInLight: boolean
): boolean {
  if (mode === "plain") return false;
  if (mode === "immersive") return Boolean(showCrossBookVocabInLight);
  return Boolean(vocabHighlightEnabled);
}

export function shouldShowLinks(mode: ReadingMode): boolean {
  return mode === "intensive";
}

export function shouldShowBilingual(mode: ReadingMode, bilingualEnabled: boolean): boolean {
  return mode !== "plain" && Boolean(bilingualEnabled);
}
