export type ThemeId = "warm-paper" | "forest-mist" | "ocean-calm" | "midnight-ocean";
export type ReadingMode = "immersive" | "intensive";
export type LinkMode = "always-faint" | "focus-only";
export type GenerationMode = "novel" | "article";
export type FlowMode = "paginated" | "scrolled";
export type LegendStyle =
  | "highlight"
  | "underline"
  | "dashed-underline"
  | "double-underline"
  | "dotted-underline"
  | "squiggly"
  | "box";

export interface BookPreferences {
  theme: ThemeId;
  mode: ReadingMode;
  linkMode: LinkMode;
  wordSpeed: number;
  articleSpeed: number;
  fontSize: number;
  flow: FlowMode;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  source_type: string;
  generation_mode: GenerationMode;
  content_fingerprint: string;
  reading_progress: {
    cfi?: string;
    fraction?: number;
    chapter_index?: number;
  };
  preferences: BookPreferences;
  status: string;
  created_at: string;
  annotation_count: number;
  link_count: number;
  starred_count: number;
}

export interface LegendCategory {
  id: string;
  book_id: string | null;
  category_key: string;
  label: string;
  description: string;
  color: string;
  style: LegendStyle;
  show_in_immersive: boolean;
  show_in_intensive: boolean;
  visible: boolean;
  sort_order: number;
}

export interface Annotation {
  id: string;
  book_id: string;
  category_key: string;
  style: LegendStyle | null;
  chapter_index: number;
  paragraph_id: string;
  exact: string;
  prefix: string;
  suffix: string;
  cfi: string | null;
  short_gloss: string;
  note: string;
  sentence_zh: string;
  starred: boolean;
  origin: "external" | "user";
  state: "active" | "edited" | "deleted";
  updated_at: string;
}

export interface LinkItem {
  id: string;
  book_id: string;
  link_type: string;
  label: string;
  color: string;
  line_style: "solid" | "dashed";
  from_chapter: number;
  from_pid: string;
  from_exact: string;
  from_prefix: string;
  from_suffix: string;
  from_cfi: string | null;
  to_chapter: number;
  to_pid: string;
  to_exact: string;
  to_prefix: string;
  to_suffix: string;
  to_cfi: string | null;
  note: string;
  origin: "external" | "user";
  state: "active" | "edited" | "deleted";
  updated_at: string;
}

export interface EntityItem {
  id: string;
  book_id: string;
  name: string;
  entity_type: string;
  summary: string;
  first_paragraph_id: string;
}

export interface StudyPack {
  book: Book;
  legend_categories: LegendCategory[];
  annotations: Annotation[];
  links: LinkItem[];
  entities: EntityItem[];
}

export interface SearchHit {
  annotation_id: string;
  book_id: string;
  book_title: string;
  category_key: string;
  chapter_index: number;
  paragraph_id: string;
  exact: string;
  short_gloss: string;
  note: string;
  starred: boolean;
}

export interface TTSSynthesizeResponse {
  cache_key: string;
  engine: string;
  voice: string;
  audio_url: string;
  mime_type: string;
  duration_ms: number;
  word_timings: Array<{ word: string; offset_ms: number; duration_ms: number }>;
  cached: boolean;
}

export interface AppSettingsData {
  llm_provider: "mock" | "gemini" | "openai" | "anthropic";
  gemini_model: string;
  has_gemini_api_key: boolean;
  gemini_api_key_masked: string;
  openai_base_url: string;
  openai_model: string;
  has_openai_api_key: boolean;
  openai_api_key_masked: string;
  anthropic_model: string;
  has_anthropic_api_key: boolean;
  anthropic_api_key_masked: string;
  tts_default_engine: "edge" | "gemini" | "openai" | "browser" | "mock";
  edge_tts_voice: string;
  gemini_tts_model: string;
  gemini_tts_voice: string;
  openai_tts_base_url: string;
  openai_tts_model: string;
  openai_tts_voice: string;
  has_openai_tts_api_key: boolean;
  openai_tts_api_key_masked: string;
  pdf_engine: "pymupdf4llm" | "docling";
  default_generation_mode: GenerationMode;
  system: {
    database_masked: string;
    data_dir: string;
    books_count: number;
    tts_cache_count: number;
    overrides_count: number;
  };
}

