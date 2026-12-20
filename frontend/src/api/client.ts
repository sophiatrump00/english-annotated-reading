import type {
  AllNotesResponse,
  Annotation,
  AppSettingsData,
  CatalogStatus,
  Book,
  BookNote,
  DictionaryResult,
  GenerationMode,
  LegendCategory,
  LinkItem,
  MergeStats,
  ParagraphNote,
  SearchHit,
  SrsSummary,
  StudyPack,
  TTSSynthesizeResponse,
  VocabItem,
} from "../types/api";

async function request<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const resp = await fetch(input, init);
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      msg = data.detail || msg;
    } catch {
      // ignore non-json error
    }
    throw new Error(msg);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  catalog(): Promise<CatalogStatus> {
    return request("/api/catalog");
  },

  checkCatalog(action: "check" | "sync"): Promise<CatalogStatus> {
    return request(`/api/catalog/${action}`, { method: "POST" });
  },

  importCatalog(keys: string[]): Promise<CatalogStatus> {
    return request("/api/catalog/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys }),
    });
  },

  listBooks(): Promise<Book[]> {
    return request<Book[]>("/api/books");
  },

  seedSamples(): Promise<{ seeded_count: number; books: Book[] }> {
    return request("/api/books/seed-samples", { method: "POST" });
  },

  uploadBook(formData: FormData): Promise<{ book: Book; generation: MergeStats }> {
    return request("/api/books/upload", { method: "POST", body: formData });
  },

  createFromUrl(payload: {
    url: string;
    title?: string;
    generation_mode: GenerationMode;
    auto_generate?: boolean;
  }): Promise<{ book: Book; generation: MergeStats }> {
    return request("/api/books/from-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  createFromText(payload: {
    title: string;
    text: string;
    author?: string;
    generation_mode: GenerationMode;
    auto_generate?: boolean;
  }): Promise<{ book: Book; generation: MergeStats }> {
    return request("/api/books/from-text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteBook(bookId: string): Promise<{ deleted: boolean }> {
    return request(`/api/books/${bookId}`, { method: "DELETE" });
  },

  patchBook(bookId: string, payload: Partial<Book>): Promise<Book> {
    return request<Book>(`/api/books/${bookId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  regenerate(bookId: string, generation_mode?: GenerationMode): Promise<{ generation: MergeStats }> {
    return request(`/api/books/${bookId}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ generation_mode }),
    });
  },

  getStudyPack(bookId: string): Promise<StudyPack> {
    return request<StudyPack>(`/api/books/${bookId}/study-pack`);
  },

  async fetchEpubFile(bookId: string): Promise<File> {
    const resp = await fetch(`/api/books/${bookId}/epub`);
    if (!resp.ok) throw new Error(`Failed to fetch EPUB: ${resp.status}`);
    const blob = await resp.blob();
    return new File([blob], `${bookId}.epub`, { type: "application/epub+zip" });
  },

  createAnnotation(bookId: string, payload: Partial<Annotation>): Promise<Annotation> {
    return request<Annotation>(`/api/books/${bookId}/annotations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  patchAnnotation(annId: string, payload: Partial<Annotation>): Promise<Annotation> {
    return request<Annotation>(`/api/annotations/${annId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteAnnotation(annId: string): Promise<{ deleted: boolean }> {
    return request(`/api/annotations/${annId}`, { method: "DELETE" });
  },

  batchUpdateAnnotationCfi(bookId: string, items: Array<{ id: string; cfi: string }>): Promise<{ updated: number }> {
    return request(`/api/books/${bookId}/annotations/batch-cfi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(items),
    });
  },

  createLink(bookId: string, payload: Partial<LinkItem>): Promise<LinkItem> {
    return request<LinkItem>(`/api/books/${bookId}/links`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  patchLink(linkId: string, payload: Partial<LinkItem>): Promise<LinkItem> {
    return request<LinkItem>(`/api/links/${linkId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteLink(linkId: string): Promise<{ deleted: boolean }> {
    return request(`/api/links/${linkId}`, { method: "DELETE" });
  },

  batchUpdateLinkCfi(
    bookId: string,
    items: Array<{ id: string; from_cfi?: string; to_cfi?: string }>
  ): Promise<{ updated: number }> {
    return request(`/api/books/${bookId}/links/batch-cfi`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(items),
    });
  },

  upsertParagraphNote(
    bookId: string,
    payload: { chapter_index: number; paragraph_id: string; summary_zh?: string; note?: string; tags?: string[] }
  ): Promise<ParagraphNote> {
    return request<ParagraphNote>(`/api/books/${bookId}/paragraph-notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  patchParagraphNote(
    noteId: string,
    payload: Partial<Pick<ParagraphNote, "summary_zh" | "note" | "tags">>
  ): Promise<ParagraphNote> {
    return request<ParagraphNote>(`/api/paragraph-notes/${noteId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteParagraphNote(noteId: string): Promise<{ deleted: boolean }> {
    return request(`/api/paragraph-notes/${noteId}`, { method: "DELETE" });
  },

  listBookNotes(bookId: string): Promise<BookNote[]> {
    return request<BookNote[]>(`/api/books/${bookId}/notes`);
  },

  createBookNote(
    bookId: string,
    payload: {
      scope: "chapter" | "book";
      chapter_index?: number | null;
      title: string;
      content: string;
      note_type: "summary" | "retelling" | "reflection";
    }
  ): Promise<BookNote> {
    return request<BookNote>(`/api/books/${bookId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  patchBookNote(
    noteId: string,
    payload: Partial<Pick<BookNote, "title" | "content" | "note_type" | "chapter_index">>
  ): Promise<BookNote> {
    return request<BookNote>(`/api/book-notes/${noteId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  deleteBookNote(noteId: string): Promise<{ deleted: boolean }> {
    return request(`/api/book-notes/${noteId}`, { method: "DELETE" });
  },

  patchLegendCategory(
    bookId: string,
    categoryKey: string,
    payload: Partial<LegendCategory>
  ): Promise<LegendCategory> {
    return request<LegendCategory>(`/api/books/${bookId}/legend/${categoryKey}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  importAnnJson(bookId: string, jsonPayload: unknown): Promise<MergeStats> {
    return request<MergeStats>(`/api/books/${bookId}/import.ann.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(jsonPayload),
    });
  },

  searchAnnotations(query: string, starredOnly = false): Promise<SearchHit[]> {
    const params = new URLSearchParams({ q: query });
    if (starredOnly) params.set("starred_only", "true");
    return request<SearchHit[]>(`/api/search?${params.toString()}`);
  },

  listVocab(params: {
    tab?: "vocab" | "sentences" | "all";
    book_id?: string;
    tag?: string;
    mastery?: number;
    starred_only?: boolean;
    due_only?: boolean;
    q?: string;
  }): Promise<VocabItem[]> {
    const sp = new URLSearchParams();
    if (params.tab) sp.set("tab", params.tab);
    if (params.book_id) sp.set("book_id", params.book_id);
    if (params.tag) sp.set("tag", params.tag);
    if (params.mastery !== undefined) sp.set("mastery", String(params.mastery));
    if (params.starred_only) sp.set("starred_only", "true");
    if (params.due_only) sp.set("due_only", "true");
    if (params.q) sp.set("q", params.q);
    return request<VocabItem[]>(`/api/vocab?${sp.toString()}`);
  },

  getTermOccurrences(term: string): Promise<VocabItem[]> {
    return request<VocabItem[]>(`/api/vocab/occurrences?term=${encodeURIComponent(term)}`);
  },

  listAllNotes(params?: { book_id?: string; q?: string }): Promise<AllNotesResponse> {
    const sp = new URLSearchParams();
    if (params?.book_id) sp.set("book_id", params.book_id);
    if (params?.q) sp.set("q", params.q);
    return request<AllNotesResponse>(`/api/notes?${sp.toString()}`);
  },

  getSrsSummary(bookId?: string): Promise<SrsSummary> {
    const sp = new URLSearchParams();
    if (bookId) sp.set("book_id", bookId);
    const qs = sp.toString();
    return request<SrsSummary>(`/api/srs/summary${qs ? `?${qs}` : ""}`);
  },

  getSrsQueue(bookId?: string, includeAll = false): Promise<VocabItem[]> {
    const sp = new URLSearchParams();
    if (bookId) sp.set("book_id", bookId);
    if (includeAll) sp.set("include_all", "true");
    return request<VocabItem[]>(`/api/srs/queue?${sp.toString()}`);
  },

  submitSrsReview(annId: string, rating: 1 | 2 | 3 | 4): Promise<VocabItem> {
    return request<VocabItem>(`/api/srs/review/${annId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating }),
    });
  },

  lookupDictionary(word: string): Promise<DictionaryResult> {
    return request<DictionaryResult>(`/api/dictionary/${encodeURIComponent(word)}`);
  },

  synthesizeTTS(payload: {
    text: string;
    engine?: string;
    voice?: string;
    style?: string;
  }): Promise<TTSSynthesizeResponse> {
    return request<TTSSynthesizeResponse>("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getSettings(): Promise<AppSettingsData> {
    return request<AppSettingsData>("/api/settings");
  },

  patchSettings(payload: Record<string, unknown>): Promise<AppSettingsData> {
    return request<AppSettingsData>("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  resetSettings(): Promise<AppSettingsData> {
    return request<AppSettingsData>("/api/settings/reset", { method: "POST" });
  },

  testLlm(payload: Record<string, unknown>): Promise<{
    ok: boolean;
    provider: string;
    model: string;
    latency_ms: number;
    message: string;
  }> {
    return request("/api/settings/test-llm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  testTts(payload: { engine?: string; voice?: string; text?: string }): Promise<{
    ok: boolean;
    engine: string;
    voice: string;
    audio_url: string;
    cached: boolean;
    message: string;
  }> {
    return request("/api/settings/test-tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },
};
