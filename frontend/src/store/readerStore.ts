import { create } from "zustand";
import { api } from "../api/client";
import type {
  Annotation,
  Book,
  BookNote,
  BookPreferences,
  EntityItem,
  FlowMode,
  LegendCategory,
  LinkItem,
  LinkMode,
  ParagraphNote,
  ReadingMode,
  ThemeId,
  TocItem,
} from "../types/api";
import { DEFAULT_GEMINI_PROMPT_TEMPLATE } from "../utils/geminiPrompt";
import { normalizeTermKey } from "../utils/textContext";

export type SelectedTarget =
  | { kind: "annotation"; id: string }
  | { kind: "link"; id: string }
  | { kind: "paragraph_note"; id: string; paragraphId: string; chapterIndex: number };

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

export interface PendingJumpTarget {
  cfi?: string | null;
  paragraphId?: string;
  chapterIndex?: number;
  annotationId?: string;
}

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

interface ReaderState {
  activeView: AppView;
  vocabInitialTab: VocabTab;
  commandPaletteOpen: boolean;
  dueReviewCount: number;
  geminiPromptTemplate: string;
  toastMessage: string;

  books: Book[];
  loadingBooks: boolean;
  activeBook: Book | null;
  legendCategories: LegendCategory[];
  annotations: Annotation[];
  links: LinkItem[];
  entities: EntityItem[];
  paragraphNotes: ParagraphNote[];
  bookNotes: BookNote[];
  loadingBookId: string | null;
  pendingJump: PendingJumpTarget | null;

  // Cross-book vocabulary mastery map (lowercased term -> mastery_level)
  savedVocabMap: Record<string, number>;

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
  linkMode: LinkMode;
  wordSpeed: number;
  articleSpeed: number;
  fontSize: number;
  flow: FlowMode;

  selected: SelectedTarget | null;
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
  refreshSavedVocabMap: () => Promise<void>;
  setGeminiPromptTemplate: (tpl: string) => void;

  loadBooks: () => Promise<void>;
  openBook: (bookId: string, jumpTarget?: PendingJumpTarget) => Promise<void>;
  clearPendingJump: () => void;
  closeBook: () => void;
  updatePreferences: (patch: Partial<BookPreferences>) => Promise<void>;
  saveReadingProgress: (progress: Book["reading_progress"]) => Promise<void>;

  setLeftDrawer: (open: boolean, tab?: LeftDrawerTab) => void;
  setRightDrawerOpen: (open: boolean) => void;
  setRightDrawerWidth: (width: number) => void;
  setTocItems: (items: TocItem[]) => void;
  setReaderLocation: (chapterIndex: number, chapterLabel: string, visiblePids: string[]) => void;

  setSelected: (target: SelectedTarget | null) => void;
  setPendingSelection: (sel: PendingSelection | null) => void;
  setPendingLinkStart: (start: PendingLinkStart | null) => void;

  createAnnotation: (payload: Partial<Annotation>) => Promise<Annotation>;
  updateAnnotation: (annId: string, patch: Partial<Annotation>) => Promise<void>;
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

let toastTimer: number | null = null;

export const useReaderStore = create<ReaderState>((set, get) => ({
  activeView: "library",
  vocabInitialTab: "vocab",
  commandPaletteOpen: false,
  dueReviewCount: 0,
  geminiPromptTemplate: DEFAULT_GEMINI_PROMPT_TEMPLATE,
  toastMessage: "",

  books: [],
  loadingBooks: false,
  activeBook: null,
  legendCategories: [],
  annotations: [],
  links: [],
  entities: [],
  paragraphNotes: [],
  bookNotes: [],
  loadingBookId: null,
  pendingJump: null,
  savedVocabMap: {},

  leftDrawerOpen: false,
  leftDrawerTab: "toc",
  rightDrawerOpen: true,
  rightDrawerWidth: getStoredWidth(),
  tocItems: [],
  currentChapterIndex: 0,
  currentChapterLabel: "",
  visibleParagraphIds: [],

  theme: "warm-paper",
  mode: "intensive",
  linkMode: "always-faint",
  wordSpeed: 0.9,
  articleSpeed: 1.0,
  fontSize: 18,
  flow: "paginated",

  selected: null,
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
    }, 2800);
  },

  setGeminiPromptTemplate(tpl) {
    set({ geminiPromptTemplate: tpl || DEFAULT_GEMINI_PROMPT_TEMPLATE });
  },

  async refreshDueCount() {
    try {
      const sum = await api.getSrsSummary();
      set({ dueReviewCount: sum.due_count });
    } catch {
      // ignore
    }
  },

  async refreshSavedVocabMap() {
    try {
      const items = await api.listVocab({ tab: "vocab" });
      const map: Record<string, number> = {};
      for (const it of items) {
        const key = normalizeTermKey(it.exact);
        if (!key) continue;
        map[key] = Math.max(map[key] ?? 0, it.mastery_level ?? 0);
      }
      set({ savedVocabMap: map });
    } catch {
      // ignore
    }
  },

  async loadBootstrapMeta() {
    try {
      const [settingsRes, srsRes] = await Promise.all([
        api.getSettings().catch(() => null),
        api.getSrsSummary().catch(() => null),
      ]);
      if (settingsRes) {
        const eng = settingsRes.tts_default_engine;
        set({
          geminiPromptTemplate: settingsRes.gemini_prompt_template || DEFAULT_GEMINI_PROMPT_TEMPLATE,
          ...(eng === "edge" || eng === "gemini" || eng === "openai" || eng === "browser"
            ? { ttsEngine: eng }
            : {}),
        });
      }
      if (srsRes) {
        set({ dueReviewCount: srsRes.due_count });
      }
    } catch {
      // ignore
    }
  },

  async loadBooks() {
    set({ loadingBooks: true });
    try {
      const books = await api.listBooks();
      set({ books, loadingBooks: false });
    } catch {
      set({ loadingBooks: false });
    }
  },

  async openBook(bookId, jumpTarget) {
    set({
      loadingBookId: bookId,
      selected: jumpTarget?.annotationId ? { kind: "annotation", id: jumpTarget.annotationId } : null,
      pendingSelection: null,
      pendingLinkStart: null,
      pendingJump: jumpTarget || null,
      activeView: "reader",
    });
    const pack = await api.getStudyPack(bookId);
    const prefs = pack.book.preferences;
    const mode = prefs.mode || "intensive";
    document.documentElement.setAttribute("data-theme", prefs.theme || "warm-paper");
    set({
      activeBook: pack.book,
      legendCategories: pack.legend_categories,
      annotations: pack.annotations,
      links: pack.links,
      entities: pack.entities,
      paragraphNotes: pack.paragraph_notes || [],
      bookNotes: pack.book_notes || [],
      loadingBookId: null,
      leftDrawerOpen: false,
      rightDrawerOpen: mode === "intensive",
      theme: prefs.theme || "warm-paper",
      mode,
      linkMode: prefs.linkMode || "always-faint",
      wordSpeed: prefs.wordSpeed ?? 0.9,
      articleSpeed: prefs.articleSpeed ?? 1.0,
      fontSize: prefs.fontSize ?? 18,
      flow: prefs.flow || "paginated",
    });
    void get().refreshSavedVocabMap();
  },

  clearPendingJump() {
    set({ pendingJump: null });
  },

  closeBook() {
    set({
      activeView: "library",
      activeBook: null,
      legendCategories: [],
      annotations: [],
      links: [],
      entities: [],
      paragraphNotes: [],
      bookNotes: [],
      tocItems: [],
      visibleParagraphIds: [],
      selected: null,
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
    if (patch.theme) {
      document.documentElement.setAttribute("data-theme", nextTheme);
    }
    set({
      theme: nextTheme,
      mode: nextMode,
      linkMode: patch.linkMode ?? state.linkMode,
      wordSpeed: patch.wordSpeed ?? state.wordSpeed,
      articleSpeed: patch.articleSpeed ?? state.articleSpeed,
      fontSize: patch.fontSize ?? state.fontSize,
      flow: patch.flow ?? state.flow,
      ...(patch.mode
        ? {
            leftDrawerOpen: patch.mode === "immersive" ? false : state.leftDrawerOpen,
            rightDrawerOpen: patch.mode === "immersive" ? false : true,
          }
        : {}),
    });
    if (state.activeBook) {
      const updated = await api.patchBook(state.activeBook.id, {
        preferences: {
          theme: nextTheme,
          mode: nextMode,
          linkMode: patch.linkMode ?? state.linkMode,
          wordSpeed: patch.wordSpeed ?? state.wordSpeed,
          articleSpeed: patch.articleSpeed ?? state.articleSpeed,
          fontSize: patch.fontSize ?? state.fontSize,
          flow: patch.flow ?? state.flow,
        },
      });
      set({ activeBook: updated });
    }
  },

  async saveReadingProgress(progress) {
    const book = get().activeBook;
    if (!book) return;
    await api.patchBook(book.id, { reading_progress: progress });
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
      rightDrawerOpen: target ? true : s.rightDrawerOpen,
    }));
  },

  setPendingSelection(sel) {
    set({ pendingSelection: sel });
  },

  setPendingLinkStart(start) {
    set({ pendingLinkStart: start });
  },

  async createAnnotation(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const created = await api.createAnnotation(book.id, payload);
    set((s) => ({
      annotations: [...s.annotations, created],
      selected: { kind: "annotation", id: created.id },
      pendingSelection: null,
      rightDrawerOpen: true,
    }));
    void get().refreshDueCount();
    void get().refreshSavedVocabMap();
    return created;
  },

  async updateAnnotation(annId, patch) {
    const updated = await api.patchAnnotation(annId, patch);
    set((s) => ({
      annotations: s.annotations.map((a) => (a.id === annId ? updated : a)),
    }));
    void get().refreshSavedVocabMap();
  },

  async deleteAnnotation(annId) {
    await api.deleteAnnotation(annId);
    set((s) => ({
      annotations: s.annotations.filter((a) => a.id !== annId),
      selected: s.selected?.kind === "annotation" && s.selected.id === annId ? null : s.selected,
    }));
    void get().refreshDueCount();
    void get().refreshSavedVocabMap();
  },

  async cacheAnnotationCfis(items) {
    const book = get().activeBook;
    if (!book || items.length === 0) return;
    const map = new Map(items.map((i) => [i.id, i.cfi]));
    set((s) => ({
      annotations: s.annotations.map((a) => (map.has(a.id) ? { ...a, cfi: map.get(a.id) || a.cfi } : a)),
    }));
    await api.batchUpdateAnnotationCfi(book.id, items);
  },

  async createLink(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const created = await api.createLink(book.id, payload);
    set((s) => ({
      links: [...s.links, created],
      selected: { kind: "link", id: created.id },
      pendingLinkStart: null,
      pendingSelection: null,
      rightDrawerOpen: true,
    }));
    return created;
  },

  async updateLink(linkId, patch) {
    const updated = await api.patchLink(linkId, patch);
    set((s) => ({
      links: s.links.map((l) => (l.id === linkId ? updated : l)),
    }));
  },

  async deleteLink(linkId) {
    await api.deleteLink(linkId);
    set((s) => ({
      links: s.links.filter((l) => l.id !== linkId),
      selected: s.selected?.kind === "link" && s.selected.id === linkId ? null : s.selected,
    }));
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
    await api.batchUpdateLinkCfi(book.id, items);
  },

  async upsertParagraphNote(payload) {
    const book = get().activeBook;
    if (!book) throw new Error("No active book");
    const saved = await api.upsertParagraphNote(book.id, payload);
    set((s) => {
      const exists = s.paragraphNotes.some((p) => p.id === saved.id);
      return {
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
    set((s) => ({ bookNotes: [created, ...s.bookNotes] }));
    return created;
  },

  async updateBookNote(noteId, patch) {
    const saved = await api.patchBookNote(noteId, patch);
    set((s) => ({
      bookNotes: s.bookNotes.map((b) => (b.id === noteId ? saved : b)),
    }));
  },

  async deleteBookNote(noteId) {
    await api.deleteBookNote(noteId);
    set((s) => ({
      bookNotes: s.bookNotes.filter((b) => b.id !== noteId),
    }));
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
    set(patch);
  },
}));
