import type {
  AllNotesResponse,
  Annotation,
  AppSettingsData,
  CatalogStatus,
  Book,
  BookNote,
  ChapterStudyPack,
  DictionaryLookupRequest,
  DictionaryResult,
  EntityItem,
  GenerationMode,
  LegendCategory,
  LinkItem,
  MergeStats,
  ParagraphNote,
  PresetInfo,
  ReaderMeta,
  SearchHit,
  SrsMigrationPreview,
  SrsSummary,
  StudyPack,
  TTSSynthesizeResponse,
  VocabHighlightsResponse,
  VocabItem,
} from "../types/api";

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown> | null;
  constructor(message: string, status: number, body: Record<string, unknown> | null = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const resp = await fetch(input, init);
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    let body: Record<string, unknown> | null = null;
    try {
      const data = await resp.json();
      if (data && typeof data === "object") {
        body = data as Record<string, unknown>;
        msg = String(data.detail || msg);
      }
    } catch {
      // ignore non-json error
    }
    throw new ApiError(msg, resp.status, body);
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

  patchBook(bookId: string, payload: Partial<Book>, options?: { keepalive?: boolean }): Promise<Book> {
    return request<Book>(`/api/books/${bookId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      ...(options?.keepalive ? { keepalive: true } : {}),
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

  getReaderMeta(bookId: string, signal?: AbortSignal): Promise<ReaderMeta> {
    return request<ReaderMeta>(`/api/books/${bookId}/reader/meta`, { signal });
  },

  getChapterStudyPack(
    bookId: string,
    chapterIndex: number,
    signal?: AbortSignal
  ): Promise<ChapterStudyPack> {
    return request<ChapterStudyPack>(
      `/api/books/${bookId}/study-pack/chapters/${chapterIndex}`,
      { signal }
    );
  },

  listBookEntities(
    bookId: string,
    params?: { q?: string; offset?: number; limit?: number }
  ): Promise<{ total: number; offset: number; limit: number; items: EntityItem[] }> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set("q", params.q);
    if (params?.offset !== undefined) sp.set("offset", String(params.offset));
    if (params?.limit !== undefined) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return request(`/api/books/${bookId}/entities${qs ? `?${qs}` : ""}`);
  },

  listBookAppreciations(
    bookId: string,
    params?: { chapter_index?: number; offset?: number; limit?: number }
  ): Promise<{ total: number; offset: number; limit: number; items: Annotation[] }> {
    const sp = new URLSearchParams();
    if (params?.chapter_index !== undefined) sp.set("chapter_index", String(params.chapter_index));
    if (params?.offset !== undefined) sp.set("offset", String(params.offset));
    if (params?.limit !== undefined) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return request(`/api/books/${bookId}/appreciations${qs ? `?${qs}` : ""}`);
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

  patchAnnotation(
    annId: string,
    payload: Partial<Annotation> & {
      is_auto_enrichment?: boolean;
      merge_extra_data?: boolean;
      expected_updated_at?: string;
    }
  ): Promise<Annotation> {
    return request<Annotation>(`/api/annotations/${annId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  },

  getAnnotationPreset(annId: string): Promise<PresetInfo> {
    return request<PresetInfo>(`/api/annotations/${annId}/preset`);
  },

  restoreAnnotationPreset(
    annId: string,
    payload: { fields: string[]; use_latest?: boolean }
  ): Promise<{ annotation: Annotation; previous_values: Record<string, unknown>; restored_fields: string[] }> {
    return request(`/api/annotations/${annId}/restore-preset`, {
      method: "POST",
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

  importAnnJson(
    bookId: string,
    jsonPayload: unknown,
    importMode: "auto" | "restore_backup" | "pack_update" = "auto"
  ): Promise<MergeStats> {
    const sp = new URLSearchParams({ import_mode: importMode });
    return request<MergeStats>(`/api/books/${bookId}/import.ann.json?${sp.toString()}`, {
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
    scope?: "personal" | "all";
    book_id?: string;
    tag?: string;
    mastery?: number;
    starred_only?: boolean;
    due_only?: boolean;
    q?: string;
  }): Promise<VocabItem[]> {
    const sp = new URLSearchParams();
    if (params.tab) sp.set("tab", params.tab);
    if (params.scope) sp.set("scope", params.scope);
    if (params.book_id) sp.set("book_id", params.book_id);
    if (params.tag) sp.set("tag", params.tag);
    if (params.mastery !== undefined) sp.set("mastery", String(params.mastery));
    if (params.starred_only) sp.set("starred_only", "true");
    if (params.due_only) sp.set("due_only", "true");
    if (params.q) sp.set("q", params.q);
    return request<VocabItem[]>(`/api/vocab?${sp.toString()}`);
  },

  getVocabHighlights(bookId: string): Promise<VocabHighlightsResponse> {
    return request<VocabHighlightsResponse>(`/api/vocab/highlights?book_id=${bookId}`);
  },

  async getReadingMarks(bookId: string, ids: string[]): Promise<VocabItem[]> {
    const rows: VocabItem[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      const query = new URLSearchParams();
      for (const id of ids.slice(i, i + 100)) query.append("ids", id);
      rows.push(...await request<VocabItem[]>(`/api/books/${bookId}/reading-marks?${query}`));
    }
    return rows;
  },

  getSrsMigrationPreview(): Promise<SrsMigrationPreview> {
    return request<SrsMigrationPreview>("/api/srs/migration-preview");
  },

  adoptLegacySrs(payload: { annotation_ids?: string[]; adopt_all_untracked?: boolean }): Promise<{ adopted: number }> {
    return request("/api/srs/adopt-legacy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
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

  lookupDictionaryV2(payload: DictionaryLookupRequest, signal?: AbortSignal): Promise<DictionaryResult> {
    return request<DictionaryResult>("/api/dictionary/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
  },

  testDictionary(payload: Record<string, unknown>): Promise<{
    ok: boolean;
    word: string;
    lemma: string;
    source: string;
    zh_count: number;
    en_count: number;
    has_morphology: boolean;
    has_etymology: boolean;
    message: string;
  }> {
    return request("/api/settings/test-dictionary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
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
