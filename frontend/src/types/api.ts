export type ThemeId = "warm-paper" | "forest-mist" | "ocean-calm" | "midnight-ocean";
export type ReadingMode = "plain" | "immersive" | "intensive";
export type ReadingDensity = "minimal" | "moderate" | "rich";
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
  density?: ReadingDensity;
  hideMastered?: boolean;
  reduceRepeats?: boolean;
  preferIdiom?: boolean;
  preferNuance?: boolean;
  keepPersonalMarks?: boolean;
  showCrossBookVocabInLight?: boolean;
  bilingualEnabled?: boolean;
  vocabHighlightEnabled?: boolean;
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
  pack_version?: number;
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

export interface MorphologyPart {
  part: string;
  role: string;
  meaning: string;
}

export interface MorphologyData {
  status: "ok" | "empty";
  parts: MorphologyPart[];
  explanation: string;
  is_coinage?: boolean;
  source?: string;
  source_url?: string;
}

export interface EtymologyData {
  status: "ok" | "empty";
  origin_lang?: string;
  summary?: string;
  source?: string;
  source_url?: string;
  etymonline_url?: string;
}

export interface WordFamilyItem {
  term: string;
  pos?: string;
  gloss_zh?: string;
  relation?: string;
}

export interface WordFamilyData {
  status: "ok" | "empty";
  derivatives: WordFamilyItem[];
  related: WordFamilyItem[];
  synonyms: WordFamilyItem[];
  source?: string;
  source_url?: string;
}

export interface AppreciationData {
  craft_tags?: string[];
  plain_rewrite?: string;
  why_it_works?: string;
  takeaway?: string;
}

export interface AppreciationLabels {
  section_title: string;
  plain_rewrite: string;
  original_sentence: string;
  why_it_works: string;
  takeaway: string;
}

export const DEFAULT_APPRECIATION_LABELS: AppreciationLabels = {
  section_title: "文笔妙处赏析",
  plain_rewrite: "平淡写法",
  original_sentence: "作者原句",
  why_it_works: "妙处拆解",
  takeaway: "可借鉴笔法",
};

export interface AnnotationExtraData {
  phonetic?: string;
  pos?: string;
  lemma?: string;
  en_def?: string;
  my_examples?: string[];
  appreciation?: AppreciationData;
  morphology?: MorphologyData;
  etymology?: EtymologyData;
  word_family?: WordFamilyData | WordFamilyItem[];
  collocations?: Array<{ phrase: string; gloss_zh?: string }>;
  synonyms?: Array<{ term: string; nuance_zh?: string }>;
  [key: string]: unknown;
}

export type MarkScope = "global" | "book";

export interface Annotation {
  sync_scope: MarkScope;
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
  in_personal_review?: boolean;
  has_preset?: boolean;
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
  origin?: "external" | "user";
  state?: "active" | "edited" | "deleted";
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

export interface ReaderMeta {
  book: Book;
  legend_categories: LegendCategory[];
  content_fingerprint: string;
  pack_version: number;
  chapter_count: number;
  chapter_annotation_counts: Record<string, number>;
  entities_count: number;
  appreciation_count: number;
  book_notes_count: number;
  spine_to_chapter?: Record<string, number>;
  chapter_to_spine?: Record<string, number>;
}

export interface ChapterStudyPack {
  book_id: string;
  chapter_index: number;
  content_fingerprint: string;
  pack_version: number;
  annotations: Annotation[];
  links: LinkItem[];
  paragraph_notes: ParagraphNote[];
  book_notes: BookNote[];
}

export interface ReadingMark {
  id: string;
  exact: string;
  category_key: string;
  style: LegendStyle | null;
  level: number;
  personal: boolean;
  forms: string[];
}

export interface VocabHighlightsResponse {
  marks: ReadingMark[];
  version: string;
  terms: Record<string, number>;
  mastered_terms: string[];
}

export interface PresetVersion {
  source?: string;
  short_gloss?: string;
  note?: string;
  appreciation?: AppreciationData | null;
}

export interface PresetInfo {
  has_preset: boolean;
  source: string | null;
  preset: PresetVersion | null;
  latest_preset: PresetVersion | null;
  current?: PresetVersion;
  diff_fields: string[];
}

export interface SrsMigrationPreview {
  total_vocab_annotations: number;
  in_personal_review: number;
  untracked_external: number;
  preserved_history_count: number;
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

export interface ZhGlossItem {
  pos: string;
  gloss: string;
  sense_en?: string;
  source: string;
  is_machine_translation?: boolean;
}

export interface DictionarySentenceMatch {
  annotation_id: string;
  exact: string;
  category_key: string;
  short_gloss: string;
  note: string;
  has_chinese: boolean;
  source: string;
  state: string;
}

export interface DictionaryLookupRequest {
  term: string;
  target_lang?: string;
  modules?: string[];
  book_id?: string;
  chapter_index?: number;
  paragraph_id?: string;
  annotation_id?: string;
  context_sentence?: string;
  prefix?: string;
  suffix?: string;
}

export interface DictionaryResult {
  word: string;
  lemma?: string;
  phonetic: string;
  audio_url: string;
  meanings: Array<{
    partOfSpeech: string;
    definitions: Array<{ definition: string; example?: string }>;
  }>;
  zh_glosses?: ZhGlossItem[];
  sentence_match?: DictionarySentenceMatch | null;
  enclosing_phrase?: {
    annotation_id: string;
    exact: string;
    category_key: string;
    short_gloss: string;
    note?: string;
    has_chinese: boolean;
  } | null;
  inflection_note?: string;
  ai_explanation?: {
    gloss_zh: string;
    pos?: string;
    explanation_zh: string;
    source: string;
    is_ai: boolean;
  } | null;
  morphology?: MorphologyData | null;
  etymology?: EtymologyData | null;
  word_family?: WordFamilyData | null;
  mw_url: string;
  external_links?: Record<string, string>;
  provider_status?: Record<string, string>;
  skipped?: boolean;
  reason?: string;
  error_message?: string;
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
  dict_provider?: "auto" | "oxford" | "wiktionary" | "free_only" | "custom";
  oxford_app_id?: string;
  has_oxford_app_key?: boolean;
  oxford_app_key_masked?: string;
  dict_custom_api_url?: string;
  has_dict_custom_api_key?: boolean;
  dict_custom_api_key_masked?: string;
  match_word_forms?: boolean;
  dict_ai_fallback_enabled?: boolean;
  appreciation_labels?: string;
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
