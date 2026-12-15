import { create } from "zustand";
import { api } from "../api/client";
import type {
  Annotation,
  Book,
  BookPreferences,
  EntityItem,
  FlowMode,
  LegendCategory,
  LinkItem,
  LinkMode,
  ReadingMode,
  ThemeId,
} from "../types/api";

export interface SelectedTarget {
  kind: "annotation" | "link";
  id: string;
}

export interface PendingSelection {
  chapterIndex: number;
  paragraphId: string;
  exact: string;
  prefix: string;
  suffix: string;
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

interface ReaderState {
  books: Book[];
  loadingBooks: boolean;
  activeBook: Book | null;
  legendCategories: LegendCategory[];
  annotations: Annotation[];
  links: LinkItem[];
  entities: EntityItem[];
  loadingBookId: string | null;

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

  ttsPlaying: boolean;
  ttsScope: "word" | "article";
  ttsLooping: boolean;
  ttsEngine: "edge" | "gemini" | "openai" | "browser";

  loadBooks: () => Promise<void>;
  openBook: (bookId: string) => Promise<void>;
  closeBook: () => void;
  updatePreferences: (patch: Partial<BookPreferences>) => Promise<void>;
  saveReadingProgress: (progress: Book["reading_progress"]) => Promise<void>;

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

  toggleLegendVisibility: (categoryKey: string) => Promise<void>;
  setTtsState: (patch: Partial<Pick<ReaderState, "ttsPlaying" | "ttsScope" | "ttsLooping" | "ttsEngine">>) => void;
}

export const useReaderStore = create<ReaderState>((set, get) => ({
  books: [],
  loadingBooks: false,
  activeBook: null,
  legendCategories: [],
  annotations: [],
  links: [],
  entities: [],
  loadingBookId: null,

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

  async loadBooks() {
    set({ loadingBooks: true });
    try {
      const books = await api.listBooks();
      set({ books, loadingBooks: false });
    } catch {
      set({ loadingBooks: false });
    }
  },

  async openBook(bookId: string) {
    set({ loadingBookId: bookId, selected: null, pendingSelection: null, pendingLinkStart: null });
    const pack = await api.getStudyPack(bookId);
    const prefs = pack.book.preferences;
    document.documentElement.setAttribute("data-theme", prefs.theme || "warm-paper");
    set({
      activeBook: pack.book,
      legendCategories: pack.legend_categories,
      annotations: pack.annotations,
      links: pack.links,
      entities: pack.entities,
      loadingBookId: null,
      theme: prefs.theme || "warm-paper",
      mode: prefs.mode || "intensive",
      linkMode: prefs.linkMode || "always-faint",
      wordSpeed: prefs.wordSpeed ?? 0.9,
      articleSpeed: prefs.articleSpeed ?? 1.0,
      fontSize: prefs.fontSize ?? 18,
      flow: prefs.flow || "paginated",
    });
  },

  closeBook() {
    set({
      activeBook: null,
      legendCategories: [],
      annotations: [],
      links: [],
      entities: [],
      selected: null,
      pendingSelection: null,
      pendingLinkStart: null,
      ttsPlaying: false,
      ttsLooping: false,
    });
  },

  async updatePreferences(patch) {
    const state = get();
    const nextTheme = patch.theme ?? state.theme;
    if (patch.theme) {
      document.documentElement.setAttribute("data-theme", nextTheme);
    }
    set({
      theme: nextTheme,
      mode: patch.mode ?? state.mode,
      linkMode: patch.linkMode ?? state.linkMode,
      wordSpeed: patch.wordSpeed ?? state.wordSpeed,
      articleSpeed: patch.articleSpeed ?? state.articleSpeed,
      fontSize: patch.fontSize ?? state.fontSize,
      flow: patch.flow ?? state.flow,
    });
    if (state.activeBook) {
      const updated = await api.patchBook(state.activeBook.id, {
        preferences: {
          theme: nextTheme,
          mode: patch.mode ?? state.mode,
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

  setSelected(target) {
    set({ selected: target });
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
    }));
    return created;
  },

  async updateAnnotation(annId, patch) {
    const updated = await api.patchAnnotation(annId, patch);
    set((s) => ({
      annotations: s.annotations.map((a) => (a.id === annId ? updated : a)),
    }));
  },

  async deleteAnnotation(annId) {
    await api.deleteAnnotation(annId);
    set((s) => ({
      annotations: s.annotations.filter((a) => a.id !== annId),
      selected: s.selected?.kind === "annotation" && s.selected.id === annId ? null : s.selected,
    }));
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
