import { create } from "zustand";
import { api, ApiError } from "../api/client";
import {
  DEFAULT_APPRECIATION_LABELS,
  type Annotation,
  type AppreciationLabels,
  type Book,
  type BookNote,
  type BookPreferences,
  type EntityItem,
  type FlowMode,
  type LegendCategory,
  type LinkItem,
  type LinkMode,
  type ParagraphNote,
  type ReadingDensity,
  type ReadingMode,
  type ReadingMark,
  type ThemeId,
  type TocItem,
} from "../types/api";
import { DEFAULT_GEMINI_PROMPT_TEMPLATE } from "../utils/geminiPrompt";
import {
  enqueueOfflineMutation,
  getOfflineMutation,
  listOfflineMutations,
  removeOfflineMutation,
  type OfflineMutation,
  type SyncState,
} from "../utils/offlineQueue";

export interface OfflineConflictItem {
  mutation: OfflineMutation;
  serverAnnotation: Annotation;
}
import { normalizeTermKey } from "../utils/textContext";

export type SelectedTarget =
  | { kind: "annotation"; id: string }
  | { kind: "link"; id: string }
  | { kind: "paragraph_note"; id: string; paragraphId: string; chapterIndex: number };

export interface MarkTarget {
  selection: Omit<PendingSelection, "rect">;
  ids: string[];
}

export interface QuickCardTarget {
  matches?: MarkTarget[];
  annotationId: string;
  rect: { left: number; top: number; width: number; height: number };
}

export interface PendingSelection {
  chapterIndex: number;
  paragraphId: string;
  exact: string;
  prefix: string;
  suffix: string;
  contextSentence: string;
  paragraphText: string;
  cfi: string;
  rect: { left: number; top: number; width: number; height: number };
}

export interface PendingLinkStart {
  chapterIndex: number;
  paragraphId: string;
  exact: string;
  prefix: string;
  suffix: string;
  cfi: string;
}

export interface AnnotationDraft {
  short_gloss?: string;
  note?: string;
  craft_tags?: string[];
  plain_rewrite?: string;
  why_it_works?: string;
  takeaway?: string;
  my_examples?: string[];
  tags?: string[];
}

export function buildPatchFromDraft(draft: AnnotationDraft): Partial<Annotation> {
  const patch: Partial<Annotation> = {};
  if (draft.short_gloss !== undefined) patch.short_gloss = draft.short_gloss;
  if (draft.note !== undefined) patch.note = draft.note;
  if (draft.tags !== undefined) patch.tags = draft.tags;
  const app: Record<string, unknown> = {};
  if (draft.craft_tags !== undefined) app.craft_tags = draft.craft_tags;
  if (draft.plain_rewrite !== undefined) app.plain_rewrite = draft.plain_rewrite;
  if (draft.why_it_works !== undefined) app.why_it_works = draft.why_it_works;
  if (draft.takeaway !== undefined) app.takeaway = draft.takeaway;
  const extra: Record<string, unknown> = {};
  if (Object.keys(app).length > 0) extra.appreciation = app;
  if (draft.my_examples !== undefined) extra.my_examples = draft.my_examples;
  if (Object.keys(extra).length > 0) patch.extra_data = extra as Annotation["extra_data"];
  return patch;
}

export function flattenPatchToDraft(patch: Partial<Annotation>): AnnotationDraft {
  const out: AnnotationDraft = {};
  if (patch.short_gloss !== undefined) out.short_gloss = patch.short_gloss;
  if (patch.note !== undefined) out.note = patch.note;
  if (patch.tags !== undefined) out.tags = patch.tags;
  const extra = patch.extra_data as Record<string, unknown> | undefined;
  if (extra) {
    if (Array.isArray(extra.my_examples)) out.my_examples = extra.my_examples as string[];
    const app = extra.appreciation as Record<string, unknown> | undefined;
    if (app && typeof app === "object") {
      if (Array.isArray(app.craft_tags)) out.craft_tags = app.craft_tags as string[];
      if (typeof app.plain_rewrite === "string") out.plain_rewrite = app.plain_rewrite;
      if (typeof app.why_it_works === "string") out.why_it_works = app.why_it_works;
      if (typeof app.takeaway === "string") out.takeaway = app.takeaway;
    }
  }
  return out;
}

function isDesktopViewport(): boolean {
  return typeof window === "undefined" ? true : window.innerWidth > 900;
}

function getStoredDataSourceMode(): "chapter" | "full" {
  try {
    const raw = localStorage.getItem("ear.dataSourceMode");
    return raw === "full" ? "full" : "chapter";
  } catch {
    return "chapter";
  }
}

function mergeBookNotesList(wholeBook: BookNote[], chapterNotes: BookNote[]): BookNote[] {
  const map = new Map<string, BookNote>();
  for (const n of chapterNotes) map.set(n.id, n);
  for (const n of wholeBook) map.set(n.id, n);
  return Array.from(map.values());
}

export interface PendingJumpTarget {
  cfi?: string | null;
  paragraphId?: string;
  chapterIndex?: number;
  annotationId?: string;
  exact?: string;
}

export interface ChapterPackCacheEntry {
  chapterIndex: number;
  packVersion: number;
  contentFingerprint: string;
  annotations: Annotation[];
  links: LinkItem[];
  paragraphNotes: ParagraphNote[];
  bookNotes: BookNote[];
  fetchedAt: number;
}

export type ChapterLoadStatus = "idle" | "loading" | "ready" | "error";

export type AppView = "library" | "reader" | "vocab";
export type VocabTab = "vocab" | "sentences" | "notes" | "review";
export type LeftDrawerTab = "toc" | "search" | "xray" | "notes";

function getStoredWidth(): number {
  try {
    const raw = localStorage.getItem("ear.rightDrawerWidth");
    const n = raw ? Number(raw) : 360;
    return Number.isFinite(n) ? Math.max(300, Math.min(560, n)) : 360;
  } catch {
    return 360;
  }
}

function parseAppreciationLabels(raw?: string): AppreciationLabels {
  if (!raw) return DEFAULT_APPRECIATION_LABELS;
  try {
    const parsed = JSON.parse(raw) as Partial<AppreciationLabels>;
    return {
      section_title: parsed.section_title?.trim() || DEFAULT_APPRECIATION_LABELS.section_title,
      plain_rewrite: parsed.plain_rewrite?.trim() || DEFAULT_APPRECIATION_LABELS.plain_rewrite,
      original_sentence: parsed.original_sentence?.trim() || DEFAULT_APPRECIATION_LABELS.original_sentence,
      why_it_works: parsed.why_it_works?.trim() || DEFAULT_APPRECIATION_LABELS.why_it_works,
      takeaway: parsed.takeaway?.trim() || DEFAULT_APPRECIATION_LABELS.takeaway,
    };
  } catch {
    return DEFAULT_APPRECIATION_LABELS;
  }
}

function flattenChapterCache(cache: Record<number, ChapterPackCacheEntry>): {
  annotations: Annotation[];
  links: LinkItem[];
  paragraphNotes: ParagraphNote[];
  bookNotes: BookNote[];
} {
  const annMap = new Map<string, Annotation>();
  const linkMap = new Map<string, LinkItem>();
  const pnoteMap = new Map<string, ParagraphNote>();
  const bnoteMap = new Map<string, BookNote>();
  for (const ch of Object.values(cache)) {
    for (const a of ch.annotations) annMap.set(a.id, a);
    for (const l of ch.links) linkMap.set(l.id, l);
    for (const p of ch.paragraphNotes) pnoteMap.set(p.id, p);
    for (const b of ch.bookNotes) bnoteMap.set(b.id, b);
  }
  return {
    annotations: Array.from(annMap.values()),
    links: Array.from(linkMap.values()),
    paragraphNotes: Array.from(pnoteMap.values()),
    bookNotes: Array.from(bnoteMap.values()),
  };
}

let toastTimer: number | null = null;
let bookSessionSeq = 0;
let highlightRequestSeq = 0;
let flushInFlight: Promise<void> | null = null;
let flushPendingRerun = false;
const inFlightChapters = new Map<string, { controller: AbortController; promise: Promise<void> }>();
// Keep writes to the same record in user order, including offline retries. Independent
// records can still save concurrently and a rejected write never blocks the next one.
const pendingWrites = new Map<string, Promise<unknown>>();

function runOrdered<T>(key: string, write: () => Promise<T>): Promise<T> {
  const prior = pendingWrites.get(key);
  const next = prior ? prior.then(write, write) : write();
  pendingWrites.set(key, next);
  return next.finally(() => {
    if (pendingWrites.get(key) === next) pendingWrites.delete(key);
  });
}

function computeQueuedAnnIds(items: OfflineMutation[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const item of items) {
    if (item.kind === "annotation_patch") {
      out[item.targetId] = true;
    }
  }
  return out;
}

function computeQueuedProgressByBook(items: OfflineMutation[]): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const item of items) {
    if (item.kind === "progress" && item.payload && typeof item.payload === "object") {
      out[item.targetId] = item.payload;
    }
  }
  return out;
}

function applyQueuedProgressToBook(book: Book, queuedProgress?: Record<string, unknown> | null): Book {
  if (!queuedProgress || Object.keys(queuedProgress).length === 0) return book;
  return {
    ...book,
    reading_progress: { ...(book.reading_progress || {}), ...queuedProgress },
  };
}

function computeQueuedDrafts(items: OfflineMutation[]): Record<string, AnnotationDraft> {
  const out: Record<string, AnnotationDraft> = {};
  for (const item of items) {
    if (item.kind === "annotation_patch" && item.payload && typeof item.payload === "object") {
      const flat = flattenPatchToDraft(item.payload as Partial<Annotation>);
      if (Object.keys(flat).length > 0) {
        out[item.targetId] = { ...(out[item.targetId] || {}), ...flat };
      }
    }
  }
  return out;
}

function mergeDraftMaps(
  queued: Record<string, AnnotationDraft>,
  current: Record<string, AnnotationDraft>
): Record<string, AnnotationDraft> {
  if (Object.keys(queued).length === 0) return current;
  const out: Record<string, AnnotationDraft> = { ...current };
  for (const [annId, qDraft] of Object.entries(queued)) {
    out[annId] = { ...qDraft, ...(current[annId] || {}) };
  }
  return out;
}

function applyDraftToAnnotation(ann: Annotation, draft?: AnnotationDraft): Annotation {
  if (!draft || Object.keys(draft).length === 0) return ann;
  const hasAppField =
    draft.craft_tags !== undefined ||
    draft.plain_rewrite !== undefined ||
    draft.why_it_works !== undefined ||
    draft.takeaway !== undefined;
  const nextExtra =
    draft.my_examples !== undefined || hasAppField
      ? {
          ...(ann.extra_data || {}),
          ...(draft.my_examples !== undefined ? { my_examples: draft.my_examples } : {}),
          ...(hasAppField
            ? {
                appreciation: {
                  ...(ann.extra_data?.appreciation || {}),
                  ...(draft.craft_tags !== undefined ? { craft_tags: draft.craft_tags } : {}),
                  ...(draft.plain_rewrite !== undefined ? { plain_rewrite: draft.plain_rewrite } : {}),
                  ...(draft.why_it_works !== undefined ? { why_it_works: draft.why_it_works } : {}),
                  ...(draft.takeaway !== undefined ? { takeaway: draft.takeaway } : {}),
                },
              }
            : {}),
        }
      : ann.extra_data;
  return {
    ...ann,
    ...(draft.short_gloss !== undefined ? { short_gloss: draft.short_gloss } : {}),
    ...(draft.note !== undefined ? { note: draft.note } : {}),
    ...(draft.tags !== undefined ? { tags: draft.tags } : {}),
    extra_data: nextExtra,
  };
}

function applyDraftsToAnnotations(
  anns: Annotation[],
  drafts: Record<string, AnnotationDraft>
): Annotation[] {
  if (Object.keys(drafts).length === 0) return anns;
  return anns.map((a) => applyDraftToAnnotation(a, drafts[a.id]));
}

interface ReaderState {
  activeView: AppView;
  vocabInitialTab: VocabTab;
  commandPaletteOpen: boolean;
  dueReviewCount: number;
  geminiPromptTemplate: string;
  appreciationLabels: AppreciationLabels;
  toastMessage: string;
  syncStatus: SyncState;
  pendingOfflineCount: number;
  queuedOfflineAnnIds: Record<string, boolean>;
  queuedProgressByBook: Record<string, Record<string, unknown>>;
  offlineConflicts: OfflineConflictItem[];

  books: Book[];
  loadingBooks: boolean;
  activeBook: Book | null;
  activeBookPackVersion: number;
  activeBookFingerprint: string;
  activeChapterCount: number;
  chapterAnnotationCounts: Record<string, number>;
  spineToChapter: Record<string, number>;
  chapterToSpine: Record<string, number>;
  dataSourceMode: "chapter" | "full";
  legendCategories: LegendCategory[];

  // Chapter sliding-window cache & flattened reactive views
  chapterCache: Record<number, ChapterPackCacheEntry>;
  chapterLoadStatus: Record<number, ChapterLoadStatus>;
  chapterErrors: Record<number, string>;
  annotations: Annotation[];
  links: LinkItem[];
  entities: EntityItem[];
  entitiesTotal: number;
  paragraphNotes: ParagraphNote[];
  bookNotes: BookNote[];
  wholeBookNotes: BookNote[];
  loadingBookId: string | null;
  pendingJump: PendingJumpTarget | null;

  // Lightweight cross-book vocabulary highlights (NEVER downloads full vocab details)
  readingMarks: ReadingMark[];
  savedVocabMap: Record<string, number>;
  masteredVocabSet: string[];
  vocabHighlightsVersion: string;

  // Dirty drafts surviving chapter switches / failures / retries (keyed by annotationId)
  unsavedDrafts: Record<string, AnnotationDraft>;

  // Temporary forced-visible annotation IDs (e.g. jump target from search/checklist)
  forcedHighlightIds: string[];

  // Dual drawer & workbench UI state
  leftDrawerOpen: boolean;
  leftDrawerTab: LeftDrawerTab;
  rightDrawerOpen: boolean;
  rightDrawerWidth: number;
  tocItems: TocItem[];
  currentChapterIndex: number;
  currentChapterLabel: string;
  visibleParagraphIds: string[];

  // Book preferences
  theme: ThemeId;
  mode: ReadingMode;
  previousModeBeforePlain: "immersive" | "intensive";
  density: ReadingDensity;
  hideMastered: boolean;
  reduceRepeats: boolean;
  preferIdiom: boolean;
  preferNuance: boolean;
  keepPersonalMarks: boolean;
  showCrossBookVocabInLight: boolean;
  linkMode: LinkMode;
  wordSpeed: number;
  articleSpeed: number;
  fontSize: number;
  flow: FlowMode;

  selected: SelectedTarget | null;
  quickCardTarget: QuickCardTarget | null;
  pendingSelection: PendingSelection | null;
  pendingLinkStart: PendingLinkStart | null;

  // TTS & Phase 3 Shadowing / Bilingual / Vocab highlight
  ttsPlaying: boolean;
  ttsScope: "word" | "article";
  ttsLooping: boolean;
  ttsEngine: "edge" | "gemini" | "openai" | "browser";
  activeTtsPid: string | null;
  activeTtsWordIndex: number;
  bilingualEnabled: boolean;
  vocabHighlightEnabled: boolean;
  blindListening: boolean;
  shadowingPauseSec: number;
  singleSentenceLoop: boolean;
  shadowingBarOpen: boolean;

  setActiveView: (view: AppView, vocabTab?: VocabTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  showToast: (msg: string) => void;
  loadBootstrapMeta: () => Promise<void>;
  refreshDueCount: () => Promise<void>;
  refreshSavedVocabMap: (force?: boolean) => Promise<void>;
  setGeminiPromptTemplate: (tpl: string) => void;
  setAppreciationLabels: (labels: AppreciationLabels | string) => void;

  loadBooks: () => Promise<void>;
  loadBookNotes: (bookId: string) => Promise<void>;
  setDataSourceMode: (mode: "chapter" | "full") => void;
  openBook: (bookId: string, jumpTarget?: PendingJumpTarget) => Promise<void>;
  requestJump: (target: PendingJumpTarget) => void;
  loadChapterPack: (
    bookId: string,
    chapterIndex: number,
    options?: { force?: boolean; isPrefetch?: boolean }
  ) => Promise<void>;
  prefetchAdjacentChapter: (bookId: string, currentChapter: number) => void;
  evictDistantChapters: (currentChapter: number) => void;
  flushOfflineQueue: () => Promise<void>;
  resolveOfflineConflict: (mutationId: string, choice: "mine" | "server") => Promise<void>;
  clearPendingJump: () => void;
  closeBook: () => void;
  updatePreferences: (patch: Partial<BookPreferences>) => Promise<void>;
  saveReadingProgress: (
    progress: Book["reading_progress"],
    targetBookId?: string,
    options?: { keepalive?: boolean }
  ) => Promise<void>;

  setUnsavedDraft: (annId: string, fieldPatch: AnnotationDraft | null) => void;
  clearUnsavedDraftFields: (annId: string, confirmed: AnnotationDraft) => void;
  setForcedHighlightIds: (ids: string[]) => void;

  setLeftDrawer: (open: boolean, tab?: LeftDrawerTab) => void;
  setRightDrawerOpen: (open: boolean) => void;
  setRightDrawerWidth: (width: number) => void;
  setTocItems: (items: TocItem[]) => void;
  setReaderLocation: (chapterIndex: number, chapterLabel: string, visiblePids: string[]) => void;

  setSelected: (target: SelectedTarget | null) => void;
  setQuickCardTarget: (target: QuickCardTarget | null) => void;
  setPendingSelection: (sel: PendingSelection | null) => void;
  setPendingLinkStart: (start: PendingLinkStart | null) => void;

  createAnnotation: (payload: Partial<Annotation>, openDetail?: boolean) => Promise<Annotation>;
  updateAnnotation: (
    annId: string,
    patch: Partial<Annotation> & { is_auto_enrichment?: boolean; merge_extra_data?: boolean; expected_updated_at?: string }
  ) => Promise<Annotation>;
  replaceAnnotationLocal: (ann: Annotation) => void;
  deleteAnnotation: (annId: string) => Promise<void>;
  cacheAnnotationCfis: (items: Array<{ id: string; cfi: string }>) => Promise<void>;

  createLink: (payload: Partial<LinkItem>) => Promise<LinkItem>;
  updateLink: (linkId: string, patch: Partial<LinkItem>) => Promise<void>;
  deleteLink: (linkId: string) => Promise<void>;
  cacheLinkCfis: (items: Array<{ id: string; from_cfi?: string; to_cfi?: string }>) => Promise<void>;

  upsertParagraphNote: (payload: {
    chapter_index: number;
    paragraph_id: string;
    summary_zh?: string;
    note?: string;
    tags?: string[];
  }) => Promise<ParagraphNote>;
  updateParagraphNote: (noteId: string, patch: Partial<Pick<ParagraphNote, "summary_zh" | "note" | "tags">>) => Promise<void>;
  deleteParagraphNote: (noteId: string) => Promise<void>;

  createBookNote: (payload: {
    scope: "chapter" | "book";
    chapter_index?: number | null;
    title: string;
    content: string;
    note_type: "summary" | "retelling" | "reflection";
  }) => Promise<BookNote>;
  updateBookNote: (noteId: string, patch: Partial<Pick<BookNote, "title" | "content" | "note_type" | "chapter_index">>) => Promise<void>;
  deleteBookNote: (noteId: string) => Promise<void>;

  toggleLegendVisibility: (categoryKey: string) => Promise<void>;
  setTtsState: (
    patch: Partial<
      Pick<
        ReaderState,
        | "ttsPlaying"
        | "ttsScope"
        | "ttsLooping"
        | "ttsEngine"
        | "activeTtsPid"
        | "activeTtsWordIndex"
        | "bilingualEnabled"
        | "vocabHighlightEnabled"
        | "blindListening"
        | "shadowingPauseSec"
        | "singleSentenceLoop"
        | "shadowingBarOpen"
      >
    >
  ) => void;
}

async function refreshQueueState(local = false) {
  const items = await listOfflineMutations();
  useReaderStore.setState((s) => ({
    pendingOfflineCount: items.length,
    queuedOfflineAnnIds: computeQueuedAnnIds(items),
    queuedProgressByBook: computeQueuedProgressByBook(items),
    syncStatus: s.offlineConflicts.length ? "conflict" : local ? "local" : items.length ? "pending" : "synced",
  }));
  return items;
}

// Call only inside runOrdered(item.id). A manual edit and a reconnect retry must
// send the same merged fields, using the version from before the first offline edit.
async function syncQueuedAnnotation(item: OfflineMutation, keepMine = false): Promise<Annotation> {
  const state = useReaderStore.getState();
  let updated: Annotation;
  try {
    updated = await api.patchAnnotation(item.targetId, {
      ...item.payload,
      merge_extra_data: true,
      ...(!keepMine && item.baseUpdatedAt ? { expected_updated_at: item.baseUpdatedAt } : {}),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.body?.server_annotation) {
      const serverAnnotation = err.body.server_annotation as Annotation;
      useReaderStore.setState((s) => ({
        offlineConflicts: [
          ...s.offlineConflicts.filter((c) => c.mutation.id !== item.id),
          { mutation: item, serverAnnotation },
        ],
        syncStatus: "conflict",
      }));
    }
    throw err;
  }
  await removeOfflineMutation(item);
  state.clearUnsavedDraftFields(item.targetId, flattenPatchToDraft(item.payload));
  state.replaceAnnotationLocal(updated);
  return updated;
}

export const useReaderStore = create<ReaderState>((set, get) => ({
  activeView: "library",
  vocabInitialTab: "vocab",
  commandPaletteOpen: false,
  dueReviewCount: 0,
  geminiPromptTemplate: DEFAULT_GEMINI_PROMPT_TEMPLATE,
  appreciationLabels: DEFAULT_APPRECIATION_LABELS,
  toastMessage: "",
  syncStatus: "synced",
  pendingOfflineCount: 0,
  queuedOfflineAnnIds: {},
  queuedProgressByBook: {},
  offlineConflicts: [],

  books: [],
  loadingBooks: false,
  activeBook: null,
  activeBookPackVersion: 1,
  activeBookFingerprint: "",
  activeChapterCount: 1,
  chapterAnnotationCounts: {},
  spineToChapter: {},
  chapterToSpine: {},
  dataSourceMode: getStoredDataSourceMode(),
  legendCategories: [],

  chapterCache: {},
  chapterLoadStatus: {},
  chapterErrors: {},
  annotations: [],
  links: [],
  entities: [],
  entitiesTotal: 0,
  paragraphNotes: [],
  bookNotes: [],
  wholeBookNotes: [],
  loadingBookId: null,
  pendingJump: null,

  readingMarks: [],
  savedVocabMap: {},
  masteredVocabSet: [],
  vocabHighlightsVersion: "",
  unsavedDrafts: {},
  forcedHighlightIds: [],

  leftDrawerOpen: false,
  leftDrawerTab: "toc",
  rightDrawerOpen: false,
  rightDrawerWidth: getStoredWidth(),
  tocItems: [],
  currentChapterIndex: 0,
  currentChapterLabel: "",
  visibleParagraphIds: [],

  theme: "warm-paper",
  mode: "immersive",
  previousModeBeforePlain: "immersive",
  density: "moderate",
  hideMastered: true,
  reduceRepeats: true,
  preferIdiom: true,
  preferNuance: true,
  keepPersonalMarks: true,
  showCrossBookVocabInLight: false,
  linkMode: "always-faint",
  wordSpeed: 0.9,
  articleSpeed: 1.0,
  fontSize: 18,
  flow: "paginated",

  selected: null,
  quickCardTarget: null,
  pendingSelection: null,
  pendingLinkStart: null,

  ttsPlaying: false,
  ttsScope: "article",
  ttsLooping: false,
  ttsEngine: "edge",
  activeTtsPid: null,
  activeTtsWordIndex: -1,
  bilingualEnabled: false,
  vocabHighlightEnabled: true,
  blindListening: false,
  shadowingPauseSec: 0,
  singleSentenceLoop: false,
  shadowingBarOpen: false,

  setActiveView(view, vocabTab) {
    set((s) => ({
      activeView: view,
      vocabInitialTab: vocabTab ?? s.vocabInitialTab,
    }));
  },

  setCommandPaletteOpen(open) {
    set({ commandPaletteOpen: open });
  },

  showToast(msg) {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = window.setTimeout(() => {
      set({ toastMessage: "" });
    }, 3000);
  },

  setGeminiPromptTemplate(tpl) {
    set({ geminiPromptTemplate: tpl || DEFAULT_GEMINI_PROMPT_TEMPLATE });
  },

  setAppreciationLabels(labels) {
    if (typeof labels === "string") {
      set({ appreciationLabels: parseAppreciationLabels(labels) });
    } else {
      set({ appreciationLabels: { ...DEFAULT_APPRECIATION_LABELS, ...labels } });
    }
  },

  async refreshDueCount() {
    try {
      const sum = await api.getSrsSummary();
      set({ dueReviewCount: sum.due_count });
    } catch {
      // ignore
    }
  },

  async refreshSavedVocabMap(force = false) {
    const bookId = get().activeBook?.id;
    if (!bookId) return;
    const seq = ++highlightRequestSeq;
    const session = bookSessionSeq;
    try {
      const res = await api.getVocabHighlights(bookId);
      if (seq !== highlightRequestSeq || session !== bookSessionSeq || get().activeBook?.id !== bookId) return;
      if (get().vocabHighlightsVersion === res.version) return;
      set({
        readingMarks: res.marks ?? [],
        savedVocabMap: res.terms,
        masteredVocabSet: res.mastered_terms,
        vocabHighlightsVersion: res.version,
      });
    } catch {
      if (force && seq === highlightRequestSeq && session === bookSessionSeq) {
        get().showToast("标记同步暂时不可用，联网后会重试");
      }
    }
  },

  async loadBootstrapMeta() {
    try {
      const queued = await listOfflineMutations();
      const queuedProgByBook = computeQueuedProgressByBook(queued);
      const queuedDrafts = computeQueuedDrafts(queued);
      if (queued.length > 0) {
        set((s) => {
          const mergedDrafts = mergeDraftMaps(queuedDrafts, s.unsavedDrafts);
          const nextCache: Record<number, ChapterPackCacheEntry> = {};
          for (const [k, entry] of Object.entries(s.chapterCache)) {
            nextCache[Number(k)] = {
              ...entry,
              annotations: applyDraftsToAnnotations(entry.annotations, mergedDrafts),
            };
          }
          return {
            pendingOfflineCount: queued.length,
            queuedOfflineAnnIds: computeQueuedAnnIds(queued),
            queuedProgressByBook: queuedProgByBook,
            syncStatus: s.offlineConflicts.length > 0 ? "conflict" : "pending",
            unsavedDrafts: mergedDrafts,
            chapterCache: nextCache,
            annotations: applyDraftsToAnnotations(s.annotations, mergedDrafts),
            books: s.books.map((b) => applyQueuedProgressToBook(b, queuedProgByBook[b.id])),
            activeBook: s.activeBook
              ? applyQueuedProgressToBook(s.activeBook, queuedProgByBook[s.activeBook.id])
              : s.activeBook,
          };
        });
      } else {
        set({
          pendingOfflineCount: 0,
          queuedOfflineAnnIds: {},
          queuedProgressByBook: {},
        });
      }

      const [settingsRes, srsRes] = await Promise.all([
        api.getSettings().catch(() => null),
        api.getSrsSummary().catch(() => null),
      ]);
      if (settingsRes) {
        const eng = settingsRes.tts_default_engine;
        set({
          geminiPromptTemplate: settingsRes.gemini_prompt_template || DEFAULT_GEMINI_PROMPT_TEMPLATE,
          appreciationLabels: parseAppreciationLabels(settingsRes.appreciation_labels),
          ...(eng === "edge" || eng === "gemini" || eng === "openai" || eng === "browser"
            ? { ttsEngine: eng }
            : {}),
        });
      }
      if (srsRes) {
        set({ dueReviewCount: srsRes.due_count });
      }
      if (queued.length > 0 && navigator.onLine) {
        void get().flushOfflineQueue();
      }
    } catch {
      // ignore
    }
  },

  async loadBooks() {
    set({ loadingBooks: true });
    try {
      const [books, queued] = await Promise.all([api.listBooks(), listOfflineMutations()]);
      const queuedProg = computeQueuedProgressByBook(queued);
      set((s) => ({
        queuedProgressByBook: queuedProg,
        books: books.map((b) => {
          const withQueued = applyQueuedProgressToBook(b, queuedProg[b.id]);
          if (pendingWrites.has(`progress:${b.id}`)) {
            const local = s.books.find((lb) => lb.id === b.id);
            if (local?.reading_progress && Object.keys(local.reading_progress).length > 0) {
              return { ...withQueued, reading_progress: { ...local.reading_progress } };
            }
          }
          return withQueued;
        }),
        loadingBooks: false,
      }));
    } catch {
      set({ loadingBooks: false });
    }
  },

  setDataSourceMode(mode) {
    try {
      localStorage.setItem("ear.dataSourceMode", mode);
    } catch {
      // ignore
    }
    set({ dataSourceMode: mode });
  },

  requestJump(target) {
    set({
      pendingJump: target,
      ...(target.annotationId
        ? {
            forcedHighlightIds: [target.annotationId],
            selected: { kind: "annotation" as const, id: target.annotationId },
            rightDrawerOpen: true,
          }
        : {}),
    });
  },

  async loadBookNotes(bookId) {
    try {
      const notes = await api.listBookNotes(bookId);
      set((s) => {
        if (s.activeBook && s.activeBook.id !== bookId) return s;
        const flat = flattenChapterCache(s.chapterCache);
        const bookScoped = notes.filter((n) => n.scope === "book");
        return {
          wholeBookNotes: bookScoped,
          bookNotes: mergeBookNotesList(notes, flat.bookNotes),
        };
      });
    } catch {
      // ignore offline failure
    }
  },

  async openBook(bookId, jumpTarget) {
    // Cancel any previous in-flight chapter requests
    for (const entry of inFlightChapters.values()) {
      entry.controller.abort();
    }
    inFlightChapters.clear();

    const mySession = ++bookSessionSeq;
    const rawShelfBook = get().books.find((b) => b.id === bookId) || null;
    const shelfBook = rawShelfBook
      ? applyQueuedProgressToBook(rawShelfBook, get().queuedProgressByBook[bookId])
      : null;
    const initPrefs = shelfBook?.preferences;
    const initMode: ReadingMode = initPrefs?.mode || (shelfBook?.generation_mode === "novel" ? "immersive" : "intensive");

    if (initPrefs?.theme) {
      document.documentElement.setAttribute("data-theme", initPrefs.theme);
    }

    // Determine initial chapter right away so chapter pack loads IN PARALLEL with EPUB + meta
    const targetChapter =
      jumpTarget?.chapterIndex ??
      (jumpTarget?.cfi ? undefined : shelfBook?.reading_progress?.chapter_index ?? 0);

    // Immediately show reader stage & let FoliateReader start fetching EPUB without waiting for full study-pack
    set({
      loadingBookId: shelfBook ? null : bookId,
      activeBook: shelfBook,
      activeBookPackVersion: shelfBook?.pack_version ?? 1,
      activeBookFingerprint: shelfBook?.content_fingerprint ?? "",
      activeChapterCount: 1,
      chapterAnnotationCounts: {},
      spineToChapter: {},
      chapterToSpine: {},
      legendCategories: [],
      chapterCache: {},
      chapterLoadStatus: {},
      chapterErrors: {},
      annotations: [],
      readingMarks: [],
      savedVocabMap: {},
      masteredVocabSet: [],
      vocabHighlightsVersion: "",
      links: [],
      entities: [],
      entitiesTotal: 0,
      paragraphNotes: [],
      bookNotes: [],
      wholeBookNotes: [],
      forcedHighlightIds: jumpTarget?.annotationId ? [jumpTarget.annotationId] : [],
      selected: jumpTarget?.annotationId ? { kind: "annotation", id: jumpTarget.annotationId } : null,
      quickCardTarget: null,
      pendingSelection: null,
      pendingLinkStart: null,
      pendingJump: jumpTarget || null,
      activeView: "reader",
      leftDrawerOpen: false,
      rightDrawerOpen: Boolean(jumpTarget?.annotationId) || (initMode === "intensive" && isDesktopViewport()),
      theme: initPrefs?.theme || "warm-paper",
      mode: initMode,
      previousModeBeforePlain: initMode === "plain" ? "immersive" : initMode,
      density: initPrefs?.density || "moderate",
      hideMastered: initPrefs?.hideMastered ?? true,
      reduceRepeats: initPrefs?.reduceRepeats ?? true,
      preferIdiom: initPrefs?.preferIdiom ?? true,
      preferNuance: initPrefs?.preferNuance ?? true,
      keepPersonalMarks: initPrefs?.keepPersonalMarks ?? true,
      showCrossBookVocabInLight: initPrefs?.showCrossBookVocabInLight ?? false,
      bilingualEnabled: initPrefs?.bilingualEnabled ?? false,
      vocabHighlightEnabled: initPrefs?.vocabHighlightEnabled ?? true,
      linkMode: initPrefs?.linkMode || "always-faint",
      wordSpeed: initPrefs?.wordSpeed ?? 0.9,
      articleSpeed: initPrefs?.articleSpeed ?? 1.0,
      fontSize: initPrefs?.fontSize ?? 18,
      flow: initPrefs?.flow || "paginated",
      currentChapterIndex: targetChapter ?? 0,
    });

    // Optional fallback: full study-pack datasource
    if (get().dataSourceMode === "full") {
      try {
        const queued = await listOfflineMutations();
        if (mySession !== bookSessionSeq) return;
        const queuedProgMap = computeQueuedProgressByBook(queued);
        const queuedDrafts = computeQueuedDrafts(queued);
        const queuedProg = queuedProgMap[bookId];
        set((s) => ({
          pendingOfflineCount: queued.length,
          queuedOfflineAnnIds: computeQueuedAnnIds(queued),
          queuedProgressByBook: queuedProgMap,
          unsavedDrafts: mergeDraftMaps(queuedDrafts, s.unsavedDrafts),
          syncStatus:
            s.offlineConflicts.length > 0
              ? "conflict"
              : queued.length > 0
              ? "pending"
              : s.syncStatus,
        }));
        const pack = await api.getStudyPack(bookId);
        if (mySession !== bookSessionSeq) return;
        const prefs = pack.book.preferences;
        const mode: ReadingMode = prefs.mode || (pack.book.generation_mode === "novel" ? "immersive" : "intensive");
        document.documentElement.setAttribute("data-theme", prefs.theme || "warm-paper");
        const maxCh = pack.annotations.reduce((m, a) => Math.max(m, a.chapter_index + 1), 1);
        set((s) => {
          const effectiveProg = queuedProg ?? s.queuedProgressByBook[bookId];
          const mergedBook = applyQueuedProgressToBook(pack.book, effectiveProg);
          const mergedAnns = applyDraftsToAnnotations(pack.annotations, s.unsavedDrafts);
          return {
            activeBook: mergedBook,
            books: s.books.map((b) => (b.id === mergedBook.id ? mergedBook : b)),
            activeBookPackVersion: pack.book.pack_version ?? 1,
            activeBookFingerprint: pack.book.content_fingerprint,
            activeChapterCount: maxCh,
            legendCategories: pack.legend_categories,
            annotations: mergedAnns,
            links: pack.links,
            entities: pack.entities,
            entitiesTotal: pack.entities.length,
            paragraphNotes: pack.paragraph_notes || [],
            bookNotes: pack.book_notes || [],
            wholeBookNotes: (pack.book_notes || []).filter((n) => n.scope === "book"),
            loadingBookId: null,
            rightDrawerOpen: Boolean(s.selected) || (mode === "intensive" && isDesktopViewport()),
            theme: prefs.theme || "warm-paper",
            mode,
            previousModeBeforePlain: mode === "plain" ? s.previousModeBeforePlain : mode,
            density: prefs.density || "moderate",
            hideMastered: prefs.hideMastered ?? true,
            reduceRepeats: prefs.reduceRepeats ?? true,
            preferIdiom: prefs.preferIdiom ?? true,
            preferNuance: prefs.preferNuance ?? true,
            keepPersonalMarks: prefs.keepPersonalMarks ?? true,
            showCrossBookVocabInLight: prefs.showCrossBookVocabInLight ?? false,
            bilingualEnabled: prefs.bilingualEnabled ?? false,
            vocabHighlightEnabled: prefs.vocabHighlightEnabled ?? true,
            linkMode: prefs.linkMode || "always-faint",
            wordSpeed: prefs.wordSpeed ?? 0.9,
            articleSpeed: prefs.articleSpeed ?? 1.0,
            fontSize: prefs.fontSize ?? 18,
            flow: prefs.flow || "paginated",
          };
        });
      } catch {
        if (mySession !== bookSessionSeq) return;
        set({ loadingBookId: null });
      }
      void get().refreshSavedVocabMap();
      return;
    }

    // Wait for any in-flight progress save for this book before fetching meta
    const pendingSave = pendingWrites.get(`progress:${bookId}`);
    if (pendingSave) {
      await pendingSave.catch(() => undefined);
      if (mySession !== bookSessionSeq) return;
    }

    const queued = await listOfflineMutations();
    if (mySession !== bookSessionSeq) return;
    const queuedProgMap = computeQueuedProgressByBook(queued);
    const queuedDrafts = computeQueuedDrafts(queued);
    const queuedProg = queuedProgMap[bookId];
    set((s) => ({
      pendingOfflineCount: queued.length,
      queuedOfflineAnnIds: computeQueuedAnnIds(queued),
      queuedProgressByBook: queuedProgMap,
      unsavedDrafts: mergeDraftMaps(queuedDrafts, s.unsavedDrafts),
      syncStatus:
        s.offlineConflicts.length > 0
          ? "conflict"
          : queued.length > 0
          ? "pending"
          : s.syncStatus,
      activeBook: s.activeBook
        ? applyQueuedProgressToBook(s.activeBook, queuedProg)
        : s.activeBook,
      books: s.books.map((b) =>
        b.id === bookId ? applyQueuedProgressToBook(b, queuedProg) : b
      ),
    }));

    let effectiveTargetChapter = targetChapter;
    if (!jumpTarget && queuedProg?.chapter_index !== undefined) {
      const qCh = Number(queuedProg.chapter_index);
      if (Number.isFinite(qCh) && qCh >= 0 && qCh !== targetChapter) {
        effectiveTargetChapter = qCh;
        set({ currentChapterIndex: qCh });
      }
    }

    // Fire metadata + target chapter in parallel
    const metaPromise = api.getReaderMeta(bookId);
    const chPromise =
      effectiveTargetChapter !== undefined
        ? get().loadChapterPack(bookId, effectiveTargetChapter)
        : Promise.resolve();

    try {
      const meta = await metaPromise;
      if (mySession !== bookSessionSeq) return;
      const prefs = meta.book.preferences;
      const mode: ReadingMode = prefs.mode || (meta.book.generation_mode === "novel" ? "immersive" : "intensive");
      document.documentElement.setAttribute("data-theme", prefs.theme || "warm-paper");
      set((s) => {
        const effectiveProg = queuedProg ?? s.queuedProgressByBook[bookId];
        const mergedBook = applyQueuedProgressToBook(meta.book, effectiveProg);
        return {
          activeBook: mergedBook,
          books: s.books.map((b) => (b.id === mergedBook.id ? mergedBook : b)),
          activeBookPackVersion: meta.pack_version,
          activeBookFingerprint: meta.content_fingerprint,
          activeChapterCount: meta.chapter_count,
          chapterAnnotationCounts: meta.chapter_annotation_counts,
          spineToChapter: meta.spine_to_chapter || {},
          chapterToSpine: meta.chapter_to_spine || {},
          legendCategories: meta.legend_categories,
          entitiesTotal: meta.entities_count,
          loadingBookId: null,
          rightDrawerOpen: Boolean(s.selected) || (mode === "intensive" && isDesktopViewport()),
          theme: prefs.theme || "warm-paper",
          mode,
          previousModeBeforePlain: mode === "plain" ? s.previousModeBeforePlain : mode,
          density: prefs.density || "moderate",
          hideMastered: prefs.hideMastered ?? true,
          reduceRepeats: prefs.reduceRepeats ?? true,
          preferIdiom: prefs.preferIdiom ?? true,
          preferNuance: prefs.preferNuance ?? true,
          keepPersonalMarks: prefs.keepPersonalMarks ?? true,
          showCrossBookVocabInLight: prefs.showCrossBookVocabInLight ?? false,
          bilingualEnabled: prefs.bilingualEnabled ?? false,
          vocabHighlightEnabled: prefs.vocabHighlightEnabled ?? true,
          linkMode: prefs.linkMode || "always-faint",
          wordSpeed: prefs.wordSpeed ?? 0.9,
          articleSpeed: prefs.articleSpeed ?? 1.0,
          fontSize: prefs.fontSize ?? 18,
          flow: prefs.flow || "paginated",
        };
      });
    } catch {
      if (mySession !== bookSessionSeq) return;
      // Fallback: keep reader usable if offline with cached EPUB or legacy server
      set({ loadingBookId: null });
    }

    await chPromise;
    if (mySession !== bookSessionSeq) return;
    void get().refreshSavedVocabMap();
    if (effectiveTargetChapter !== undefined) {
      get().prefetchAdjacentChapter(bookId, effectiveTargetChapter);
    }
  },

  async loadChapterPack(bookId, chapterIndex, options) {
    if (chapterIndex < 0) return;
    const st = get();
    if (st.dataSourceMode === "full") return;
    if (st.activeBook && st.activeBook.id !== bookId) return;

    const mySession = bookSessionSeq;
    const existing = st.chapterCache[chapterIndex];
    if (
      !options?.force &&
      existing &&
      existing.packVersion === st.activeBookPackVersion &&
      (!st.activeBookFingerprint || existing.contentFingerprint === st.activeBookFingerprint)
    ) {
      return;
    }

    const reqKey = `${bookId}:${chapterIndex}`;
    const inflight = inFlightChapters.get(reqKey);
    if (inflight && !options?.force) {
      return inflight.promise;
    }
    if (inflight && options?.force) {
      inflight.controller.abort();
      inFlightChapters.delete(reqKey);
    }

    const controller = new AbortController();
    if (!options?.isPrefetch) {
      set((s) => ({
        chapterLoadStatus: { ...s.chapterLoadStatus, [chapterIndex]: "loading" },
        chapterErrors: { ...s.chapterErrors, [chapterIndex]: "" },
      }));
    }

    const promise = api
      .getChapterStudyPack(bookId, chapterIndex, controller.signal)
      .then((pack) => {
        if (mySession !== bookSessionSeq) return;
        const latest = get();
        if (latest.activeBook && latest.activeBook.id !== bookId) return;
        const mergedPackAnns = applyDraftsToAnnotations(pack.annotations, latest.unsavedDrafts);
        const nextCache: Record<number, ChapterPackCacheEntry> = {
          ...latest.chapterCache,
          [chapterIndex]: {
            chapterIndex,
            packVersion: pack.pack_version,
            contentFingerprint: pack.content_fingerprint,
            annotations: mergedPackAnns,
            links: pack.links,
            paragraphNotes: pack.paragraph_notes || [],
            bookNotes: pack.book_notes || [],
            fetchedAt: Date.now(),
          },
        };
        const flat = flattenChapterCache(nextCache);
        set({
          chapterCache: nextCache,
          chapterLoadStatus: { ...latest.chapterLoadStatus, [chapterIndex]: "ready" },
          chapterErrors: { ...latest.chapterErrors, [chapterIndex]: "" },
          activeBookPackVersion: pack.pack_version,
          activeBookFingerprint: pack.content_fingerprint || latest.activeBookFingerprint,
          annotations: flat.annotations,
          links: flat.links,
          paragraphNotes: flat.paragraphNotes,
          bookNotes: mergeBookNotesList(latest.wholeBookNotes, flat.bookNotes),
        });
      })
      .catch((err) => {
        if (controller.signal.aborted || mySession !== bookSessionSeq) return;
        if (options?.isPrefetch) return;
        const msg = err instanceof Error ? err.message : "本章批注加载失败";
        set((s) => ({
          chapterLoadStatus: { ...s.chapterLoadStatus, [chapterIndex]: "error" },
          chapterErrors: { ...s.chapterErrors, [chapterIndex]: msg },
        }));
      })
      .finally(() => {
        if (inFlightChapters.get(reqKey)?.controller === controller) {
          inFlightChapters.delete(reqKey);
        }
      });

    inFlightChapters.set(reqKey, { controller, promise });
    return promise;
  },

  prefetchAdjacentChapter(bookId, currentChapter) {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData || !navigator.onLine) return;
    const total = get().activeChapterCount;
    const nextIdx = currentChapter + 1;
    if (nextIdx >= total) return;
    const schedule = (fn: () => void) => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
      if (typeof w.requestIdleCallback === "function") {
        w.requestIdleCallback(fn, { timeout: 1500 });
      } else {
        window.setTimeout(fn, 250);
      }
    };
    schedule(() => {
      if (get().activeBook?.id === bookId) {
        void get().loadChapterPack(bookId, nextIdx, { isPrefetch: true });
      }
    });
  },

  evictDistantChapters(currentChapter) {
    const st = get();
    const keep = new Set([currentChapter - 1, currentChapter, currentChapter + 1]);
    // Never evict a chapter containing an annotation with an unsaved draft or active selection
    const dirtyAnnIds = new Set(Object.keys(st.unsavedDrafts));
    const selId = st.selected?.kind === "annotation" ? st.selected.id : null;
    if (selId) dirtyAnnIds.add(selId);

    let changed = false;
    const nextCache: Record<number, ChapterPackCacheEntry> = {};
    for (const [k, entry] of Object.entries(st.chapterCache)) {
      const idx = Number(k);
      const hasDirty = entry.annotations.some((a) => dirtyAnnIds.has(a.id));
      if (keep.has(idx) || hasDirty) {
        nextCache[idx] = entry;
      } else {
        changed = true;
      }
    }
    if (!changed) return;
    const flat = flattenChapterCache(nextCache);
    set({
      chapterCache: nextCache,
      annotations: flat.annotations,
      links: flat.links,
      paragraphNotes: flat.paragraphNotes,
      bookNotes: mergeBookNotesList(st.wholeBookNotes, flat.bookNotes),
    });
  },

  async flushOfflineQueue() {
    if (!navigator.onLine) return;
    if (flushInFlight) {
      flushPendingRerun = true;
      return flushInFlight;
    }
    const run = (async () => {
      const items = await listOfflineMutations();
      if (items.length === 0) {
        set((s) => ({
          pendingOfflineCount: 0,
          queuedOfflineAnnIds: {},
          queuedProgressByBook: {},
          syncStatus: s.offlineConflicts.length > 0 ? "conflict" : "synced",
        }));
        return;
      }
      for (const { id } of items) {
        try {
          await runOrdered(id, async () => {
            // The previous writer may already have acknowledged or replaced this item.
            const item = await getOfflineMutation(id);
            if (!item || get().offlineConflicts.some((c) => c.mutation.id === id)) return;
            if (item.kind === "progress") {
              await api.patchBook(item.targetId, { reading_progress: item.payload });
              await removeOfflineMutation(item);
            } else {
              await syncQueuedAnnotation(item);
            }
          });
        } catch {
          // Failed writes stay in IndexedDB. Other records can still be synchronized.
        }
      }
      const remaining = await refreshQueueState();
      const conflicts = get().offlineConflicts.length;
      if (conflicts) {
        get().showToast(`检测到 ${conflicts} 条离线冲突，请在顶部选择保留版本`);
      } else if (!remaining.length) {
        get().showToast("离线修改已同步至服务端");
      }
    })().finally(() => {
      flushInFlight = null;
      if (flushPendingRerun) {
        flushPendingRerun = false;
        if (navigator.onLine) void get().flushOfflineQueue();
      }
    });
    flushInFlight = run;
    return run;
  },

  async resolveOfflineConflict(mutationId, choice) {
    await runOrdered(mutationId, async () => {
      const conflict = get().offlineConflicts.find((c) => c.mutation.id === mutationId);
      if (!conflict) return;
      const item = conflict.mutation;
      if (choice === "server") {
        if (!(await removeOfflineMutation(item))) return;
        get().clearUnsavedDraftFields(item.targetId, flattenPatchToDraft(item.payload));
        get().replaceAnnotationLocal(conflict.serverAnnotation);
      } else {
        await syncQueuedAnnotation(item, true);
      }
      set((s) => ({ offlineConflicts: s.offlineConflicts.filter((c) => c.mutation.id !== mutationId) }));
      await refreshQueueState();
      get().showToast(choice === "server" ? "已采用服务端版本" : "已保留本机版本并同步");
    });
  },

  clearPendingJump() {
    set({ pendingJump: null });
  },

  closeBook() {
    bookSessionSeq += 1;
    for (const entry of inFlightChapters.values()) {
      entry.controller.abort();
    }
    inFlightChapters.clear();
    set({
      activeView: "library",
      activeBook: null,
      spineToChapter: {},
      chapterToSpine: {},
      legendCategories: [],
      chapterCache: {},
      chapterLoadStatus: {},
      chapterErrors: {},
      annotations: [],
      readingMarks: [],
      savedVocabMap: {},
      masteredVocabSet: [],
      vocabHighlightsVersion: "",
      links: [],
      entities: [],
      entitiesTotal: 0,
      paragraphNotes: [],
      bookNotes: [],
      wholeBookNotes: [],
      forcedHighlightIds: [],
      tocItems: [],
      visibleParagraphIds: [],
      selected: null,
      quickCardTarget: null,
      pendingSelection: null,
      pendingLinkStart: null,
      pendingJump: null,
      ttsPlaying: false,
      ttsLooping: false,
      activeTtsPid: null,
      activeTtsWordIndex: -1,
      blindListening: false,
    });
    void get().refreshDueCount();
  },

  async updatePreferences(patch) {
    const state = get();
    const nextTheme = patch.theme ?? state.theme;
    const nextMode = patch.mode ?? state.mode;
    const nextPrevNonPlain =
      patch.mode && patch.mode !== "plain"
        ? patch.mode
        : state.mode !== "plain"
        ? state.mode
        : state.previousModeBeforePlain;

    const merged: BookPreferences = {
      theme: nextTheme,
      mode: nextMode,
      density: patch.density ?? state.density,
      hideMastered: patch.hideMastered ?? state.hideMastered,
      reduceRepeats: patch.reduceRepeats ?? state.reduceRepeats,
      preferIdiom: patch.preferIdiom ?? state.preferIdiom,
      preferNuance: patch.preferNuance ?? state.preferNuance,
      keepPersonalMarks: patch.keepPersonalMarks ?? state.keepPersonalMarks,
      showCrossBookVocabInLight:
        patch.showCrossBookVocabInLight ?? state.showCrossBookVocabInLight,
      bilingualEnabled: patch.bilingualEnabled ?? state.bilingualEnabled,
      vocabHighlightEnabled: patch.vocabHighlightEnabled ?? state.vocabHighlightEnabled,
      linkMode: patch.linkMode ?? state.linkMode,
      wordSpeed: patch.wordSpeed ?? state.wordSpeed,
      articleSpeed: patch.articleSpeed ?? state.articleSpeed,
      fontSize: patch.fontSize ?? state.fontSize,
      flow: patch.flow ?? state.flow,
    };

    if (patch.theme) {
      document.documentElement.setAttribute("data-theme", nextTheme);
    }

    set({
      ...merged,
      previousModeBeforePlain: nextPrevNonPlain,
      ...(patch.mode
        ? {
            quickCardTarget: null,
            leftDrawerOpen: patch.mode === "intensive" ? state.leftDrawerOpen : false,
            rightDrawerOpen: patch.mode === "intensive" && isDesktopViewport(),
          }
        : {}),
    });

    if (patch.showCrossBookVocabInLight || patch.vocabHighlightEnabled) {
      void get().refreshSavedVocabMap();
    }

    if (state.activeBook) {
      try {
        const updated = await api.patchBook(state.activeBook.id, { preferences: merged });
        set((s) => ({
          activeBook: s.activeBook?.id === updated.id ? updated : s.activeBook,
          books: s.books.map((b) => (b.id === updated.id ? updated : b)),
        }));
      } catch {
        // Keep local preference update active even when offline
      }
    }
  },

  async saveReadingProgress(progress, targetBookId, options) {
    const bookId = targetBookId || get().activeBook?.id;
    if (!bookId) return;
    // Optimistically update local books/activeBook right away so reopening sees latest CFI
    set((s) => ({
      activeBook:
        s.activeBook?.id === bookId
          ? { ...s.activeBook, reading_progress: { ...s.activeBook.reading_progress, ...progress } }
          : s.activeBook,
      books: s.books.map((b) =>
        b.id === bookId ? { ...b, reading_progress: { ...b.reading_progress, ...progress } } : b
      ),
    }));
    const id = `progress:${bookId}`;
    await runOrdered(id, async () => {
      // Start keepalive requests immediately, without waiting for IndexedDB on pagehide.
      const queued = getOfflineMutation(id);
      try {
        await api.patchBook(bookId, { reading_progress: progress }, { keepalive: options?.keepalive });
      } catch {
        await enqueueOfflineMutation({
          id,
          kind: "progress",
          targetId: bookId,
          payload: progress as Record<string, unknown>,
          createdAt: Date.now(),
        });
        await refreshQueueState(true);
        return;
      }
      const previous = await queued;
      if (previous) await removeOfflineMutation(previous);
      await refreshQueueState();
    });
  },

  setUnsavedDraft(annId, fieldPatch) {
    set((s) => {
      const next = { ...s.unsavedDrafts };
      if (!fieldPatch || Object.keys(fieldPatch).length === 0) {
        delete next[annId];
      } else {
        next[annId] = { ...(next[annId] || {}), ...fieldPatch };
      }
      return { unsavedDrafts: next };
    });
  },

  clearUnsavedDraftFields(annId, confirmed) {
    set((s) => {
      const cur = s.unsavedDrafts[annId];
      if (!cur) return s;
      const remaining: AnnotationDraft = { ...cur };
      for (const [k, v] of Object.entries(confirmed) as Array<[keyof AnnotationDraft, unknown]>) {
        if (JSON.stringify(remaining[k]) === JSON.stringify(v)) {
          delete remaining[k];
        }
      }
      const next = { ...s.unsavedDrafts };
      if (Object.keys(remaining).length === 0) delete next[annId];
      else next[annId] = remaining;
      return { unsavedDrafts: next };
    });
  },

  setForcedHighlightIds(ids) {
    set({ forcedHighlightIds: ids });
  },

  setLeftDrawer(open, tab) {
    set((s) => ({
      leftDrawerOpen: open,
      leftDrawerTab: tab ?? s.leftDrawerTab,
    }));
  },

  setRightDrawerOpen(open) {
    set({ rightDrawerOpen: open });
  },

  setRightDrawerWidth(width) {
    const clamped = Math.max(300, Math.min(560, Math.round(width)));
    try {
      localStorage.setItem("ear.rightDrawerWidth", String(clamped));
    } catch {
      // ignore
    }
    set({ rightDrawerWidth: clamped });
  },

  setTocItems(items) {
    set({ tocItems: items });
  },

  setReaderLocation(chapterIndex, chapterLabel, visiblePids) {
    set({
      currentChapterIndex: chapterIndex,
      currentChapterLabel: chapterLabel,
      visibleParagraphIds: visiblePids,
    });
  },

  setSelected(target) {
    set((s) => ({
      selected: target,
      quickCardTarget: target ? null : s.quickCardTarget,
      rightDrawerOpen: target ? true : s.rightDrawerOpen,
    }));
  },

  setQuickCardTarget(target) {
    set({ quickCardTarget: target });
  },

  setPendingSelection(sel) {
    set({ pendingSelection: sel });
  },

  setPendingLinkStart(start) {
    set({ pendingLinkStart: start });
  },

  async createAnnotation(payload, openDetail = true) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const session = bookSessionSeq;
    const created = await api.createAnnotation(book.id, payload);
    if (session !== bookSessionSeq) return created;
    set((s) => {
      const ch = created.chapter_index;
      const entry = s.chapterCache[ch];
      const nextCache = entry
        ? {
            ...s.chapterCache,
            [ch]: { ...entry, annotations: [...entry.annotations, created] },
          }
        : s.chapterCache;
      return {
        chapterCache: nextCache,
        annotations: [...s.annotations, created],
        pendingSelection: null,
        ...(openDetail ? {
          selected: { kind: "annotation" as const, id: created.id },
          quickCardTarget: null,
          rightDrawerOpen: true,
        } : {}),
      };
    });
    void get().refreshDueCount();
    await get().refreshSavedVocabMap(true);
    return created;
  },

  async updateAnnotation(annId, patch) {
    const id = `ann:${annId}`;
    return runOrdered(id, async () => {
      const existing = get().annotations.find((a) => a.id === annId);
      const pending = await getOfflineMutation(id);
      // Enrichment changes updated_at and would manufacture an offline conflict.
      if (pending && patch.is_auto_enrichment && existing) return existing;

      const queueEdit = async () => {
        const { expected_updated_at, ...fields } = patch;
        const item = await enqueueOfflineMutation({
          id,
          kind: "annotation_patch",
          targetId: annId,
          payload: fields,
          createdAt: Date.now(),
          baseUpdatedAt: expected_updated_at ?? existing?.updated_at,
        });
        if (!item) throw new Error("无法写入离线队列");
        if (existing) {
          get().replaceAnnotationLocal(applyDraftToAnnotation(existing, flattenPatchToDraft(item.payload)));
        }
        return item;
      };

      let updated: Annotation;
      if (pending && !patch.is_auto_enrichment) {
        const item = await queueEdit();
        const conflicted = get().offlineConflicts.some((c) => c.mutation.id === id);
        if (conflicted) {
          set((s) => ({
            offlineConflicts: s.offlineConflicts.map((c) => c.mutation.id === id ? { ...c, mutation: item } : c),
          }));
          throw new Error("请先解决离线冲突");
        }
        try {
          updated = await syncQueuedAnnotation(item);
        } finally {
          await refreshQueueState();
        }
      } else {
        try {
          updated = await api.patchAnnotation(annId, patch);
        } catch (err) {
          if (!patch.is_auto_enrichment && !navigator.onLine) {
            await queueEdit();
            await refreshQueueState();
          }
          throw err;
        }
        get().replaceAnnotationLocal(updated);
      }
      if (updated.mastery_level >= 3) {
        set((s) => ({ forcedHighlightIds: s.forcedHighlightIds.filter((id) => id !== annId) }));
      }
      if (patch.in_personal_review !== undefined || patch.mastery_level !== undefined || patch.starred !== undefined) {
        void get().refreshDueCount();
      }
      if (["in_personal_review", "mastery_level", "starred", "sync_scope", "category_key", "style"].some((key) => key in patch)) {
        await get().refreshSavedVocabMap(true);
      }
      return updated;
    });
  },

  replaceAnnotationLocal(updated) {
    set((s) => {
      const ch = updated.chapter_index;
      const entry = s.chapterCache[ch];
      const nextCache = entry
        ? {
            ...s.chapterCache,
            [ch]: {
              ...entry,
              annotations: entry.annotations.map((a) => (a.id === updated.id ? updated : a)),
            },
          }
        : s.chapterCache;
      return {
        chapterCache: nextCache,
        annotations: s.annotations.map((a) => (a.id === updated.id ? updated : a)),
      };
    });
  },

  async deleteAnnotation(annId) {
    await api.deleteAnnotation(annId);
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          annotations: entry.annotations.filter((a) => a.id !== annId),
        };
      }
      return {
        chapterCache: nextCache,
        annotations: s.annotations.filter((a) => a.id !== annId),
        selected: s.selected?.kind === "annotation" && s.selected.id === annId ? null : s.selected,
        quickCardTarget: s.quickCardTarget?.annotationId === annId ? null : s.quickCardTarget,
      };
    });
    void get().refreshDueCount();
    await get().refreshSavedVocabMap(true);
  },

  async cacheAnnotationCfis(items) {
    const book = get().activeBook;
    if (!book || items.length === 0) return;
    const map = new Map(items.map((i) => [i.id, i.cfi]));
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          annotations: entry.annotations.map((a) => (map.has(a.id) ? { ...a, cfi: map.get(a.id) || a.cfi } : a)),
        };
      }
      return {
        chapterCache: nextCache,
        annotations: s.annotations.map((a) => (map.has(a.id) ? { ...a, cfi: map.get(a.id) || a.cfi } : a)),
      };
    });
    await api.batchUpdateAnnotationCfi(book.id, items).catch(() => undefined);
  },

  async createLink(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const created = await api.createLink(book.id, payload);
    set((s) => {
      const nextCache = { ...s.chapterCache };
      for (const chIdx of [created.from_chapter, created.to_chapter]) {
        const entry = nextCache[chIdx];
        if (entry && !entry.links.some((l) => l.id === created.id)) {
          nextCache[chIdx] = { ...entry, links: [...entry.links, created] };
        }
      }
      return {
        chapterCache: nextCache,
        links: [...s.links, created],
        selected: { kind: "link", id: created.id },
        pendingLinkStart: null,
        pendingSelection: null,
        rightDrawerOpen: true,
      };
    });
    return created;
  },

  async updateLink(linkId, patch) {
    const updated = await api.patchLink(linkId, patch);
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          links: entry.links.map((l) => (l.id === linkId ? updated : l)),
        };
      }
      return {
        chapterCache: nextCache,
        links: s.links.map((l) => (l.id === linkId ? updated : l)),
      };
    });
  },

  async deleteLink(linkId) {
    await api.deleteLink(linkId);
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          links: entry.links.filter((l) => l.id !== linkId),
        };
      }
      return {
        chapterCache: nextCache,
        links: s.links.filter((l) => l.id !== linkId),
        selected: s.selected?.kind === "link" && s.selected.id === linkId ? null : s.selected,
      };
    });
  },

  async cacheLinkCfis(items) {
    const book = get().activeBook;
    if (!book || items.length === 0) return;
    const map = new Map(items.map((i) => [i.id, i]));
    set((s) => ({
      links: s.links.map((l) => {
        const upd = map.get(l.id);
        if (!upd) return l;
        return { ...l, from_cfi: upd.from_cfi ?? l.from_cfi, to_cfi: upd.to_cfi ?? l.to_cfi };
      }),
    }));
    await api.batchUpdateLinkCfi(book.id, items).catch(() => undefined);
  },

  async upsertParagraphNote(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const saved = await api.upsertParagraphNote(book.id, payload);
    set((s) => {
      const exists = s.paragraphNotes.some((p) => p.id === saved.id);
      const entry = s.chapterCache[saved.chapter_index];
      const nextCache = entry
        ? {
            ...s.chapterCache,
            [saved.chapter_index]: {
              ...entry,
              paragraphNotes: entry.paragraphNotes.some((p) => p.id === saved.id)
                ? entry.paragraphNotes.map((p) => (p.id === saved.id ? saved : p))
                : [...entry.paragraphNotes, saved],
            },
          }
        : s.chapterCache;
      return {
        chapterCache: nextCache,
        paragraphNotes: exists
          ? s.paragraphNotes.map((p) => (p.id === saved.id ? saved : p))
          : [...s.paragraphNotes, saved],
      };
    });
    return saved;
  },

  async updateParagraphNote(noteId, patch) {
    const saved = await api.patchParagraphNote(noteId, patch);
    set((s) => ({
      paragraphNotes: s.paragraphNotes.map((p) => (p.id === noteId ? saved : p)),
    }));
  },

  async deleteParagraphNote(noteId) {
    await api.deleteParagraphNote(noteId);
    set((s) => ({
      paragraphNotes: s.paragraphNotes.filter((p) => p.id !== noteId),
      selected: s.selected?.kind === "paragraph_note" && s.selected.id === noteId ? null : s.selected,
    }));
  },

  async createBookNote(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const created = await api.createBookNote(book.id, payload);
    set((s) => ({
      bookNotes: [created, ...s.bookNotes.filter((b) => b.id !== created.id)],
      wholeBookNotes:
        created.scope === "book"
          ? [created, ...s.wholeBookNotes.filter((b) => b.id !== created.id)]
          : s.wholeBookNotes,
      chapterCache:
        created.scope === "chapter" && created.chapter_index !== null && s.chapterCache[created.chapter_index]
          ? {
              ...s.chapterCache,
              [created.chapter_index]: {
                ...s.chapterCache[created.chapter_index],
                bookNotes: [
                  created,
                  ...s.chapterCache[created.chapter_index].bookNotes.filter((b) => b.id !== created.id),
                ],
              },
            }
          : s.chapterCache,
    }));
    return created;
  },

  async updateBookNote(noteId, patch) {
    const saved = await api.patchBookNote(noteId, patch);
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          bookNotes: entry.bookNotes.map((b) => (b.id === noteId ? saved : b)),
        };
      }
      return {
        chapterCache: nextCache,
        bookNotes: s.bookNotes.map((b) => (b.id === noteId ? saved : b)),
        wholeBookNotes: s.wholeBookNotes.map((b) => (b.id === noteId ? saved : b)),
      };
    });
  },

  async deleteBookNote(noteId) {
    await api.deleteBookNote(noteId);
    set((s) => {
      const nextCache: Record<number, ChapterPackCacheEntry> = {};
      for (const [k, entry] of Object.entries(s.chapterCache)) {
        nextCache[Number(k)] = {
          ...entry,
          bookNotes: entry.bookNotes.filter((b) => b.id !== noteId),
        };
      }
      return {
        chapterCache: nextCache,
        bookNotes: s.bookNotes.filter((b) => b.id !== noteId),
        wholeBookNotes: s.wholeBookNotes.filter((b) => b.id !== noteId),
      };
    });
  },

  async toggleLegendVisibility(categoryKey) {
    const state = get();
    const book = state.activeBook;
    if (!book) return;
    const target = state.legendCategories.find((c) => c.category_key === categoryKey);
    if (!target) return;
    const nextVisible = !target.visible;
    set((s) => ({
      legendCategories: s.legendCategories.map((c) =>
        c.category_key === categoryKey ? { ...c, visible: nextVisible } : c
      ),
    }));
    const updated = await api.patchLegendCategory(book.id, categoryKey, { visible: nextVisible });
    set((s) => ({
      legendCategories: s.legendCategories.map((c) => (c.category_key === categoryKey ? updated : c)),
    }));
  },

  setTtsState(patch) {
    const st = get();
    set(patch);
    if (patch.bilingualEnabled !== undefined || patch.vocabHighlightEnabled !== undefined) {
      if (patch.vocabHighlightEnabled) {
        void get().refreshSavedVocabMap();
      }
      if (st.activeBook) {
        void api
          .patchBook(st.activeBook.id, {
            preferences: {
              bilingualEnabled: patch.bilingualEnabled ?? st.bilingualEnabled,
              vocabHighlightEnabled: patch.vocabHighlightEnabled ?? st.vocabHighlightEnabled,
            } as BookPreferences,
          })
          .catch(() => undefined);
      }
    }
  },
}));

// Keep store synced when browser comes back online
if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void useReaderStore.getState().flushOfflineQueue().then(() => useReaderStore.getState().refreshSavedVocabMap());
  });
}

// Re-export helper so callers avoid duplicating normalization
export { normalizeTermKey };
