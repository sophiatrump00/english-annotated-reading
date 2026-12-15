import type {
  Annotation,
  AppSettingsData,
  Book,
  GenerationMode,
  LegendCategory,
  LinkItem,
  SearchHit,
  StudyPack,
  TTSSynthesizeResponse,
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
  listBooks(): Promise<Book[]> {
    return request<Book[]>("/api/books");
  },

  seedSamples(): Promise<{ seeded_count: number; books: Book[] }> {
    return request("/api/books/seed-samples", { method: "POST" });
  },

  uploadBook(formData: FormData): Promise<{ book: Book; generation: Record<string, unknown> }> {
    return request("/api/books/upload", { method: "POST", body: formData });
  },

  createFromUrl(payload: {
    url: string;
    title?: string;
    generation_mode: GenerationMode;
    auto_generate?: boolean;
  }): Promise<{ book: Book; generation: Record<string, unknown> }> {
    return request("/api/books/from-url", {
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

  regenerate(bookId: string, generation_mode?: GenerationMode): Promise<{ generation: Record<string, unknown> }> {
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

  importAnnJson(bookId: string, jsonPayload: unknown): Promise<Record<string, unknown>> {
    return request(`/api/books/${bookId}/import.ann.json`, {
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
