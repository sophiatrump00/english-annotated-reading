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

export type CatalogState = "ready" | "new" | "update" | "removed" | "edition" | "repair" | "error";

export interface CatalogItem {
  key: string;
  title: string;
  author?: string;
  origin: string;
  chapters?: number;
  annotations?: number;
  state: CatalogState;
  action?: CatalogState;
  error?: string;
}

export interface CatalogStatus {
  running: boolean;
  checked_at: string | null;
  automatic: boolean;
  repository: string;
  branch: string;
  items: CatalogItem[];
  warnings: string[];
  changed: number;
}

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
  vocab_count: number;
  mastered_count: number;
  due_review_count: number;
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

export interface AppreciationData {
  craft_tags?: string[];
  plain_rewrite?: string;
  why_it_works?: string;
  takeaway?: string;
}

export interface AnnotationExtraData {
  phonetic?: string;
  pos?: string;
  lemma?: string;
  en_def?: string;
  my_examples?: string[];
  appreciation?: AppreciationData;
  [key: string]: unknown;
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
  context_sentence: string;
  tags: string[];
  extra_data: AnnotationExtraData;
  mastery_level: number;
  ease_factor: number;
  interval_days: number;
  review_count: number;
  next_review_at: string | null;
  starred: boolean;
  origin: "external" | "user";
  state: "active" | "edited" | "deleted";
  updated_at: string;
}

export interface VocabItem extends Annotation {
  book_title: string;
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

export interface ParagraphNote {
  id: string;
  book_id: string;
  chapter_index: number;
  paragraph_id: string;
  summary_zh: string;
  note: string;
  tags: string[];
  origin: "external" | "user";
  state: "active" | "edited" | "deleted";
  updated_at: string;
}

export interface BookNote {
  id: string;
  book_id: string;
  scope: "chapter" | "book";
  chapter_index: number | null;
  title: string;
  content: string;
  note_type: "summary" | "retelling" | "reflection";
  updated_at: string;
}

export interface StudyPack {
  book: Book;
  legend_categories: LegendCategory[];
  annotations: Annotation[];
  links: LinkItem[];
  entities: EntityItem[];
  paragraph_notes: ParagraphNote[];
  book_notes: BookNote[];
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

export interface SrsSummary {
  due_count: number;
  total_vocab: number;
  mastered_count: number;
  learning_count: number;
  new_count: number;
}

export interface DictionaryResult {
  word: string;
  phonetic: string;
  audio_url: string;
  meanings: Array<{
    partOfSpeech: string;
    definitions: Array<{ definition: string; example?: string }>;
  }>;
  mw_url: string;
  source: string;
}

export interface AllNotesResponse {
  book_notes: Array<BookNote & { book_title: string }>;
  paragraph_notes: Array<ParagraphNote & { book_title: string }>;
}

export interface TocItem {
  label: string;
  href: string;
  subitems?: TocItem[];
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
  gemini_prompt_template: string;
  system: {
    database_masked: string;
    data_dir: string;
    books_count: number;
    tts_cache_count: number;
    overrides_count: number;
  };
}

export interface DroppedAnchorItem {
  kind: "annotation" | "link";
  chapter_index?: number | null;
  paragraph_id?: string | null;
  exact: string;
  reason: string;
}

export interface VerificationSummary {
  total_raw?: number;
  verified_count?: number;
  corrected_count?: number;
  dropped_count?: number;
  pass_rate?: number;
  dropped_items?: DroppedAnchorItem[];
  per_chapter_counts?: Record<string, number>;
  skipped?: boolean;
  reason?: string;
}

export interface MergeStats {
  inserted_annotations: number;
  updated_annotations: number;
  preserved_annotations: number;
  inserted_links: number;
  updated_links: number;
  preserved_links: number;
  inserted_entities: number;
  inserted_paragraph_notes: number;
  preserved_paragraph_notes: number;
  inserted_book_notes: number;
  verification?: VerificationSummary;
}
