import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import "foliate-js/view.js";

import { api } from "../api/client";
import { compileMissingCfisForSection, findRangeInElement, resolveAnchorRangeInDoc } from "../engine/anchorToCfi";
import { renderLinkOverlay, type CrossPageCapsule } from "../engine/LinkOverlay";
import { createOverlayerDrawFn } from "../engine/overlayerExt";
import {
  selectVisibleAnnotations,
  shouldShowBilingual,
  shouldShowCrossBookVocabHighlight,
} from "../engine/readingDisplayRules";
import { buildMarkIndex, matchSection, mergeAnchoredMarks, occurrenceSelection, type MarkOccurrence } from "../engine/readingMarks";
import { useReaderStore } from "../store/readerStore";
import { buildReaderIframeCSS, getMorandiColor } from "../themes/themes";
import type { Annotation, LegendStyle, ReadingMark, TocItem } from "../types/api";
import { getOfflineMutation } from "../utils/offlineQueue";
import { extractSelectionContext } from "../utils/textContext";
import { resolveAnnotationStyle } from "./AnnotationStyleSwatch";

export interface JumpTargetInput {
  cfi?: string | null;
  chapterIndex?: number;
  paragraphId?: string;
  exact?: string;
}

export interface FoliateReaderHandle {
  goTo: (target: string | number) => Promise<void>;
  jumpToLocation: (target: JumpTargetInput) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  turnPageIfPossible: () => Promise<boolean>;
  getVisibleParagraphs: () => Array<{ pid: string; text: string }>;
  highlightParagraph: (pid: string | null) => void;
  highlightWord: (pid: string | null, wordIndex: number, wordText: string) => void;
  scrollToParagraph: (pid: string) => boolean;
  getCurrentCfi: () => string | null;
  flushPendingProgress: () => void;
  searchBook: (
    query: string
  ) => Promise<Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }>>;
  clearSearch: () => void;
}

interface FoliateReaderProps {
  bookId: string;
  onScrollFade: (faded: boolean) => void;
  onParagraphPlayFrom?: (pid: string) => void;
}

interface FoliateViewElement extends HTMLElement {
  open: (file: File) => Promise<void>;
  close: () => void;
  init: (opts: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  goTo: (target: string | number) => Promise<unknown>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  addAnnotation: (ann: { value: string; id?: string }, remove?: boolean) => Promise<unknown>;
  getCFI: (index: number, range: Range) => string;
  resolveNavigation: (target: string) => { index: number; anchor: (doc: Document) => Range | Element };
  search?: (opts: { query: string }) => AsyncIterable<{
    label?: string;
    subitems?: Array<{ cfi: string; excerpt: string }>;
  }>;
  clearSearch?: () => void;
  lastLocation?: {
    cfi?: string;
    fraction?: number;
    tocItem?: { label?: string };
  };
  book?: {
    toc?: TocItem[];
    sections?: Array<{ load: () => Promise<string> }>;
  };
  renderer?: {
    setAttribute: (k: string, v: string) => void;
    setStyles?: (css: string | [string, string]) => void;
    getContents?: () => Array<{ index: number; doc: Document; overlayer?: unknown }>;
  };
}

interface RenderedMarkState {
  cfi: string;
  sectionIndex: number;
  style: LegendStyle;
  color: string;
  selected: boolean;
  mode: string;
}

function getCssHighlights(doc: Document): Map<string, unknown> | null {
  const win = doc.defaultView as (Window & { CSS?: { highlights?: Map<string, unknown> } }) | null;
  return win?.CSS?.highlights ?? null;
}

function getHighlightCtor(doc: Document): (new (...ranges: Range[]) => unknown) | null {
  const win = doc.defaultView as (Window & { Highlight?: new (...ranges: Range[]) => unknown }) | null;
  return win?.Highlight ?? null;
}

function getAnnotationClientRect(
  view: FoliateViewElement,
  ann: Pick<Annotation, "cfi">
): { left: number; top: number; width: number; height: number } {
  const fallback = { left: window.innerWidth / 2 - 140, top: window.innerHeight / 2 - 40, width: 80, height: 22 };
  if (!ann.cfi || !view.resolveNavigation || !view.renderer?.getContents) return fallback;
  try {
    const resolved = view.resolveNavigation(ann.cfi);
    const contents = view.renderer.getContents();
    const entry = contents.find((c) => c.index === resolved.index);
    if (!entry?.doc) return fallback;
    const frag = resolved.anchor(entry.doc);
    let range: Range | null = null;
    if ("startContainer" in frag) range = frag;
    else if (frag) {
      range = entry.doc.createRange();
      range.selectNodeContents(frag);
    }
    if (!range) return fallback;
    const frameEl = entry.doc.defaultView?.frameElement as HTMLElement | null;
    const frameRect = frameEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const r = range.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return fallback;
    return {
      left: frameRect.left + r.left,
      top: frameRect.top + r.top,
      width: r.width,
      height: r.height,
    };
  } catch {
    return fallback;
  }
}

export const FoliateReader = forwardRef<FoliateReaderHandle, FoliateReaderProps>(
  function FoliateReader({ bookId, onScrollFade, onParagraphPlayFrom }, ref) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
    // Track rendered annotations by ID for incremental partial redraws
    const renderedMapRef = useRef<Map<string, RenderedMarkState>>(new Map());
    const drawnInPassRef = useRef<Set<string> | null>(null);
    const occurrencesRef = useRef(new Map<string, MarkOccurrence[]>());
    const sectionCache = useRef(new WeakMap<Document, {
      index: ReturnType<typeof buildMarkIndex>;
      chapter: number;
      groups: MarkOccurrence[][];
    }>());
    const lastModeRef = useRef<string>("");
    const progressTimerRef = useRef<number | null>(null);
    const pendingProgressRef = useRef<{
      bookId: string;
      progress: { cfi: string; fraction: number; chapter_index: number };
    } | null>(null);
    const lastSavedCfiRef = useRef<string>("");
    const scrollVisTimerRef = useRef<number | null>(null);
    const syncInFlightRef = useRef<Promise<void> | null>(null);
    const syncPendingRef = useRef(false);
    const syncPendingForceRef = useRef(false);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [progressText, setProgressText] = useState("");
    const [capsules, setCapsules] = useState<CrossPageCapsule[]>([]);

    const activeBook = useReaderStore((s) => s.activeBook);
    const annotations = useReaderStore((s) => s.annotations);
    const links = useReaderStore((s) => s.links);
    const paragraphNotes = useReaderStore((s) => s.paragraphNotes);
    const legendCategories = useReaderStore((s) => s.legendCategories);
    const readingMarks = useReaderStore((s) => s.readingMarks);
    const hasMarkIndex = useReaderStore((s) => !!s.vocabHighlightsVersion);
    const localMarks = useMemo(() => {
      if (hasMarkIndex) return readingMarks;
      // Original chapter records are usable even while the library index loads.
      return annotations.filter((a) => a.origin === "user" || a.starred || a.in_personal_review)
        .map((a) => ({
          id: a.id, category_key: a.category_key, style: a.style, exact: a.exact,
          level: a.mastery_level, personal: true, forms: [],
        }));
    }, [hasMarkIndex, annotations, readingMarks]);
    const savedVocabMap = useReaderStore((s) => s.savedVocabMap);
    const masteredVocabSet = useReaderStore((s) => s.masteredVocabSet);
    const forcedHighlightIds = useReaderStore((s) => s.forcedHighlightIds);
    const chapterLoadStatus = useReaderStore((s) => s.chapterLoadStatus);
    const chapterErrors = useReaderStore((s) => s.chapterErrors);
    const currentChapterIndex = useReaderStore((s) => s.currentChapterIndex);
    const spineToChapter = useReaderStore((s) => s.spineToChapter);
    const chapterToSpine = useReaderStore((s) => s.chapterToSpine);
    const theme = useReaderStore((s) => s.theme);
    const mode = useReaderStore((s) => s.mode);
    const density = useReaderStore((s) => s.density);
    const hideMastered = useReaderStore((s) => s.hideMastered);
    const reduceRepeats = useReaderStore((s) => s.reduceRepeats);
    const preferIdiom = useReaderStore((s) => s.preferIdiom);
    const preferNuance = useReaderStore((s) => s.preferNuance);
    const keepPersonalMarks = useReaderStore((s) => s.keepPersonalMarks);
    const showCrossBookVocabInLight = useReaderStore((s) => s.showCrossBookVocabInLight);
    const linkMode = useReaderStore((s) => s.linkMode);
    const fontSize = useReaderStore((s) => s.fontSize);
    const flow = useReaderStore((s) => s.flow);
    const selected = useReaderStore((s) => s.selected);
    const pendingSelection = useReaderStore((s) => s.pendingSelection);
    const pendingLinkStart = useReaderStore((s) => s.pendingLinkStart);
    const pendingJump = useReaderStore((s) => s.pendingJump);
    const bilingualEnabled = useReaderStore((s) => s.bilingualEnabled);
    const vocabHighlightEnabled = useReaderStore((s) => s.vocabHighlightEnabled);
    const blindListening = useReaderStore((s) => s.blindListening);
    const shadowingBarOpen = useReaderStore((s) => s.shadowingBarOpen);

    const setSelected = useReaderStore((s) => s.setSelected);
    const setQuickCardTarget = useReaderStore((s) => s.setQuickCardTarget);
    const setPendingSelection = useReaderStore((s) => s.setPendingSelection);
    const createLink = useReaderStore((s) => s.createLink);
    const cacheAnnotationCfis = useReaderStore((s) => s.cacheAnnotationCfis);
    const cacheLinkCfis = useReaderStore((s) => s.cacheLinkCfis);
    const saveReadingProgress = useReaderStore((s) => s.saveReadingProgress);
    const setTocItems = useReaderStore((s) => s.setTocItems);
    const setReaderLocation = useReaderStore((s) => s.setReaderLocation);
    const loadChapterPack = useReaderStore((s) => s.loadChapterPack);
    const prefetchAdjacentChapter = useReaderStore((s) => s.prefetchAdjacentChapter);
    const evictDistantChapters = useReaderStore((s) => s.evictDistantChapters);
    const clearPendingJump = useReaderStore((s) => s.clearPendingJump);

    const markIndex = useMemo(() => {
      const showReview = shouldShowCrossBookVocabHighlight(mode, vocabHighlightEnabled, showCrossBookVocabInLight);
      const showPersonal = mode === "immersive" ? keepPersonalMarks : mode === "intensive" && vocabHighlightEnabled;
      const hidden = new Set(legendCategories.filter((c) => !c.visible).map((c) => c.category_key));
      return buildMarkIndex(localMarks.filter((mark) =>
        !hidden.has(mark.category_key) && (mark.personal ? showPersonal : showReview)
      ));
    }, [mode, localMarks, vocabHighlightEnabled, showCrossBookVocabInLight, keepPersonalMarks, legendCategories]);

    const stateRef = useRef({
      annotations,
      links,
      paragraphNotes,
      legendCategories,
      markIndex,
      savedVocabMap,
      masteredVocabSet,
      forcedHighlightIds,
      spineToChapter,
      chapterToSpine,
      theme,
      mode,
      density,
      hideMastered,
      reduceRepeats,
      preferIdiom,
      preferNuance,
      keepPersonalMarks,
      showCrossBookVocabInLight,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
      bilingualEnabled,
      vocabHighlightEnabled,
      blindListening,
      shadowingBarOpen,
      onParagraphPlayFrom,
    });
    stateRef.current = {
      annotations,
      links,
      paragraphNotes,
      legendCategories,
      markIndex,
      savedVocabMap,
      masteredVocabSet,
      forcedHighlightIds,
      spineToChapter,
      chapterToSpine,
      theme,
      mode,
      density,
      hideMastered,
      reduceRepeats,
      preferIdiom,
      preferNuance,
      keepPersonalMarks,
      showCrossBookVocabInLight,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
      bilingualEnabled,
      vocabHighlightEnabled,
      blindListening,
      shadowingBarOpen,
      onParagraphPlayFrom,
    };

    const toLogicalChapter = useCallback((sectionIndex: number): number | null => {
      const map = stateRef.current.spineToChapter;
      if (!map || Object.keys(map).length === 0) return sectionIndex;
      const key = String(sectionIndex);
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
    }, []);

    const toSpineIndex = useCallback((chapterIndex: number): number => {
      const map = stateRef.current.chapterToSpine;
      if (!map || Object.keys(map).length === 0) return chapterIndex;
      const key = String(chapterIndex);
      return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : chapterIndex;
    }, []);

    const syncLinkOverlay = useCallback(() => {
      if (!svgRef.current || !stageRef.current || !viewRef.current) return;
      const caps = renderLinkOverlay({
        svgEl: svgRef.current,
        stageEl: stageRef.current,
        view: viewRef.current,
        links: stateRef.current.links,
        mode: stateRef.current.mode,
        linkMode: stateRef.current.linkMode,
        theme: stateRef.current.theme,
        selectedLinkId: stateRef.current.selected?.kind === "link" ? stateRef.current.selected.id : null,
        onSelectLink: (linkId) => setSelected({ kind: "link", id: linkId }),
        chapterToSpine: stateRef.current.chapterToSpine,
      });
      setCapsules(caps);
    }, [setSelected]);

    const syncBilingual = useCallback(() => {
      const contents = viewRef.current?.renderer?.getContents?.() || [];
      const st = stateRef.current;
      const showBilingual = shouldShowBilingual(st.mode, st.bilingualEnabled);
      for (const { index, doc } of contents) {
        const logicalCh = toLogicalChapter(index);
        if (logicalCh === null) continue;
        // CFI-safe bilingual paragraph attributes (hidden in plain mode)
        const paras = Array.from(doc.querySelectorAll("[data-pid]"));
        for (const el of paras) {
          const pid = el.getAttribute("data-pid") || "";
          if (!showBilingual) {
            el.removeAttribute("data-ear-zh");
            el.removeAttribute("data-ear-zh-open");
            continue;
          }
          const pn = st.paragraphNotes.find(
            (p) => p.chapter_index === logicalCh && p.paragraph_id === pid && p.summary_zh
          );
          const annZh = st.annotations.find(
            (a) => a.chapter_index === logicalCh && a.paragraph_id === pid && a.sentence_zh
          );
          const zhText = pn?.summary_zh || annZh?.sentence_zh || "";
          if (zhText) {
            el.setAttribute("data-ear-zh", zhText);
            if (!el.hasAttribute("data-ear-zh-open")) {
              el.setAttribute("data-ear-zh-open", "true");
            }
          } else {
            el.removeAttribute("data-ear-zh");
          }
        }
      }
    }, [toLogicalChapter]);

    const flushPendingProgress = useCallback(
      (keepalive = false) => {
        if (progressTimerRef.current) {
          window.clearTimeout(progressTimerRef.current);
          progressTimerRef.current = null;
        }
        const pending = pendingProgressRef.current;
        if (!pending) return;
        pendingProgressRef.current = null;
        void saveReadingProgress(pending.progress, pending.bookId, { keepalive });
      },
      [saveReadingProgress]
    );

    // Incremental partial redraw with single-flight coalescing
    // Strictly requires mounted section overlayer to be ready before recording rendered marks.
    const runSyncAnnotationsPass = useCallback(
      async (forceFull = false) => {
        const view = viewRef.current;
        if (!view) return;
        const st = stateRef.current;
        const prevMap = renderedMapRef.current;

        const mountedContents = view.renderer?.getContents?.() || [];
        const readySections = new Set(
          mountedContents.filter((c) => Boolean(c.overlayer)).map((c) => c.index)
        );

        // Drop stale entries belonging to unmounted sections (fixes disappear-on-reopen)
        for (const [id, prev] of Array.from(prevMap.entries())) {
          if (!readySections.has(prev.sectionIndex)) {
            prevMap.delete(id);
          }
        }

        // Wait until at least one section overlayer is attached before drawing or recording anything
        if (readySections.size === 0) {
          return;
        }

        const relevantAnns = st.annotations.filter((a) =>
          readySections.has(toSpineIndex(a.chapter_index))
        );

        const selectionResult = selectVisibleAnnotations(relevantAnns, {
          mode: st.mode,
          density: st.density,
          hideMastered: st.hideMastered,
          reduceRepeats: st.reduceRepeats,
          preferIdiom: st.preferIdiom,
          preferNuance: st.preferNuance,
          keepPersonalMarks: st.keepPersonalMarks,
          showCrossBookVocabInLight: st.showCrossBookVocabInLight,
          legendCategories: st.legendCategories,
          learningTerms: st.savedVocabMap,
          masteredTerms: new Set(st.masteredVocabSet),
          forcedHighlightIds: new Set(st.forcedHighlightIds),
        });
        // A rendered occurrence has a local CFI, while the underlying annotation
        // belongs to its original chapter (possibly in another book).
        const occurrences = new Map<string, MarkOccurrence[]>();
        const coveredCfis = new Set<string>();
        const matchedIds = new Set<string>();
        for (const { doc, index } of mountedContents) {
          const chapter = toLogicalChapter(index);
          if (!readySections.has(index) || chapter === null) continue;
          let cached = sectionCache.current.get(doc);
          if (!cached || cached.index !== st.markIndex || cached.chapter !== chapter) {
            cached = { index: st.markIndex, chapter, groups: matchSection(view, doc, index, chapter, st.markIndex) };
            sectionCache.current.set(doc, cached);
          }
          const combined = mergeAnchoredMarks(cached.groups, selectionResult.visible, chapter,
            (cfi) => view.resolveNavigation(cfi).anchor(doc));
          for (const group of combined) {
            occurrences.set(group[0].cfi, group);
            for (const hit of group) {
              coveredCfis.add(hit.cfi);
              for (const m of hit.marks) matchedIds.add(m.id);
            }
          }
        }
        occurrencesRef.current = occurrences;
        const desiredMap = new Map<string, RenderedMarkState>();
        function addVisual(key: string, cfi: string, chapter: number, mark: ReadingMark | Annotation, selected: boolean) {
          const cat = st.legendCategories.find((c) => c.category_key === mark.category_key);
          const style = resolveAnnotationStyle(mark.category_key, mark.style, cat?.style);
          const color = getMorandiColor(st.theme, mark.category_key, cat?.color);
          desiredMap.set(key, { cfi, sectionIndex: toSpineIndex(chapter), style, color, selected, mode: st.mode });
        }
        const selectedId = st.selected?.kind === "annotation" ? st.selected.id : null;
        for (const ann of selectionResult.visible.sort((a, b) => b.exact.length - a.exact.length)) {
          if (!ann.cfi || coveredCfis.has(ann.cfi) || matchedIds.has(ann.id)) continue;
          addVisual(ann.id, ann.cfi, ann.chapter_index, ann, selectedId === ann.id);
        }
        for (const [cfi, [hit]] of occurrences) {
          const mark = hit.marks.find((m) => m.level < 3)!;
          addVisual(cfi, cfi, hit.chapterIndex, mark, hit.marks.some((m) => m.id === selectedId));
        }

        // 1. Remove deleted/hidden/changed annotations
        const toRemove: Array<{ id: string; cfi: string }> = [];
        for (const [id, prev] of prevMap.entries()) {
          const next = desiredMap.get(id);
          const changed =
            forceFull ||
            !next ||
            next.cfi !== prev.cfi ||
            next.sectionIndex !== prev.sectionIndex ||
            next.style !== prev.style ||
            next.color !== prev.color ||
            next.selected !== prev.selected ||
            next.mode !== prev.mode;
          if (changed) {
            toRemove.push({ id, cfi: prev.cfi });
          }
        }
        for (const item of toRemove) {
          try {
            await view.addAnnotation({ value: item.cfi }, true);
          } catch {
            // section may be unmounted
          }
          prevMap.delete(item.id);
        }

        // 2. Add only new or changed annotations (longest-to-shortest order)
        // Only register in prevMap when draw-annotation actually fired on a ready overlayer!
        const drawnKeys = new Set<string>();
        drawnInPassRef.current = drawnKeys;
        try {
          for (const [id, visual] of desiredMap.entries()) {
            if (prevMap.has(id)) continue;
            try {
              const resolved = view.resolveNavigation(visual.cfi);
              if (!resolved || !readySections.has(resolved.index)) continue;
              await view.addAnnotation({ value: visual.cfi, id });
              if (drawnKeys.has(id) || drawnKeys.has(visual.cfi)) {
                prevMap.set(id, { ...visual, sectionIndex: resolved.index });
              }
            } catch {
              // section not currently mounted or overlay not ready
            }
          }
        } finally {
          drawnInPassRef.current = null;
        }

        syncBilingual();
        requestAnimationFrame(syncLinkOverlay);
      },
      [syncBilingual, syncLinkOverlay, toSpineIndex, toLogicalChapter]
    );

    const syncAnnotationsToView = useCallback(
      async (forceFull = false) => {
        if (syncInFlightRef.current) {
          syncPendingRef.current = true;
          if (forceFull) syncPendingForceRef.current = true;
          return syncInFlightRef.current;
        }
        const loop = (async () => {
          let nextForce = forceFull;
          while (true) {
            syncPendingRef.current = false;
            syncPendingForceRef.current = false;
            await runSyncAnnotationsPass(nextForce);
            if (!syncPendingRef.current) break;
            nextForce = syncPendingForceRef.current;
          }
        })().finally(() => {
          syncInFlightRef.current = null;
        });
        syncInFlightRef.current = loop;
        return loop;
      },
      [runSyncAnnotationsPass]
    );

    const compileSectionCfisIfReady = useCallback(
      async (sectionIndex: number) => {
        const view = viewRef.current;
        if (!view) return;
        const logicalCh = toLogicalChapter(sectionIndex);
        if (logicalCh === null) return;
        const entry = (view.renderer?.getContents?.() || []).find((c) => c.index === sectionIndex);
        if (!entry?.doc) return;
        const { annUpdates, linkUpdates } = compileMissingCfisForSection(
          view,
          entry.doc,
          sectionIndex,
          stateRef.current.annotations,
          stateRef.current.links,
          logicalCh
        );
        if (annUpdates.length > 0) await cacheAnnotationCfis(annUpdates);
        if (linkUpdates.length > 0) await cacheLinkCfis(linkUpdates);
      },
      [cacheAnnotationCfis, cacheLinkCfis, toLogicalChapter]
    );

    const collectVisibleParagraphs = useCallback((): Array<{ pid: string; text: string }> => {
      const contents = viewRef.current?.renderer?.getContents?.() || [];
      const stageRect = stageRef.current?.getBoundingClientRect();
      const out: Array<{ pid: string; text: string }> = [];
      for (const { doc } of contents) {
        const frameEl = doc.defaultView?.frameElement as HTMLElement | null;
        const frameRect = frameEl?.getBoundingClientRect();
        const nodes = doc.querySelectorAll("[data-pid], p");
        nodes.forEach((el, idx) => {
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!text) return;
          if (stageRect && frameRect) {
            const rect = el.getBoundingClientRect();
            const absLeft = frameRect.left + rect.left;
            const absRight = frameRect.left + rect.right;
            const absTop = frameRect.top + rect.top;
            const absBottom = frameRect.top + rect.bottom;
            if (
              absRight < stageRect.left - 8 ||
              absLeft > stageRect.right + 8 ||
              absBottom < stageRect.top - 8 ||
              absTop > stageRect.bottom + 8
            ) {
              return;
            }
          }
          out.push({ pid: el.getAttribute("data-pid") || `p-${idx}`, text });
        });
      }
      return out;
    }, []);

    const performJumpToLocation = useCallback(
      async (target: JumpTargetInput) => {
        const view = viewRef.current;
        if (!view) return;
        if (target.cfi) {
          await view.goTo(target.cfi);
          return;
        }
        const chIdx = target.chapterIndex;
        if (chIdx === undefined) return;
        void loadChapterPack(bookId, chIdx);
        const spineIdx = toSpineIndex(chIdx);
        await view.goTo(spineIdx);

        if (!target.paragraphId && !target.exact) return;

        // Wait up to ~1.2s for the target section document to mount
        let entry = (view.renderer?.getContents?.() || []).find((c) => c.index === spineIdx);
        for (let attempt = 0; attempt < 24 && !entry?.doc; attempt++) {
          await new Promise((r) => setTimeout(r, 50));
          entry = (view.renderer?.getContents?.() || []).find((c) => c.index === spineIdx);
        }
        if (!entry?.doc) return;

        const doc = entry.doc;
        let range: Range | null = null;
        if (target.exact) {
          range = resolveAnchorRangeInDoc(doc, target.paragraphId || "", target.exact);
        }
        if (!range && target.paragraphId) {
          const paraEl =
            doc.querySelector(`[data-pid="${CSS.escape(target.paragraphId)}"]`) ||
            doc.getElementById(target.paragraphId);
          if (paraEl) {
            range = doc.createRange();
            range.selectNodeContents(paraEl);
          }
        }
        if (range) {
          try {
            const cfi = view.getCFI(spineIdx, range);
            if (cfi) {
              await view.goTo(cfi);
              return;
            }
          } catch {
            // fallback to scrollIntoView below
          }
        }
        if (target.paragraphId) {
          const paraEl =
            doc.querySelector(`[data-pid="${CSS.escape(target.paragraphId)}"]`) ||
            doc.getElementById(target.paragraphId);
          paraEl?.scrollIntoView({ behavior: "auto", block: "center" });
        }
      },
      [bookId, loadChapterPack, toSpineIndex]
    );

    useImperativeHandle(
      ref,
      () => ({
        async goTo(target) {
          if (typeof target === "number") {
            const logical = toLogicalChapter(target);
            if (logical !== null) void loadChapterPack(bookId, logical);
          }
          await viewRef.current?.goTo(target);
        },
        async jumpToLocation(target) {
          await performJumpToLocation(target);
        },
        async next() {
          await viewRef.current?.next();
        },
        async prev() {
          await viewRef.current?.prev();
        },
        async turnPageIfPossible() {
          const view = viewRef.current;
          if (!view) return false;
          const before = view.lastLocation?.cfi || "";
          await view.next();
          await new Promise((r) => setTimeout(r, 120));
          const after = view.lastLocation?.cfi || "";
          return Boolean(after && after !== before);
        },
        getVisibleParagraphs() {
          return collectVisibleParagraphs();
        },
        getCurrentCfi() {
          return viewRef.current?.lastLocation?.cfi || null;
        },
        flushPendingProgress() {
          flushPendingProgress(false);
        },
        highlightParagraph(pid) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            doc.querySelectorAll("[data-tts-active]").forEach((el) => el.removeAttribute("data-tts-active"));
            if (!pid) {
              getCssHighlights(doc)?.delete("ear-tts-word");
              continue;
            }
            const target = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (target) {
              target.setAttribute("data-tts-active", "true");
              target.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }
          }
        },
        highlightWord(pid, wordIndex, wordText) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            const registry = getCssHighlights(doc);
            const HighlightCtor = getHighlightCtor(doc);
            if (!registry || !HighlightCtor) continue;
            if (!pid || wordIndex < 0 || !wordText) {
              registry.delete("ear-tts-word");
              continue;
            }
            const para = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (!para) continue;
            const cleanWord = wordText.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9'-]+$/g, "");
            if (!cleanWord) continue;
            const fullText = para.textContent || "";
            const words = fullText.split(/\s+/);
            const approxChar = Math.floor(
              (wordIndex / Math.max(1, words.length)) * Math.max(0, fullText.length - 10)
            );
            const searchWindow = fullText.slice(Math.max(0, approxChar - 32));
            const relIdx = searchWindow.toLowerCase().indexOf(cleanWord.toLowerCase());
            const prefixHint =
              relIdx >= 0
                ? fullText.slice(
                    Math.max(0, Math.max(0, approxChar - 32) + relIdx - 12),
                    Math.max(0, approxChar - 32) + relIdx
                  )
                : "";
            const range = findRangeInElement(para, cleanWord, prefixHint, "");
            if (range) {
              registry.set("ear-tts-word", new HighlightCtor(range));
            }
          }
        },
        scrollToParagraph(pid) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            const target = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (target) {
              target.scrollIntoView({ behavior: "smooth", block: "center" });
              return true;
            }
          }
          return false;
        },
        async searchBook(query) {
          const view = viewRef.current;
          if (!view?.search) return [];
          const out: Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }> = [];
          for await (const res of view.search({ query })) {
            if (res && typeof res === "object" && Array.isArray(res.subitems)) {
              out.push({ label: res.label || "", subitems: res.subitems });
            }
          }
          return out;
        },
        clearSearch() {
          viewRef.current?.clearSearch?.();
        },
      }),
      [bookId, collectVisibleParagraphs, flushPendingProgress, loadChapterPack, performJumpToLocation, toLogicalChapter]
    );

    // Mount foliate-view when bookId changes
    useEffect(() => {
      let disposed = false;
      if (progressTimerRef.current) {
        window.clearTimeout(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      pendingProgressRef.current = null;
      lastSavedCfiRef.current = "";
      let initializing = true;
      let sawRelocateDuringInit = false;
      let initialRelocateSettled = false;
      const hasInitialJump = Boolean(pendingJump);
      const host = hostRef.current;
      if (!host) return;
      host.innerHTML = "";
      renderedMapRef.current.clear();
      occurrencesRef.current.clear();
      setLoading(true);
      setError(null);

      const view = document.createElement("foliate-view") as FoliateViewElement;
      view.style.display = "block";
      view.style.width = "100%";
      view.style.height = "100%";
      viewRef.current = view;
      host.appendChild(view);

      const handleDrawAnnotation = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        const { draw, annotation } = detail;
        const occurrence = occurrencesRef.current.get(annotation.value)?.[0];
        const ann = occurrence?.marks.find((m) => m.level < 3) ||
          (annotation.id && stateRef.current.annotations.find((a) => a.id === annotation.id)) ||
          stateRef.current.annotations.find((a) => a.cfi === annotation.value);
        if (!ann) return;
        const cat = stateRef.current.legendCategories.find((c) => c.category_key === ann.category_key);
        const style = resolveAnnotationStyle(ann.category_key, ann.style, cat?.style);
        const color = getMorandiColor(stateRef.current.theme, ann.category_key, cat?.color);
        const isSel =
          stateRef.current.selected?.kind === "annotation" &&
          (occurrence ? occurrence.marks.some((m) => m.id === stateRef.current.selected?.id) : stateRef.current.selected.id === ann.id);
        draw(createOverlayerDrawFn(style), {
          color,
          mode: stateRef.current.mode,
          selected: isSel,
          style,
        });
        if (drawnInPassRef.current) {
          if (annotation.id) drawnInPassRef.current.add(annotation.id);
          if (annotation.value) drawnInPassRef.current.add(annotation.value);
        }
      };

      const handleCreateOverlay = (ev: Event) => {
        const { index } = (ev as CustomEvent).detail as { index: number };
        // Clear any stale render records for this section before re-rendering
        for (const [id, prev] of Array.from(renderedMapRef.current.entries())) {
          if (prev.sectionIndex === index) {
            renderedMapRef.current.delete(id);
          }
        }
        // IMPORTANT: foliate-js fires "create-overlay" right BEFORE attach(overlayer),
        // so defer sync by a microtask so c.overlayer is actually present.
        queueMicrotask(() => {
          if (disposed) return;
          void compileSectionCfisIfReady(index).then(() => {
            if (!disposed) void syncAnnotationsToView();
          });
        });
      };

      const handleShowAnnotation = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        if (detail.range?.startContainer?.ownerDocument?.getSelection()?.isCollapsed === false) return;
        const group = occurrencesRef.current.get(detail.value);
        if (group) {
          setPendingSelection(null);
          setQuickCardTarget({
            annotationId: group[0].marks.find((m) => m.level < 3)!.id,
            rect: getAnnotationClientRect(view, { cfi: detail.value }),
            matches: group.map((hit) => ({
              selection: occurrenceSelection(hit),
              ids: hit.marks.map((m) => m.id),
            })),
          });
          return;
        }
        const ann =
          (detail.id && stateRef.current.annotations.find((a) => a.id === detail.id)) ||
          stateRef.current.annotations.find((a) => a.cfi === detail.value);
        if (!ann) return;
        setPendingSelection(null);
        if (stateRef.current.mode === "immersive") {
          // Light reading: compact brief Chinese gloss popover without opening full drawer
          setQuickCardTarget({
            annotationId: ann.id,
            rect: getAnnotationClientRect(view, ann),
          });
        } else {
          setQuickCardTarget(null);
          setSelected({ kind: "annotation", id: ann.id });
        }
      };

      const handleLoad = async (ev: Event) => {
        const { doc, index } = (ev as CustomEvent).detail as { doc: Document; index: number };
        // Reset rendered records for this section when a fresh document loads
        for (const [id, prev] of Array.from(renderedMapRef.current.entries())) {
          if (prev.sectionIndex === index) {
            renderedMapRef.current.delete(id);
          }
        }
        const css = buildReaderIframeCSS(
          stateRef.current.theme,
          stateRef.current.fontSize,
          stateRef.current.mode,
          {
            bilingual: shouldShowBilingual(stateRef.current.mode, stateRef.current.bilingualEnabled),
            blindListening: stateRef.current.blindListening,
          }
        );
        view.renderer?.setStyles?.(css);

        const logicalCh = toLogicalChapter(index);
        if (logicalCh !== null) {
          // Ensure chapter pack is fetched for the mounted logical chapter
          void loadChapterPack(bookId, logicalCh).then(async () => {
            if (disposed) return;
            await compileSectionCfisIfReady(index);
            await syncAnnotationsToView();
          });
        }

        // Allow Esc inside iframe document to close popovers/selection menus
        doc.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            setQuickCardTarget(null);
            setPendingSelection(null);
          }
        });

        doc.addEventListener("click", () => setQuickCardTarget(null), true);

        // Paragraph click handlers
        doc.addEventListener("click", (e) => {
          const target = e.target as Element | null;
          const paraEl = target?.closest?.("[data-pid]") as HTMLElement | null;
          const sel = doc.defaultView?.getSelection();
          if (sel && !sel.isCollapsed) return;

          if (!paraEl) return;
          const pid = paraEl.getAttribute("data-pid") || "";

          if (stateRef.current.blindListening) {
            const cur = paraEl.getAttribute("data-blind-revealed") === "true";
            paraEl.setAttribute("data-blind-revealed", cur ? "false" : "true");
          }
          if (
            shouldShowBilingual(stateRef.current.mode, stateRef.current.bilingualEnabled) &&
            paraEl.hasAttribute("data-ear-zh")
          ) {
            const cur = paraEl.getAttribute("data-ear-zh-open") !== "false";
            paraEl.setAttribute("data-ear-zh-open", cur ? "false" : "true");
          }
          if (e.altKey || stateRef.current.shadowingBarOpen) {
            if (pid) stateRef.current.onParagraphPlayFrom?.(pid);
          }
        });

        const handleSel = () => {
          setTimeout(() => {
            const sel = doc.defaultView?.getSelection();
            if (!sel || sel.isCollapsed) {
              setPendingSelection(null);
              return;
            }
            const exact = sel.toString().trim();
            if (!exact || exact.length > 320) {
              setPendingSelection(null);
              return;
            }
            const range = sel.getRangeAt(0);
            let node: Node | null = range.startContainer;
            let pid = "";
            let paraEl: Element | null = null;
            while (node && node !== doc.body) {
              if (node instanceof doc.defaultView!.Element && node.hasAttribute("data-pid")) {
                pid = node.getAttribute("data-pid") || "";
                paraEl = node;
                break;
              }
              node = node.parentNode;
            }
            const contextRoot = paraEl || range.startContainer.parentElement || doc.body;
            let rawBefore = "";
            let rawAfter = "";
            try {
              const preRange = doc.createRange();
              preRange.selectNodeContents(contextRoot);
              preRange.setEnd(range.startContainer, range.startOffset);
              rawBefore = preRange.toString();

              const postRange = doc.createRange();
              postRange.selectNodeContents(contextRoot);
              postRange.setStart(range.endContainer, range.endOffset);
              rawAfter = postRange.toString();
            } catch {
              rawBefore = "";
              rawAfter = "";
            }
            const extracted = extractSelectionContext(rawBefore, range.toString(), rawAfter);
            const prefix = extracted.prefix;
            const suffix = extracted.suffix;
            const contextSentence = extracted.contextSentence;
            const fullNodeText = extracted.paragraphText;

            let cfi = "";
            try {
              cfi = view.getCFI(index, range);
            } catch {
              cfi = "";
            }

            const selLogicalCh = toLogicalChapter(index) ?? index;
            if (stateRef.current.pendingLinkStart) {
              const start = stateRef.current.pendingLinkStart;
              void createLink({
                link_type: "user_link",
                label: `${start.exact} → ${exact}`,
                line_style: "solid",
                from_chapter: start.chapterIndex,
                from_pid: start.paragraphId,
                from_exact: start.exact,
                from_prefix: start.prefix,
                from_suffix: start.suffix,
                from_cfi: start.cfi,
                to_chapter: selLogicalCh,
                to_pid: pid,
                to_exact: exact,
                to_prefix: prefix,
                to_suffix: suffix,
                to_cfi: cfi,
                note: "阅读过程中手动创建的语义连线。",
              });
              sel.removeAllRanges();
              return;
            }

            const frameEl = doc.defaultView?.frameElement as HTMLElement | null;
            const frameRect = frameEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
            const r = range.getBoundingClientRect();
            setQuickCardTarget(null);
            setPendingSelection({
              chapterIndex: selLogicalCh,
              paragraphId: pid,
              exact,
              prefix,
              suffix,
              contextSentence,
              paragraphText: fullNodeText,
              cfi,
              rect: {
                left: frameRect.left + r.left,
                top: frameRect.top + r.top,
                width: r.width,
                height: r.height,
              },
            });
          }, 15);
        };

        doc.addEventListener("mouseup", handleSel);
        doc.addEventListener("touchend", handleSel);

        let lastScroll = 0;
        doc.addEventListener(
          "scroll",
          () => {
            const cur = doc.documentElement.scrollTop || doc.body.scrollTop || 0;
            if (cur > lastScroll + 12 && cur > 60) onScrollFade(true);
            else if (cur < lastScroll - 12 || cur <= 30) onScrollFade(false);
            lastScroll = cur;
            requestAnimationFrame(syncLinkOverlay);
            if (scrollVisTimerRef.current) window.clearTimeout(scrollVisTimerRef.current);
            scrollVisTimerRef.current = window.setTimeout(() => {
              if (disposed) return;
              const visPids = collectVisibleParagraphs().map((p) => p.pid);
              const ch = toLogicalChapter(index);
              if (ch !== null) {
                setReaderLocation(ch, useReaderStore.getState().currentChapterLabel, visPids);
              }
            }, 140);
          },
          { passive: true }
        );

        await compileSectionCfisIfReady(index);
        await syncAnnotationsToView();
      };

      const handleRelocate = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        if (!Number.isFinite(detail.fraction)) return;
        const pct = Math.round(detail.fraction * 100);
        const chapLabel = detail.tocItem?.label || "";
        setProgressText(`${chapLabel ? `${chapLabel} · ` : ""}${pct}%`);
        const contents = view.renderer?.getContents?.() || [];
        const activeSpineIdx = contents[0]?.index ?? 0;
        const activeLogicalIdx = toLogicalChapter(activeSpineIdx);
        const visPids = collectVisibleParagraphs().map((p) => p.pid);
        if (activeLogicalIdx !== null) {
          setReaderLocation(activeLogicalIdx, chapLabel, visPids);
          // Load active chapter if missing, prefetch next in idle time, evict distant chapters
          void loadChapterPack(bookId, activeLogicalIdx).then(async () => {
            if (disposed) return;
            await compileSectionCfisIfReady(activeSpineIdx);
            await syncAnnotationsToView();
          });
          prefetchAdjacentChapter(bookId, activeLogicalIdx);
          evictDistantChapters(activeLogicalIdx);
        }
        if (initializing) {
          sawRelocateDuringInit = true;
          if (detail.cfi) lastSavedCfiRef.current = detail.cfi;
        } else if (!initialRelocateSettled) {
          initialRelocateSettled = true;
          if (detail.cfi) lastSavedCfiRef.current = detail.cfi;
        } else if (detail.cfi && detail.cfi !== lastSavedCfiRef.current) {
          lastSavedCfiRef.current = detail.cfi;
          if (progressTimerRef.current) window.clearTimeout(progressTimerRef.current);
          const progPayload = {
            cfi: detail.cfi as string,
            fraction: detail.fraction as number,
            chapter_index: activeLogicalIdx ?? 0,
          };
          pendingProgressRef.current = { bookId, progress: progPayload };
          progressTimerRef.current = window.setTimeout(() => {
            progressTimerRef.current = null;
            if (
              pendingProgressRef.current &&
              pendingProgressRef.current.bookId === bookId &&
              pendingProgressRef.current.progress.cfi === progPayload.cfi
            ) {
              pendingProgressRef.current = null;
            }
            if (!disposed) void saveReadingProgress(progPayload, bookId);
          }, 600);
        }
        syncBilingual();
        requestAnimationFrame(syncLinkOverlay);
      };

      view.addEventListener("draw-annotation", handleDrawAnnotation);
      view.addEventListener("create-overlay", handleCreateOverlay);
      view.addEventListener("show-annotation", handleShowAnnotation);
      view.addEventListener("load", handleLoad);
      view.addEventListener("relocate", handleRelocate);

      (async () => {
        try {
          const [epubFile, queuedProgMut] = await Promise.all([
            api.fetchEpubFile(bookId),
            getOfflineMutation(`progress:${bookId}`),
          ]);
          if (disposed) return;
          await view.open(epubFile);
          if (disposed) return;

          const curBook = useReaderStore.getState().activeBook || activeBook;
          if (curBook && ["md", "txt", "pdf", "url"].includes(curBook.source_type)) {
            view.book?.sections?.forEach((section, index) => {
              const origLoad = section.load.bind(section);
              const chapterUrl = `/api/books/${bookId}/reader/chapters/${index}`;
              section.load = async () => {
                const hasCachedHtml = async (): Promise<boolean> => {
                  if (typeof caches === "undefined") return false;
                  try {
                    const cached = await caches.match(chapterUrl);
                    return Boolean(
                      cached &&
                        cached.ok &&
                        (cached.headers.get("content-type") || "").toLowerCase().includes("text/html")
                    );
                  } catch {
                    return false;
                  }
                };
                if (!navigator.onLine) {
                  return (await hasCachedHtml()) ? chapterUrl : origLoad();
                }
                try {
                  const resp = await fetch(chapterUrl, { method: "GET" });
                  if (
                    resp.ok &&
                    (resp.headers.get("content-type") || "").toLowerCase().includes("text/html")
                  ) {
                    if (typeof caches !== "undefined") {
                      try {
                        const cache = await caches.open("ear-pwa-v2");
                        await cache.put(chapterUrl, resp.clone());
                      } catch {
                        // ignore quota errors
                      }
                    }
                    return chapterUrl;
                  }
                } catch {
                  // network failed while switching offline -> fall back below
                }
                return (await hasCachedHtml()) ? chapterUrl : origLoad();
              };
            });
          }

          setTocItems(Array.isArray(view.book?.toc) ? view.book!.toc! : []);

          if (view.renderer) {
            view.renderer.setAttribute("flow", flow);
            view.renderer.setAttribute("max-inline-size", "720px");
            view.renderer.setAttribute("max-column-count", "1");
            view.renderer.setAttribute("gap", "5%");
            view.renderer.setAttribute("margin", "36px");
          }

          const jumpTarget = pendingJump;
          const queuedCfi =
            typeof queuedProgMut?.payload?.cfi === "string"
              ? queuedProgMut.payload.cfi
              : undefined;
          const savedCfi = jumpTarget?.cfi || queuedCfi || curBook?.reading_progress?.cfi;
          lastSavedCfiRef.current = savedCfi || "";
          if (jumpTarget?.cfi) {
            await view.init({ lastLocation: jumpTarget.cfi });
          } else if (jumpTarget?.chapterIndex !== undefined) {
            await view.init({ showTextStart: true });
            await performJumpToLocation(jumpTarget);
          } else {
            await view.init({ lastLocation: savedCfi, showTextStart: !savedCfi });
          }
          initializing = false;
          if (view.lastLocation?.cfi) {
            lastSavedCfiRef.current = view.lastLocation.cfi;
          }
          if (sawRelocateDuringInit || hasInitialJump) {
            initialRelocateSettled = true;
          }
          clearPendingJump();
          if (!disposed) setLoading(false);
        } catch (err) {
          if (!disposed) {
            setError(err instanceof Error ? err.message : "无法打开 EPUB 文件");
            setLoading(false);
          }
        }
      })();

      const handleResize = () => requestAnimationFrame(syncLinkOverlay);
      const handlePageHide = () => flushPendingProgress(true);
      const handleVisibilityChange = () => {
        if (document.visibilityState === "hidden") flushPendingProgress(true);
      };
      window.addEventListener("resize", handleResize);
      window.addEventListener("pagehide", handlePageHide);
      document.addEventListener("visibilitychange", handleVisibilityChange);

      return () => {
        disposed = true;
        flushPendingProgress(false);
        if (scrollVisTimerRef.current) window.clearTimeout(scrollVisTimerRef.current);
        window.removeEventListener("resize", handleResize);
        window.removeEventListener("pagehide", handlePageHide);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        try {
          view.close();
        } catch {
          // ignore
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId]);

    // After using the selection menu, release the native iframe selection so
    // the very next click on the same word opens its new or restored mark.
    useEffect(() => {
      if (pendingSelection) return;
      for (const { doc } of viewRef.current?.renderer?.getContents?.() ?? []) {
        const selection = doc.getSelection();
        if (selection && !selection.isCollapsed) selection.removeAllRanges();
      }
    }, [pendingSelection]);

    // Handle same-book jump requests (e.g., global search click while already reading this book)
    useEffect(() => {
      if (!pendingJump || loading || !viewRef.current) return;
      void performJumpToLocation(pendingJump).finally(() => {
        clearPendingJump();
      });
    }, [pendingJump, loading, performJumpToLocation, clearPendingJump]);

    // Apply live style, mode, density, light toggles & incremental annotation updates
    useEffect(() => {
      const view = viewRef.current;
      if (!view?.renderer) return;
      const modeChanged = lastModeRef.current !== "" && lastModeRef.current !== mode;
      const savedCfi = modeChanged ? view.lastLocation?.cfi : null;
      lastModeRef.current = mode;

      view.renderer.setAttribute("flow", flow);
      view.renderer.setStyles?.(
        buildReaderIframeCSS(theme, fontSize, mode, {
          bilingual: shouldShowBilingual(mode, bilingualEnabled),
          blindListening,
        })
      );
      void syncAnnotationsToView();

      if (savedCfi) {
        // Restore exact sentence CFI after sidebar width / mode change triggers re-pagination
        window.setTimeout(() => {
          void view.goTo(savedCfi);
        }, 90);
      }
    }, [
      theme,
      fontSize,
      flow,
      mode,
      density,
      hideMastered,
      reduceRepeats,
      preferIdiom,
      preferNuance,
      keepPersonalMarks,
      showCrossBookVocabInLight,
      bilingualEnabled,
      blindListening,
      vocabHighlightEnabled,
      markIndex,
      savedVocabMap,
      masteredVocabSet,
      forcedHighlightIds,
      paragraphNotes,
      annotations,
      legendCategories,
      spineToChapter,
      chapterToSpine,
      selected,
      syncAnnotationsToView,
    ]);

    useEffect(() => {
      requestAnimationFrame(syncLinkOverlay);
    }, [links, linkMode, mode, theme, selected, syncLinkOverlay]);

    const chStatus = chapterLoadStatus[currentChapterIndex];
    const chError = chapterErrors[currentChapterIndex];

    return (
      <div className="foliate-stage" ref={stageRef}>
        <div className="foliate-host" ref={hostRef} />
        <svg className="link-svg-layer" ref={svgRef} aria-hidden="true" />

        <div className="cross-page-layer">
          {capsules.map((cap) => (
            <button
              key={cap.linkId}
              type="button"
              className="cross-capsule-btn"
              style={{ left: cap.x, top: cap.y, borderColor: cap.color }}
              onClick={async () => {
                setSelected({ kind: "link", id: cap.linkId });
                if (cap.targetChapter !== currentChapterIndex) {
                  await loadChapterPack(bookId, cap.targetChapter);
                }
              }}
              title={cap.label}
            >
              <span>{cap.direction === "prev" ? "前文:" : "下文:"}</span>
              <strong>{cap.remoteExact.slice(0, 18)}</strong>
            </button>
          ))}
        </div>

        {flow === "paginated" && (
          <>
            <button
              type="button"
              className="page-nav-zone prev"
              onClick={() => void viewRef.current?.prev()}
              aria-label="上一页"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              className="page-nav-zone next"
              onClick={() => void viewRef.current?.next()}
              aria-label="下一页"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}

        {chStatus === "loading" && !loading && (
          <div className="chapter-status-pill" role="status">
            正在加载本章批注…
          </div>
        )}
        {chStatus === "error" && !loading && (
          <button
            type="button"
            className="chapter-status-pill error"
            onClick={() => void loadChapterPack(bookId, currentChapterIndex, { force: true })}
            title={chError || "重新加载本章批注"}
          >
            <RefreshCw size={12} /> 本章批注未加载，点击重试
          </button>
        )}

        {progressText && <div className="reader-progress-bar">{progressText}</div>}

        {loading && <div className="stage-overlay-msg">正在加载 EPUB 排版引擎…</div>}
        {error && <div className="stage-overlay-msg error">加载失败：{error}</div>}
      </div>
    );
  }
);
