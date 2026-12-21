import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Feather,
  GitBranch,
  History,
  Link2,
  MessageSquarePlus,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Undo2,
  Volume2,
  X,
} from "lucide-react";

import { MarkScopeSelect } from "./MarkScopeSelect";
import { api } from "../api/client";
import { selectVisibleAnnotations } from "../engine/readingDisplayRules";
import { buildPatchFromDraft, useReaderStore } from "../store/readerStore";
import { getMorandiColor } from "../themes/themes";
import type {
  Annotation,
  DictionaryResult,
  EtymologyData,
  LegendStyle,
  MorphologyData,
  PresetInfo,
  VocabItem,
  WordFamilyData,
  WordFamilyItem,
} from "../types/api";
import {
  getExternalDictionaryLinks,
  isLongSentenceTerm,
  lookupOnlineDictionary,
} from "../utils/dictionary";
import { copyTextToClipboard, formatGeminiPrompt, GEMINI_WEB_URL } from "../utils/geminiPrompt";
import {
  AnnotationStyleSwatch,
  FIXED_CATEGORY_STYLE_MAP,
  STYLE_LABELS_ZH,
  isFixedCategory,
  resolveAnnotationStyle,
} from "./AnnotationStyleSwatch";
import { MarkdownView } from "./MarkdownView";
import { PresetDiffModal } from "./PresetDiffModal";

interface InspectorPanelProps {
  onSpeakWord: (text: string, loop?: boolean) => void;
  onJumpToCfi: (cfi: string) => void;
  onJumpToLocation: (target: { cfi?: string | null; chapterIndex?: number; paragraphId?: string; exact?: string }) => void;
}

function normalizeWordFamilyData(raw: unknown): WordFamilyData | null {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const derivatives: WordFamilyItem[] = [];
    const related: WordFamilyItem[] = [];
    const synonyms: WordFamilyItem[] = [];
    for (const item of raw) {
      if (typeof item === "string") {
        if (item.trim()) related.push({ term: item.trim(), relation: "related" });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const term = String(obj.term || obj.word || "").trim();
      if (!term) continue;
      const entry: WordFamilyItem = {
        term,
        pos: obj.pos ? String(obj.pos) : undefined,
        gloss_zh: obj.gloss_zh ? String(obj.gloss_zh) : undefined,
        relation: obj.relation ? String(obj.relation) : undefined,
      };
      const rel = (entry.relation || "").toLowerCase();
      if (rel.includes("deriv") || rel.includes("派生")) derivatives.push(entry);
      else if (rel.includes("syn") || rel.includes("近义") || rel.includes("同义")) synonyms.push(entry);
      else related.push(entry);
    }
    const hasAny = derivatives.length > 0 || related.length > 0 || synonyms.length > 0;
    return { status: hasAny ? "ok" : "empty", derivatives, related, synonyms, source: hasAny ? "本书批注" : "" };
  }
  if (typeof raw === "object") {
    const obj = raw as Partial<WordFamilyData>;
    const derivatives = Array.isArray(obj.derivatives) ? obj.derivatives : [];
    const related = Array.isArray(obj.related) ? obj.related : [];
    const synonyms = Array.isArray(obj.synonyms) ? obj.synonyms : [];
    const hasAny = derivatives.length > 0 || related.length > 0 || synonyms.length > 0;
    return {
      status: obj.status || (hasAny ? "ok" : "empty"),
      derivatives,
      related,
      synonyms,
      source: obj.source,
      source_url: obj.source_url,
    };
  }
  return null;
}

function normalizeMorphData(raw: unknown): MorphologyData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<MorphologyData>;
  const parts = Array.isArray(obj.parts) ? obj.parts : [];
  const explanation = String(obj.explanation || "");
  return {
    ...obj,
    status: obj.status || (parts.length > 0 || explanation ? "ok" : "empty"),
    parts,
    explanation,
  };
}

function normalizeEtymData(raw: unknown): EtymologyData | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<EtymologyData>;
  const summary = String(obj.summary || "");
  return {
    ...obj,
    status: obj.status || (summary ? "ok" : "empty"),
    summary,
  };
}

const STYLE_OPTIONS: LegendStyle[] = [
  "underline",
  "dashed-underline",
  "double-underline",
  "dotted-underline",
  "squiggly",
  "highlight",
  "box",
];

const VOCAB_CATS = new Set(["vocab", "idiom", "nuance"]);
const SENTENCE_CATS = new Set(["syntax", "clause_box", "key_point"]);

function isAppreciationAnn(a: Annotation): boolean {
  return a.category_key === "rhetoric" || Boolean(a.extra_data?.appreciation);
}

type CardKind = "appreciation" | "long_sentence" | "phrase" | "word";

function detectCardKind(a: Annotation): CardKind {
  if (isAppreciationAnn(a)) return "appreciation";
  if (SENTENCE_CATS.has(a.category_key)) return "long_sentence";
  if (a.category_key === "idiom" || a.exact.trim().split(/\s+/).length >= 2) {
    if (!isLongSentenceTerm(a.exact)) return "phrase";
    return "long_sentence";
  }
  return "word";
}

export function InspectorPanel({ onSpeakWord, onJumpToCfi, onJumpToLocation }: InspectorPanelProps) {
  const activeBook = useReaderStore((s) => s.activeBook);
  const selected = useReaderStore((s) => s.selected);
  const setSelected = useReaderStore((s) => s.setSelected);
  const annotations = useReaderStore((s) => s.annotations);
  const links = useReaderStore((s) => s.links);
  const paragraphNotes = useReaderStore((s) => s.paragraphNotes);
  const legendCategories = useReaderStore((s) => s.legendCategories);
  const savedVocabMap = useReaderStore((s) => s.savedVocabMap);
  const masteredVocabSet = useReaderStore((s) => s.masteredVocabSet);
  const forcedHighlightIds = useReaderStore((s) => s.forcedHighlightIds);
  const mode = useReaderStore((s) => s.mode);
  const density = useReaderStore((s) => s.density);
  const hideMastered = useReaderStore((s) => s.hideMastered);
  const reduceRepeats = useReaderStore((s) => s.reduceRepeats);
  const preferIdiom = useReaderStore((s) => s.preferIdiom);
  const preferNuance = useReaderStore((s) => s.preferNuance);
  const keepPersonalMarks = useReaderStore((s) => s.keepPersonalMarks);
  const showCrossBookVocabInLight = useReaderStore((s) => s.showCrossBookVocabInLight);
  const theme = useReaderStore((s) => s.theme);
  const visibleParagraphIds = useReaderStore((s) => s.visibleParagraphIds);
  const currentChapterIndex = useReaderStore((s) => s.currentChapterIndex);
  const rightDrawerOpen = useReaderStore((s) => s.rightDrawerOpen);
  const rightDrawerWidth = useReaderStore((s) => s.rightDrawerWidth);
  const setRightDrawerOpen = useReaderStore((s) => s.setRightDrawerOpen);
  const setRightDrawerWidth = useReaderStore((s) => s.setRightDrawerWidth);
  const ttsLooping = useReaderStore((s) => s.ttsLooping);
  const geminiPromptTemplate = useReaderStore((s) => s.geminiPromptTemplate);
  const appreciationLabels = useReaderStore((s) => s.appreciationLabels);
  const unsavedDrafts = useReaderStore((s) => s.unsavedDrafts);
  const offlineConflicts = useReaderStore((s) => s.offlineConflicts);
  const queuedOfflineAnnIds = useReaderStore((s) => s.queuedOfflineAnnIds);
  const setUnsavedDraft = useReaderStore((s) => s.setUnsavedDraft);
  const clearUnsavedDraftFields = useReaderStore((s) => s.clearUnsavedDraftFields);
  const flushOfflineQueue = useReaderStore((s) => s.flushOfflineQueue);
  const setForcedHighlightIds = useReaderStore((s) => s.setForcedHighlightIds);
  const showToast = useReaderStore((s) => s.showToast);

  const updateAnnotation = useReaderStore((s) => s.updateAnnotation);
  const replaceAnnotationLocal = useReaderStore((s) => s.replaceAnnotationLocal);
  const deleteAnnotation = useReaderStore((s) => s.deleteAnnotation);
  const updateLink = useReaderStore((s) => s.updateLink);
  const deleteLink = useReaderStore((s) => s.deleteLink);
  const upsertParagraphNote = useReaderStore((s) => s.upsertParagraphNote);
  const updateParagraphNote = useReaderStore((s) => s.updateParagraphNote);
  const deleteParagraphNote = useReaderStore((s) => s.deleteParagraphNote);
  const openBook = useReaderStore((s) => s.openBook);
  const loadChapterPack = useReaderStore((s) => s.loadChapterPack);

  const ann =
    selected?.kind === "annotation"
      ? annotations.find((a) => a.id === selected.id) || null
      : null;
  const lnk =
    selected?.kind === "link" ? links.find((l) => l.id === selected.id) || null : null;
  const pnote =
    selected?.kind === "paragraph_note"
      ? paragraphNotes.find((p) => p.id === selected.id) || null
      : null;

  // Draft fields for unified click-to-edit + auto-save
  const [shortGloss, setShortGloss] = useState("");
  const [note, setNote] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState("");
  const [myExamples, setMyExamples] = useState<string[]>([]);
  const [newExample, setNewExample] = useState("");
  const [catKey, setCatKey] = useState("vocab");
  const [style, setStyle] = useState<LegendStyle>("underline");

  // Appreciation inline editing drafts
  const [craftTags, setCraftTags] = useState<string[]>([]);
  const [newCraftTag, setNewCraftTag] = useState("");
  const [addingCraftTag, setAddingCraftTag] = useState(false);
  const [plainRewrite, setPlainRewrite] = useState("");
  const [whyItWorks, setWhyItWorks] = useState("");
  const [takeaway, setTakeaway] = useState("");

  const [editingField, setEditingField] = useState<
    "gloss" | "note" | "plain_rewrite" | "why_it_works" | "takeaway" | null
  >(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "pending" | "error">("idle");
  const [undoInfo, setUndoInfo] = useState<{ annId: string; prev: Record<string, unknown> } | null>(null);

  // Related word-family in-book occurrence lookup
  const [wfTermLookup, setWfTermLookup] = useState<{ term: string; loading: boolean; hits: VocabItem[] } | null>(null);

  // Preset comparison modal
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [presetInfo, setPresetInfo] = useState<PresetInfo | null>(null);

  // Default-collapsed accordions & lazy online modules
  const [openAcc, setOpenAcc] = useState<Record<string, boolean>>({});
  const [occurrences, setOccurrences] = useState<VocabItem[] | null>(null);
  const [loadingOcc, setLoadingOcc] = useState(false);
  const [dictData, setDictData] = useState<DictionaryResult | null>(null);
  const [loadingModules, setLoadingModules] = useState<Record<string, boolean>>({});
  const [showMoreDicts, setShowMoreDicts] = useState(false);
  const [showAllChecklist, setShowAllChecklist] = useState(false);
  const [revealSentenceZh, setRevealSentenceZh] = useState(false);
  const [loadingAiExpl, setLoadingAiExpl] = useState(false);

  // Link & paragraph note drafts
  const [linkLabel, setLinkLabel] = useState("");
  const [linkStyle, setLinkStyle] = useState<"solid" | "dashed">("solid");
  const [linkNote, setLinkNote] = useState("");
  const [pnSummary, setPnSummary] = useState("");
  const [pnNote, setPnNote] = useState("");

  // Draggable width resizer & IME / async safety refs
  const [dragging, setDragging] = useState(false);
  const debounceTimerRef = useRef<number | null>(null);
  const composingRef = useRef(false);
  const dictSeqRef = useRef(0);
  const saveSeqRef = useRef(0);
  const activeAnnIdRef = useRef<string | null>(null);

  const cancelPendingDebounce = () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  useEffect(() => {
    cancelPendingDebounce();
    const newAnnId = ann?.id || null;
    activeAnnIdRef.current = newAnnId;
    dictSeqRef.current += 1;
    saveSeqRef.current += 1;

    setEditingField(null);
    setAddingCraftTag(false);
    setNewCraftTag("");
    setSaveState("idle");
    setOpenAcc({});
    setOccurrences(null);
    setWfTermLookup(null);
    setDictData(null);
    setLoadingModules({});
    setShowMoreDicts(false);
    setRevealSentenceZh(false);
    setPresetInfo(null);

    if (ann) {
      // Restore flat unsaved draft for this annotation ID (survives chapter switch/error/retry)
      const draft = useReaderStore.getState().unsavedDrafts[ann.id] || {};
      setShortGloss(draft.short_gloss ?? (ann.short_gloss || ""));
      setNote(draft.note ?? (ann.note || ""));
      setTags(draft.tags ?? (ann.tags || []));
      const exList = Array.isArray(ann.extra_data?.my_examples)
        ? (ann.extra_data.my_examples as string[])
        : [];
      setMyExamples(draft.my_examples ?? exList);
      setCatKey(ann.category_key);
      const cat = legendCategories.find((c) => c.category_key === ann.category_key);
      setStyle(resolveAnnotationStyle(ann.category_key, ann.style, cat?.style));

      const app = ann.extra_data?.appreciation;
      setCraftTags(draft.craft_tags ?? (app?.craft_tags || []));
      setPlainRewrite(draft.plain_rewrite ?? (app?.plain_rewrite || ""));
      setWhyItWorks(draft.why_it_works ?? (app?.why_it_works || ""));
      setTakeaway(draft.takeaway ?? (app?.takeaway || ""));
      if (Object.keys(draft).length > 0 || Boolean(useReaderStore.getState().queuedOfflineAnnIds[ann.id])) {
        const st = useReaderStore.getState();
        const conflictedNow = st.offlineConflicts.some((c) => c.mutation.targetId === ann.id);
        const queuedNow = Boolean(st.queuedOfflineAnnIds[ann.id]);
        setSaveState(queuedNow || conflictedNow || !navigator.onLine ? "pending" : "error");
      }

      // Lazy IPA/pos/en_def enrichment: uses is_auto_enrichment=true so state stays "active" (NEVER edited!)
      if (
        !ann.extra_data?.phonetic &&
        !isLongSentenceTerm(ann.exact) &&
        !ann.exact.includes(" ")
      ) {
        const mySeq = dictSeqRef.current;
        lookupOnlineDictionary({
          term: ann.exact,
          modules: ["zh", "en"],
          book_id: activeBook?.id,
          chapter_index: ann.chapter_index,
          paragraph_id: ann.paragraph_id,
          annotation_id: ann.id,
        }).then((dict) => {
          if (mySeq !== dictSeqRef.current || activeAnnIdRef.current !== ann.id) return;
          setDictData(dict);
          if (dict.phonetic || dict.meanings?.length) {
            const firstDef = dict.meanings?.[0]?.definitions?.[0]?.definition || "";
            const pos = dict.meanings?.[0]?.partOfSpeech || "";
            void updateAnnotation(ann.id, {
              is_auto_enrichment: true,
              extra_data: {
                phonetic: dict.phonetic || "",
                pos,
                lemma: dict.lemma || "",
                en_def: firstDef,
              },
            }).catch(() => undefined);
          }
        });
      }
    }
    if (lnk) {
      setLinkLabel(lnk.label || "");
      setLinkStyle(lnk.line_style || "solid");
      setLinkNote(lnk.note || "");
    }
    if (pnote) {
      setPnSummary(pnote.summary_zh || "");
      setPnNote(pnote.note || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ann?.id, lnk?.id, pnote?.id]);

  // Drag resize listener
  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e: MouseEvent) => {
      setRightDrawerWidth(window.innerWidth - e.clientX);
    };
    const handleUp = () => setDragging(false);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [dragging, setRightDrawerWidth]);

  // Auto-save helper using field-level merge_extra_data=true + flat draft persistence
  const saveAnnPatch = async (
    annId: string,
    patch: Partial<Annotation>,
    draftPatch?: import("../store/readerStore").AnnotationDraft
  ) => {
    cancelPendingDebounce();
    const seq = ++saveSeqRef.current;
    setSaveState("saving");
    if (draftPatch && Object.keys(draftPatch).length > 0) {
      setUnsavedDraft(annId, draftPatch);
    }
    try {
      await updateAnnotation(annId, { ...patch, merge_extra_data: true });
      if (draftPatch && Object.keys(draftPatch).length > 0) {
        clearUnsavedDraftFields(annId, draftPatch);
      }
      if (activeAnnIdRef.current === annId && seq === saveSeqRef.current) {
        const remaining = useReaderStore.getState().unsavedDrafts[annId];
        setSaveState(remaining && Object.keys(remaining).length > 0 ? "error" : "saved");
      }
    } catch {
      // The draft was stored before sending. A late failure must not put an old value back.
      if (activeAnnIdRef.current === annId && seq === saveSeqRef.current) {
        setSaveState(useReaderStore.getState().queuedOfflineAnnIds[annId] ? "pending" : "error");
      }
    }
  };

  const retryAllUnsavedDrafts = async (annId: string) => {
    if (useReaderStore.getState().queuedOfflineAnnIds[annId]) {
      await flushOfflineQueue();
      return;
    }
    const draft = useReaderStore.getState().unsavedDrafts[annId];
    if (!draft || Object.keys(draft).length === 0) return;
    const patch = buildPatchFromDraft(draft);
    await saveAnnPatch(annId, patch, draft);
  };

  const scheduleAnnSave = (
    annId: string,
    patch: Partial<Annotation>,
    draftPatch?: import("../store/readerStore").AnnotationDraft
  ) => {
    if (composingRef.current) return;
    cancelPendingDebounce();
    saveSeqRef.current += 1;
    if (draftPatch && Object.keys(draftPatch).length > 0) {
      setUnsavedDraft(annId, draftPatch);
    }
    setSaveState("saving");
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (!composingRef.current) {
        void saveAnnPatch(annId, patch, draftPatch);
      }
    }, 600);
  };

  const fetchDictModules = async (targetAnn: Annotation, mods: string[]) => {
    if (isLongSentenceTerm(targetAnn.exact)) return;
    const mySeq = dictSeqRef.current;
    const modFlags: Record<string, boolean> = {};
    mods.forEach((m) => (modFlags[m] = true));
    setLoadingModules((prev) => ({ ...prev, ...modFlags }));
    try {
      const res = await lookupOnlineDictionary({
        term: targetAnn.exact,
        modules: Array.from(new Set(["zh", "en", ...mods])),
        book_id: activeBook?.id,
        chapter_index: targetAnn.chapter_index,
        paragraph_id: targetAnn.paragraph_id,
        annotation_id: targetAnn.id,
        context_sentence: targetAnn.context_sentence,
      });
      if (mySeq === dictSeqRef.current && activeAnnIdRef.current === targetAnn.id) {
        setDictData((prev) => ({
          ...(prev || res),
          ...res,
          morphology: res.morphology ?? prev?.morphology,
          etymology: res.etymology ?? prev?.etymology,
          word_family: res.word_family ?? prev?.word_family,
          ai_explanation: res.ai_explanation ?? prev?.ai_explanation,
        }));
      }
    } finally {
      if (mySeq === dictSeqRef.current && activeAnnIdRef.current === targetAnn.id) {
        setLoadingModules((prev) => {
          const next = { ...prev };
          mods.forEach((m) => (next[m] = false));
          return next;
        });
      }
    }
  };

  const handleOpenPresetDiff = async () => {
    if (!ann) return;
    setPresetModalOpen(true);
    try {
      const info = await api.getAnnotationPreset(ann.id);
      setPresetInfo(info);
    } catch {
      setPresetInfo({ has_preset: false, source: null, preset: null, latest_preset: null, diff_fields: [] });
    }
  };

  const handleRestoreFields = async (fields: string[], useLatest = false) => {
    if (!ann) return;
    try {
      const res = await api.restoreAnnotationPreset(ann.id, { fields, use_latest: useLatest });
      replaceAnnotationLocal(res.annotation);
      setUndoInfo({ annId: ann.id, prev: res.previous_values });
      // Sync local drafts with restored values
      const app = res.annotation.extra_data?.appreciation;
      if (fields.includes("short_gloss")) setShortGloss(res.annotation.short_gloss || "");
      if (fields.includes("note")) setNote(res.annotation.note || "");
      if (fields.includes("craft_tags")) setCraftTags(app?.craft_tags || []);
      if (fields.includes("plain_rewrite")) setPlainRewrite(app?.plain_rewrite || "");
      if (fields.includes("why_it_works")) setWhyItWorks(app?.why_it_works || "");
      if (fields.includes("takeaway")) setTakeaway(app?.takeaway || "");
      setUnsavedDraft(ann.id, null);
      setSaveState("saved");
      setPresetModalOpen(false);
      showToast("已恢复预设内容，可点击「撤销」还原");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "暂无可恢复的预设");
    }
  };

  const handleUndoRestore = async () => {
    if (!undoInfo || !ann || undoInfo.annId !== ann.id) return;
    const prev = undoInfo.prev;
    const patch: Partial<Annotation> = {};
    const appPatch: Record<string, unknown> = {};
    if ("short_gloss" in prev) patch.short_gloss = String(prev.short_gloss || "");
    if ("note" in prev) patch.note = String(prev.note || "");
    for (const k of ["craft_tags", "plain_rewrite", "why_it_works", "takeaway"]) {
      if (k in prev) appPatch[k] = prev[k];
    }
    if (Object.keys(appPatch).length > 0) {
      patch.extra_data = { appreciation: appPatch };
    }
    await saveAnnPatch(ann.id, patch);
    if ("short_gloss" in prev) setShortGloss(String(prev.short_gloss || ""));
    if ("note" in prev) setNote(String(prev.note || ""));
    if ("craft_tags" in prev) setCraftTags((prev.craft_tags as string[]) || []);
    if ("plain_rewrite" in prev) setPlainRewrite(String(prev.plain_rewrite || ""));
    if ("why_it_works" in prev) setWhyItWorks(String(prev.why_it_works || ""));
    if ("takeaway" in prev) setTakeaway(String(prev.takeaway || ""));
    setUndoInfo(null);
    showToast("已撤销恢复");
  };

  // Word <-> Long Sentence / Appreciation overlap linkage
  const { enclosingLongAnns, containedChildAnns, siblingAnns } = useMemo(() => {
    if (!ann) {
      return { enclosingLongAnns: [], containedChildAnns: [], siblingAnns: [] };
    }
    const samePara = annotations.filter(
      (other) =>
        other.id !== ann.id &&
        other.chapter_index === ann.chapter_index &&
        other.paragraph_id === ann.paragraph_id
    );
    const annLower = ann.exact.toLowerCase();
    const enclosing = samePara.filter(
      (other) =>
        other.exact.length > ann.exact.length + 4 &&
        other.exact.toLowerCase().includes(annLower)
    );
    const contained = samePara.filter(
      (other) =>
        ann.exact.length > other.exact.length + 4 &&
        annLower.includes(other.exact.toLowerCase())
    );
    const siblings =
      enclosing.length > 0
        ? samePara.filter(
            (other) =>
              other.exact.length <= enclosing[0].exact.length &&
              enclosing[0].exact.toLowerCase().includes(other.exact.toLowerCase())
          )
        : [];
    return {
      enclosingLongAnns: enclosing,
      containedChildAnns: contained,
      siblingAnns: siblings,
    };
  }, [ann, annotations]);

  // Current page / chapter checklist with visible-vs-total count
  const checklist = useMemo(() => {
    const pidSet = new Set(visibleParagraphIds);
    const matchesView = (chIdx: number, pid: string) =>
      pidSet.size > 0 ? pidSet.has(pid) : chIdx === currentChapterIndex;

    const allPageAnns = annotations.filter((a) => matchesView(a.chapter_index, a.paragraph_id));
    const visResult = selectVisibleAnnotations(allPageAnns, {
      mode,
      density,
      hideMastered,
      reduceRepeats,
      preferIdiom,
      preferNuance,
      keepPersonalMarks,
      showCrossBookVocabInLight,
      legendCategories,
      learningTerms: savedVocabMap,
      masteredTerms: new Set(masteredVocabSet),
      forcedHighlightIds: new Set(forcedHighlightIds),
    });

    const displayed = showAllChecklist || mode === "intensive" ? allPageAnns : visResult.visible;
    const pageAppreciation = displayed.filter((a) => isAppreciationAnn(a));
    const pageVocab = displayed.filter(
      (a) => VOCAB_CATS.has(a.category_key) && !isAppreciationAnn(a)
    );
    const pageSyntax = displayed.filter(
      (a) => !VOCAB_CATS.has(a.category_key) && !isAppreciationAnn(a)
    );
    const pagePnotes = paragraphNotes.filter((p) => matchesView(p.chapter_index, p.paragraph_id));
    const pageLinks = links.filter(
      (l) => matchesView(l.from_chapter, l.from_pid) || matchesView(l.to_chapter, l.to_pid)
    );
    return {
      totalCount: allPageAnns.length,
      visibleCount: visResult.visible.length,
      hiddenCount: allPageAnns.length - visResult.visible.length,
      pageVocab,
      pageAppreciation,
      pageSyntax,
      pagePnotes,
      pageLinks,
    };
  }, [
    annotations,
    links,
    paragraphNotes,
    visibleParagraphIds,
    currentChapterIndex,
    mode,
    density,
    hideMastered,
    reduceRepeats,
    preferIdiom,
    preferNuance,
    keepPersonalMarks,
    showCrossBookVocabInLight,
    legendCategories,
    savedVocabMap,
    masteredVocabSet,
    forcedHighlightIds,
    showAllChecklist,
  ]);

  const toggleAccordion = (key: string) => {
    const next = !openAcc[key];
    setOpenAcc((prev) => ({ ...prev, [key]: next }));
    if (key === "occurrences" && next && ann && occurrences === null && !loadingOcc) {
      setLoadingOcc(true);
      api
        .getTermOccurrences(ann.exact)
        .then(setOccurrences)
        .catch(() => setOccurrences([]))
        .finally(() => setLoadingOcc(false));
    }
    if (ann && next && ["morphology", "etymology", "word_family", "other_meanings"].includes(key)) {
      const apiMod = key === "other_meanings" ? "zh" : key;
      const alreadyLoaded =
        (key === "morphology" && (ann.extra_data?.morphology || dictData?.morphology)) ||
        (key === "etymology" && (ann.extra_data?.etymology || dictData?.etymology)) ||
        (key === "word_family" && (ann.extra_data?.word_family || dictData?.word_family)) ||
        (key === "other_meanings" && dictData?.zh_glosses?.length);
      if (!alreadyLoaded) {
        void fetchDictModules(ann, [apiMod]);
      }
    }
  };

  const handleCopyGemini = async () => {
    if (!ann) return;
    const prompt = formatGeminiPrompt({
      template: geminiPromptTemplate,
      selection: ann.exact,
      context: ann.context_sentence || `${ann.prefix}${ann.exact}${ann.suffix}`,
      bookTitle: activeBook?.title,
    });
    const ok = await copyTextToClipboard(prompt);
    showToast(ok ? "已复制 Gemini 精读 Prompt，粘贴到 Gemini 后可将 Markdown 解析直接贴入笔记" : "复制失败");
  };

  const activeAnnDraft = ann ? unsavedDrafts[ann.id] : undefined;
  const hasUnsavedDraft = Boolean(activeAnnDraft && Object.keys(activeAnnDraft).length > 0);
  const isConflicted = Boolean(ann && offlineConflicts.some((c) => c.mutation.targetId === ann.id));
  const isQueuedOffline = Boolean(ann && queuedOfflineAnnIds[ann.id]);

  // Keep open card fields & status badge synchronized when offline queue finishes or conflict resolves
  // MUST run before any early return to preserve React hook ordering.
  useEffect(() => {
    if (!ann) return;
    const draft = activeAnnDraft || {};
    const app = ann.extra_data?.appreciation;
    const exList = Array.isArray(ann.extra_data?.my_examples)
      ? (ann.extra_data.my_examples as string[])
      : [];

    if (editingField !== "gloss") {
      setShortGloss(draft.short_gloss ?? (ann.short_gloss || ""));
    }
    if (editingField !== "note") {
      setNote(draft.note ?? (ann.note || ""));
    }
    setTags(draft.tags ?? (ann.tags || []));
    setMyExamples(draft.my_examples ?? exList);
    setCraftTags(draft.craft_tags ?? (app?.craft_tags || []));
    if (editingField !== "plain_rewrite") {
      setPlainRewrite(draft.plain_rewrite ?? (app?.plain_rewrite || ""));
    }
    if (editingField !== "why_it_works") {
      setWhyItWorks(draft.why_it_works ?? (app?.why_it_works || ""));
    }
    if (editingField !== "takeaway") {
      setTakeaway(draft.takeaway ?? (app?.takeaway || ""));
    }

    if (!hasUnsavedDraft && !isQueuedOffline && !isConflicted && (saveState === "pending" || saveState === "error")) {
      setSaveState("saved");
    } else if ((hasUnsavedDraft || isQueuedOffline || isConflicted) && (saveState === "idle" || saveState === "saved")) {
      setSaveState(isQueuedOffline || isConflicted || !navigator.onLine ? "pending" : "error");
    }
  }, [ann, activeAnnDraft, editingField, hasUnsavedDraft, isQueuedOffline, isConflicted, saveState]);

  if (!rightDrawerOpen) return null;

  const isMobileOpen = Boolean(ann || lnk || pnote || rightDrawerOpen);
  const cardKind: CardKind = ann ? detectCardKind(ann) : "word";
  const showDictArea = Boolean(ann && (cardKind === "word" || cardKind === "phrase") && !isLongSentenceTerm(ann.exact));
  const extLinks = showDictArea && ann
    ? dictData?.external_links && Object.keys(dictData.external_links).length
      ? dictData.external_links
      : getExternalDictionaryLinks(ann.exact)
    : {};
  const morphData = normalizeMorphData(ann?.extra_data?.morphology) || normalizeMorphData(dictData?.morphology);
  const etymData = normalizeEtymData(ann?.extra_data?.etymology) || normalizeEtymData(dictData?.etymology);
  const wfData = normalizeWordFamilyData(ann?.extra_data?.word_family) || normalizeWordFamilyData(dictData?.word_family);

  const handleLookupWfTerm = async (term: string) => {
    setWfTermLookup({ term, loading: true, hits: [] });
    try {
      const hits = await api.getTermOccurrences(term);
      setWfTermLookup({ term, loading: false, hits });
    } catch {
      setWfTermLookup({ term, loading: false, hits: [] });
    }
  };

  const isMastered = (ann?.mastery_level ?? 0) >= 3;
  const inReview = Boolean(ann?.in_personal_review);

  const renderAppreciationBlock = () => {
    if (!ann) return null;
    if (cardKind !== "appreciation" && !ann.extra_data?.appreciation) return null;

    return (
      <div className="appreciation-card">
        <div className="appreciation-header">
          <div className="inspector-section-header">
            <span className="appreciation-title">
              <Sparkles size={13} strokeWidth={1.75} /> {appreciationLabels.section_title}
            </span>
            <button
              type="button"
              className="pill-btn sm ghost"
              onClick={() => setEditingField(editingField === "why_it_works" ? null : "why_it_works")}
            >
              <Pencil size={11} /> 编辑
            </button>
          </div>

          {/* Inline craft tags add/remove */}
          <div className="craft-tags-row">
            {craftTags.map((t) => (
              <span key={t} className="craft-tag-chip editable">
                {t}
                <button
                  type="button"
                  aria-label={`移除技法 ${t}`}
                  onClick={() => {
                    const next = craftTags.filter((x) => x !== t);
                    setCraftTags(next);
                    void saveAnnPatch(ann.id, { extra_data: { appreciation: { craft_tags: next } } }, { craft_tags: next });
                  }}
                >
                  <X size={10} />
                </button>
              </span>
            ))}
            {addingCraftTag ? (
              <input
                autoFocus
                className="tag-input-inline"
                placeholder="输入技法 回车"
                value={newCraftTag}
                onChange={(e) => setNewCraftTag(e.target.value)}
                onBlur={() => setAddingCraftTag(false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newCraftTag.trim()) {
                    e.preventDefault();
                    const clean = newCraftTag.trim();
                    if (!craftTags.includes(clean)) {
                      const next = [...craftTags, clean];
                      setCraftTags(next);
                      void saveAnnPatch(ann.id, { extra_data: { appreciation: { craft_tags: next } } }, { craft_tags: next });
                    }
                    setNewCraftTag("");
                    setAddingCraftTag(false);
                  } else if (e.key === "Escape") {
                    setAddingCraftTag(false);
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="craft-tag-add-btn"
                onClick={() => setAddingCraftTag(true)}
              >
                <Plus size={10} /> 添加技法
              </button>
            )}
          </div>
        </div>

        {/* Plain rewrite (editable) vs Original sentence (strictly read-only to preserve anchor) */}
        <div className="craft-compare-box">
          <div className="craft-compare-row craft-compare-plain">
            <div className="inspector-section-header">
              <span className="craft-compare-label">{appreciationLabels.plain_rewrite}</span>
              <button
                type="button"
                className="inline-edit-trigger"
                onClick={() => setEditingField(editingField === "plain_rewrite" ? null : "plain_rewrite")}
              >
                编辑
              </button>
            </div>
            {editingField === "plain_rewrite" ? (
              <textarea
                autoFocus
                className="textarea-ctrl"
                rows={2}
                value={plainRewrite}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={(e) => {
                  composingRef.current = false;
                  const v = e.currentTarget.value;
                  setPlainRewrite(v);
                  scheduleAnnSave(ann.id, { extra_data: { appreciation: { plain_rewrite: v } } }, { plain_rewrite: v });
                }}
                onChange={(e) => {
                  const v = e.target.value;
                  setPlainRewrite(v);
                  scheduleAnnSave(ann.id, { extra_data: { appreciation: { plain_rewrite: v } } }, { plain_rewrite: v });
                }}
                onBlur={() => {
                  cancelPendingDebounce();
                  setEditingField(null);
                  void saveAnnPatch(ann.id, { extra_data: { appreciation: { plain_rewrite: plainRewrite } } }, { plain_rewrite: plainRewrite });
                }}
              />
            ) : (
              <div
                className="craft-compare-text editable-surface"
                onClick={() => setEditingField("plain_rewrite")}
                title="点击原位编辑平淡写法对比"
              >
                {plainRewrite || <span className="editable-placeholder">点击补充平淡写法对比…</span>}
              </div>
            )}
          </div>

          <div className="craft-compare-row craft-compare-original">
            <div className="inspector-section-header">
              <span className="craft-compare-label">{appreciationLabels.original_sentence}</span>
              <span className="readonly-badge">只读</span>
            </div>
            <span className="craft-compare-text">{ann.exact}</span>
          </div>
        </div>

        {/* Why it works (inline Markdown editor) */}
        <div className="craft-why">
          <div className="editable-block-header">
            <span>{appreciationLabels.why_it_works}</span>
            {editingField === "why_it_works" ? (
              <button
                type="button"
                className="pill-btn sm"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  cancelPendingDebounce();
                  setEditingField(null);
                  void saveAnnPatch(ann.id, { extra_data: { appreciation: { why_it_works: whyItWorks } } }, { why_it_works: whyItWorks });
                }}
              >
                完成
              </button>
            ) : (
              <button
                type="button"
                className="inline-edit-trigger"
                onClick={() => setEditingField("why_it_works")}
              >
                编辑
              </button>
            )}
          </div>
          {editingField === "why_it_works" ? (
            <textarea
              autoFocus
              className="textarea-ctrl"
              rows={4}
              placeholder="拆解作者用词、修辞、节奏或心理笔触（支持 Markdown）…"
              value={whyItWorks}
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                const v = e.currentTarget.value;
                setWhyItWorks(v);
                scheduleAnnSave(ann.id, { extra_data: { appreciation: { why_it_works: v } } }, { why_it_works: v });
              }}
              onChange={(e) => {
                const v = e.target.value;
                setWhyItWorks(v);
                scheduleAnnSave(ann.id, { extra_data: { appreciation: { why_it_works: v } } }, { why_it_works: v });
              }}
              onBlur={() => {
                cancelPendingDebounce();
                setEditingField(null);
                void saveAnnPatch(ann.id, { extra_data: { appreciation: { why_it_works: whyItWorks } } }, { why_it_works: whyItWorks });
              }}
            />
          ) : (
            <div
              className="editable-surface"
              onClick={() => setEditingField("why_it_works")}
              title={`点击原位编辑「${appreciationLabels.why_it_works}」`}
            >
              <MarkdownView
                content={whyItWorks}
                emptyPlaceholder={`点击补充「${appreciationLabels.why_it_works}」…`}
              />
            </div>
          )}
        </div>

        {/* Takeaway (inline edit) */}
        <div className="craft-takeaway-wrap">
          <div className="editable-block-header">
            <span className="field-inline">
              <Feather size={12} strokeWidth={1.75} /> {appreciationLabels.takeaway}
            </span>
            <button
              type="button"
              className="inline-edit-trigger"
              onClick={() => setEditingField(editingField === "takeaway" ? null : "takeaway")}
            >
              编辑
            </button>
          </div>
          {editingField === "takeaway" ? (
            <input
              autoFocus
              className="input-ctrl"
              value={takeaway}
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={(e) => {
                composingRef.current = false;
                const v = e.currentTarget.value;
                setTakeaway(v);
                scheduleAnnSave(ann.id, { extra_data: { appreciation: { takeaway: v } } }, { takeaway: v });
              }}
              onChange={(e) => {
                const v = e.target.value;
                setTakeaway(v);
                scheduleAnnSave(ann.id, { extra_data: { appreciation: { takeaway: v } } }, { takeaway: v });
              }}
              onBlur={() => {
                cancelPendingDebounce();
                setEditingField(null);
                void saveAnnPatch(ann.id, { extra_data: { appreciation: { takeaway } } }, { takeaway });
              }}
            />
          ) : (
            <div
              className="craft-takeaway editable-surface"
              onClick={() => setEditingField("takeaway")}
              title="点击编辑可借鉴笔法"
            >
              {takeaway || <span className="editable-placeholder">点击补充可借鉴笔法…</span>}
            </div>
          )}
        </div>

        {/* Preset compare, restore, undo bar */}
        <div className="appreciation-footer">
          <div className="field-inline">
            <button type="button" className="pill-btn sm ghost" onClick={() => void handleOpenPresetDiff()}>
              <History size={11} /> 查看预设
            </button>
            <button
              type="button"
              className="pill-btn sm ghost"
              onClick={() => void handleRestoreFields(["why_it_works"], false)}
            >
              <RotateCcw size={11} /> 恢复拆解
            </button>
            {undoInfo && undoInfo.annId === ann.id && (
              <button type="button" className="pill-btn sm ghost" onClick={() => void handleUndoRestore()}>
                <Undo2 size={11} /> 撤销
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      <div
        className={`inspector-resizer ${dragging ? "dragging" : ""}`}
        onMouseDown={() => setDragging(true)}
        title="拖动调整右侧工作台宽度"
      />
      <aside
        className={`inspector-pane ${isMobileOpen ? "mobile-open" : ""}`}
        style={{ width: rightDrawerWidth }}
        aria-label="精读工作台"
      >
        <div
          className="drawer-handle-bar"
          onClick={() => {
            setSelected(null);
            setRightDrawerOpen(false);
          }}
          title="收起工作台"
        >
          <span className="drawer-handle" />
        </div>

        {/* Unselected state: Current Page Checklist with visible-vs-total count */}
        {!ann && !lnk && !pnote && (
          <>
            <div className="inspector-section-header">
              <div>
                <strong>当前页精读清单</strong>
                {mode !== "intensive" && checklist.totalCount > 0 && (
                  <div className="muted-text">
                    本页共 {checklist.totalCount} 条 · 正文提示 {checklist.visibleCount} 条
                  </div>
                )}
              </div>
              <div className="field-inline">
                {mode !== "intensive" && checklist.hiddenCount > 0 && (
                  <button
                    type="button"
                    className={`pill-btn sm ${showAllChecklist ? "primary" : ""}`}
                    onClick={() => setShowAllChecklist((v) => !v)}
                  >
                    {showAllChecklist ? "仅看提示" : "查看全部"}
                  </button>
                )}
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={async () => {
                    const targetPid =
                      visibleParagraphIds[0] || `c${String(currentChapterIndex + 1).padStart(2, "0")}-p001`;
                    const saved = await upsertParagraphNote({
                      chapter_index: currentChapterIndex,
                      paragraph_id: targetPid,
                      summary_zh: "",
                      note: "",
                    });
                    setSelected({
                      kind: "paragraph_note",
                      id: saved.id,
                      paragraphId: saved.paragraph_id,
                      chapterIndex: saved.chapter_index,
                    });
                  }}
                >
                  <MessageSquarePlus size={12} /> 段批注
                </button>
              </div>
            </div>

            {checklist.pageVocab.length === 0 &&
            checklist.pageAppreciation.length === 0 &&
            checklist.pageSyntax.length === 0 &&
            checklist.pagePnotes.length === 0 &&
            checklist.pageLinks.length === 0 ? (
              <div className="panel-card">
                <p className="muted-text">
                  {checklist.totalCount > 0
                    ? `当前模式已隐藏 ${checklist.totalCount} 条自动提示，点击右上「查看全部」仍可查阅。`
                    : "当前页暂无标注。划选正文任意英文词句，即可在线查词、添加词汇/长难句/佳句赏析、写段落批注或一键复制给 Gemini 精读。"}
                </p>
              </div>
            ) : (
              <>
                {checklist.pageAppreciation.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      佳句赏析 ({checklist.pageAppreciation.length})
                    </div>
                    {checklist.pageAppreciation.map((item) => {
                      const cTags = item.extra_data?.appreciation?.craft_tags || [];
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="checklist-item appreciation-item"
                          onClick={() => {
                            setForcedHighlightIds([item.id]);
                            setSelected({ kind: "annotation", id: item.id });
                            if (item.cfi) onJumpToCfi(item.cfi);
                          }}
                        >
                          <div className="checklist-item-top">
                            <span className="checklist-item-term">
                              {item.exact.slice(0, 44)}
                              {item.exact.length > 44 ? "…" : ""}
                            </span>
                            <span className="checklist-item-pid">{item.paragraph_id}</span>
                          </div>
                          {cTags.length > 0 && (
                            <div className="craft-tags-row">
                              {cTags.slice(0, 3).map((t) => (
                                <span key={t} className="craft-tag-chip">{t}</span>
                              ))}
                            </div>
                          )}
                          <div className="checklist-item-sub">{item.short_gloss || item.note}</div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {checklist.pageVocab.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      词汇与搭配 ({checklist.pageVocab.length})
                    </div>
                    {checklist.pageVocab.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setForcedHighlightIds([item.id]);
                          setSelected({ kind: "annotation", id: item.id });
                          if (item.cfi) onJumpToCfi(item.cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">{item.exact}</span>
                          <span className="checklist-item-pid">{item.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">
                          {item.short_gloss || item.note || "点击编辑释义"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pageSyntax.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      长难句与伏笔 ({checklist.pageSyntax.length})
                    </div>
                    {checklist.pageSyntax.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setForcedHighlightIds([item.id]);
                          setSelected({ kind: "annotation", id: item.id });
                          if (item.cfi) onJumpToCfi(item.cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">
                            {item.exact.slice(0, 44)}
                            {item.exact.length > 44 ? "…" : ""}
                          </span>
                          <span className="checklist-item-pid">{item.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">{item.short_gloss || item.note}</div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pagePnotes.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      段落批注 ({checklist.pagePnotes.length})
                    </div>
                    {checklist.pagePnotes.map((pn) => (
                      <button
                        key={pn.id}
                        type="button"
                        className="checklist-item"
                        onClick={() =>
                          setSelected({
                            kind: "paragraph_note",
                            id: pn.id,
                            paragraphId: pn.paragraph_id,
                            chapterIndex: pn.chapter_index,
                          })
                        }
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">段落 {pn.paragraph_id}</span>
                        </div>
                        <div className="checklist-item-sub">
                          {pn.summary_zh || pn.note || "点击编辑段落批注"}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {checklist.pageLinks.length > 0 && (
                  <div className="field-group">
                    <div className="inspector-group-title">
                      语义连线 ({checklist.pageLinks.length})
                    </div>
                    {checklist.pageLinks.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        className="checklist-item"
                        onClick={() => {
                          setSelected({ kind: "link", id: l.id });
                          if (l.from_cfi) onJumpToCfi(l.from_cfi);
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="checklist-item-term">{l.label}</span>
                        </div>
                        <div className="checklist-item-sub">{l.note}</div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* Selected Annotation: Content-Aware Editorial Card */}
        {ann && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button
                type="button"
                className="pill-btn sm ghost"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={12} /> 本页清单
              </button>
              <div className="field-inline">
                {!isConflicted && hasUnsavedDraft && (saveState === "error" || saveState === "pending") && (
                  <button
                    type="button"
                    className="pill-btn sm danger-outline"
                    onClick={() => void retryAllUnsavedDrafts(ann.id)}
                  >
                    {saveState === "pending" ? "待同步·重试" : "保存失败·重试"}
                  </button>
                )}
                <span
                  className={`save-status-pill ${
                    isConflicted || saveState === "error" || saveState === "pending"
                      ? "error"
                      : saveState === "saved"
                      ? "saved"
                      : ""
                  }`}
                >
                  {isConflicted
                    ? "同步冲突"
                    : saveState === "saving"
                    ? "保存中…"
                    : saveState === "saved"
                    ? "已保存"
                    : saveState === "pending"
                    ? "待同步"
                    : saveState === "error"
                    ? "未保存"
                    : ann.paragraph_id}
                </span>
              </div>
            </div>

            <div className="editorial-header">
              <div>
                <div className="editorial-term">{ann.exact}</div>
                {(ann.extra_data?.phonetic || ann.extra_data?.pos || dictData?.phonetic) && (
                  <div className="editorial-phonetic">
                    {[
                      ann.extra_data?.pos,
                      ann.extra_data?.phonetic || dictData?.phonetic,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
                {dictData?.inflection_note && (
                  <div className="muted-text">{dictData.inflection_note}</div>
                )}
                {(() => {
                  const activeCat = legendCategories.find((c) => c.category_key === catKey);
                  const activeStyle = resolveAnnotationStyle(catKey, style, activeCat?.style);
                  const activeColor = getMorandiColor(theme, catKey, activeCat?.color);
                  return (
                    <div className="editorial-category-meta">
                      <AnnotationStyleSwatch style={activeStyle} color={activeColor} />
                      <span>
                        {activeCat?.label || catKey} · {STYLE_LABELS_ZH[activeStyle]}
                      </span>
                    </div>
                  );
                })()}
              </div>

              <div className="editorial-toolbar">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onSpeakWord(ann.exact, false)}
                  title="美音点读"
                  aria-label="美音点读"
                >
                  <Volume2 size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${ttsLooping ? "active" : ""}`}
                  onClick={() => onSpeakWord(ann.exact, !ttsLooping)}
                  title="单句/词句循环"
                  aria-label="单句循环"
                >
                  <Repeat size={15} />
                </button>
                <button
                  type="button"
                  className={`icon-btn ${ann.starred ? "starred" : ""}`}
                  onClick={() => void saveAnnPatch(ann.id, { starred: !ann.starred })}
                  title="星标收藏 (S)"
                  aria-label="星标收藏"
                >
                  <Star size={15} fill={ann.starred ? "currentColor" : "none"} />
                </button>
              </div>
            </div>

            <div className="field-inline">
              <MarkScopeSelect value={ann.sync_scope} onChange={(sync_scope) => void saveAnnPatch(ann.id, { sync_scope })} />
              {ann.origin === "external" && !ann.starred && !inReview && (
                <button type="button" className="pill-btn sm" onClick={() => void saveAnnPatch(ann.id, { starred: true })}>
                  <Star size={12} /> 星标并同步
                </button>
              )}
              {(ann.origin === "user" || ann.starred || VOCAB_CATS.has(catKey)) && (
                <button
                  type="button"
                  className={`pill-btn sm ${isMastered ? "primary" : ""}`}
                  onClick={() => void saveAnnPatch(ann.id, { mastery_level: isMastered ? 1 : 3 })}
                >
                  <Check size={12} /> {isMastered ? "恢复学习" : "标为已掌握"}
                </button>
              )}
              {VOCAB_CATS.has(catKey) && (
                <button
                  type="button"
                  className={`pill-btn sm ${inReview ? "active" : ""}`}
                  onClick={() => void saveAnnPatch(ann.id, { in_personal_review: !inReview })}
                >
                  <BookmarkPlus size={12} /> {inReview ? "移出复习" : "加入复习"}
                </button>
              )}
            </div>

            {/* Overlap Switcher (这个词 | 整句 | 赏析) */}
            {(enclosingLongAnns.length > 0 || containedChildAnns.length > 0) && (
              <div className="overlap-banner">
                {enclosingLongAnns.length > 0 && (
                  <>
                    <div className="overlap-label">
                      <Link2 size={12} /> 所属句子 / 赏析
                    </div>
                    <div className="overlap-chips">
                      <span className="term-chip active">这个词</span>
                      {enclosingLongAnns.map((parent) => (
                        <button
                          key={parent.id}
                          type="button"
                          className="term-chip"
                          onClick={() => setSelected({ kind: "annotation", id: parent.id })}
                        >
                          {isAppreciationAnn(parent) ? "赏析" : "整句"} · {parent.exact.slice(0, 18)}…
                        </button>
                      ))}
                    </div>
                    {siblingAnns.length > 0 && (
                      <div className="overlap-chips">
                        <span className="muted-text">同句标注：</span>
                        {siblingAnns.map((sib) => (
                          <button
                            key={sib.id}
                            type="button"
                            className="term-chip"
                            onClick={() => setSelected({ kind: "annotation", id: sib.id })}
                          >
                            {sib.exact}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {containedChildAnns.length > 0 && (
                  <>
                    <div className="overlap-label">
                      <Link2 size={12} /> 句内词条 ({containedChildAnns.length})
                    </div>
                    <div className="overlap-chips">
                      {containedChildAnns.map((child) => (
                        <button
                          key={child.id}
                          type="button"
                          className="term-chip"
                          onClick={() => setSelected({ kind: "annotation", id: child.id })}
                        >
                          {child.exact}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Literary Appreciation Inline Editable Card */}
            {renderAppreciationBlock()}

            {/* Unified Short Gloss (Display + Click-to-edit) */}
            <div className="editable-block">
              <div className="editable-block-header">
                <span>{cardKind === "long_sentence" ? "主干 / 句法要点" : "本句中文释义"}</span>
                <span className="source-pill">
                  {ann.origin === "user" || ann.state === "edited" ? "个人修改" : "本书批注"}
                </span>
              </div>
              {editingField === "gloss" ? (
                <input
                  autoFocus
                  className="input-ctrl"
                  value={shortGloss}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={(e) => {
                    composingRef.current = false;
                    const v = e.currentTarget.value;
                    setShortGloss(v);
                    scheduleAnnSave(ann.id, { short_gloss: v }, { short_gloss: v });
                  }}
                  onChange={(e) => {
                    const v = e.target.value;
                    setShortGloss(v);
                    scheduleAnnSave(ann.id, { short_gloss: v }, { short_gloss: v });
                  }}
                  onBlur={() => {
                    cancelPendingDebounce();
                    setEditingField(null);
                    void saveAnnPatch(ann.id, { short_gloss: shortGloss }, { short_gloss: shortGloss });
                  }}
                />
              ) : (
                <div
                  className="editable-surface"
                  onClick={() => setEditingField("gloss")}
                  title="点击直接编辑简明释义"
                >
                  {shortGloss || <span className="editable-placeholder">点击补充本句中文释义…</span>}
                </div>
              )}
              {showDictArea && ann.extra_data?.en_def && (
                <div className="muted-text en-def-sub">{ann.extra_data.en_def}</div>
              )}
            </div>

            {/* Unified Markdown Note */}
            <div className="editable-block">
              <div className="editable-block-header">
                <span>语境精读笔记（支持 Markdown）</span>
                {editingField === "note" && (
                  <button
                    type="button"
                    className="pill-btn sm"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      cancelPendingDebounce();
                      setEditingField(null);
                      void saveAnnPatch(ann.id, { note }, { note });
                    }}
                  >
                    完成
                  </button>
                )}
              </div>
              {editingField === "note" ? (
                <textarea
                  autoFocus
                  className="textarea-ctrl"
                  rows={6}
                  placeholder="可直接粘贴 Gemini 返回的 Markdown 解析…"
                  value={note}
                  onCompositionStart={() => { composingRef.current = true; }}
                  onCompositionEnd={(e) => {
                    composingRef.current = false;
                    const v = e.currentTarget.value;
                    setNote(v);
                    scheduleAnnSave(ann.id, { note: v }, { note: v });
                  }}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNote(v);
                    scheduleAnnSave(ann.id, { note: v }, { note: v });
                  }}
                  onBlur={() => {
                    cancelPendingDebounce();
                    setEditingField(null);
                    void saveAnnPatch(ann.id, { note }, { note });
                  }}
                />
              ) : (
                <div
                  className="editable-surface"
                  onClick={() => setEditingField("note")}
                  title="点击编辑 Markdown 笔记"
                >
                  <MarkdownView
                    content={note}
                    emptyPlaceholder="点击记录语境解析，或粘贴 Gemini 的 Markdown 精读回答…"
                  />
                </div>
              )}
            </div>

            {/* Long sentence reference translation (default hidden, click to reveal) */}
            {cardKind === "long_sentence" && ann.sentence_zh && (
              <div className="accordion-item">
                <button
                  type="button"
                  className="accordion-trigger"
                  onClick={() => setRevealSentenceZh((v) => !v)}
                >
                  <span>{revealSentenceZh ? "参考译文（点击隐藏）" : "参考译文（默认隐藏，点击显示）"}</span>
                  {revealSentenceZh ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {revealSentenceZh && (
                  <div className="accordion-content">
                    <div className="muted-text">{ann.sentence_zh}</div>
                  </div>
                )}
              </div>
            )}

            {/* External Action Row: Multi-dictionary bar ONLY for words/phrases (never sentences) */}
            <div className="field-inline">
              <button
                type="button"
                className="pill-btn sm primary"
                onClick={() => void handleCopyGemini()}
                title="复制 Prompt 模板 + 选中片段 + 段落上下文"
              >
                <Copy size={12} /> 复制给 Gemini
              </button>
              <a
                className="pill-btn sm"
                href={GEMINI_WEB_URL}
                target="_blank"
                rel="noopener noreferrer"
                title="前往 Gemini 网页版粘贴"
              >
                Gemini <ExternalLink size={11} />
              </a>
              {showDictArea && (
                <button
                  type="button"
                  className="pill-btn sm"
                  disabled={loadingAiExpl}
                  onClick={async () => {
                    setLoadingAiExpl(true);
                    try {
                      await fetchDictModules(ann, ["ai_context"]);
                    } finally {
                      setLoadingAiExpl(false);
                    }
                  }}
                  title="主动向已配置的 AI 请求语境解释（将发送本词与当前所在句）"
                >
                  <Sparkles size={11} /> {loadingAiExpl ? "解析中…" : "AI 解释"}
                </button>
              )}
            </div>

            {dictData?.ai_explanation && (
              <div className="ai-expl-box">
                <div className="inspector-section-header">
                  <strong>{dictData.ai_explanation.gloss_zh}</strong>
                  <span className="source-pill ai">AI 解释（非词典原文）</span>
                </div>
                <div className="muted-text">{dictData.ai_explanation.explanation_zh}</div>
              </div>
            )}

            {showDictArea && Object.keys(extLinks).length > 0 && (
              <div className="dict-links-row">
                {extLinks.oxford && (
                  <a className="dict-link-chip" href={extLinks.oxford} target="_blank" rel="noopener noreferrer">
                    牛津 <ExternalLink size={10} />
                  </a>
                )}
                {extLinks.collins && (
                  <a className="dict-link-chip" href={extLinks.collins} target="_blank" rel="noopener noreferrer">
                    柯林斯 <ExternalLink size={10} />
                  </a>
                )}
                {extLinks.cambridge && (
                  <a className="dict-link-chip" href={extLinks.cambridge} target="_blank" rel="noopener noreferrer">
                    剑桥 <ExternalLink size={10} />
                  </a>
                )}
                {extLinks.merriam_webster && (
                  <a className="dict-link-chip" href={extLinks.merriam_webster} target="_blank" rel="noopener noreferrer">
                    韦氏 <ExternalLink size={10} />
                  </a>
                )}
                <button
                  type="button"
                  className="dict-link-chip"
                  onClick={() => setShowMoreDicts((v) => !v)}
                >
                  {showMoreDicts ? "收起" : "更多"}
                </button>
                {showMoreDicts && extLinks.longman && (
                  <a className="dict-link-chip" href={extLinks.longman} target="_blank" rel="noopener noreferrer">
                    朗文 <ExternalLink size={10} />
                  </a>
                )}
                {showMoreDicts && extLinks.etymonline && (
                  <a className="dict-link-chip" href={extLinks.etymonline} target="_blank" rel="noopener noreferrer">
                    Etymonline <ExternalLink size={10} />
                  </a>
                )}
              </div>
            )}

            {/* Custom Tags */}
            <div className="tags-row">
              <Tag size={12} />
              {tags.map((t) => (
                <span key={t} className="tag-pill">
                  #{t.replace(/^#/, "")}
                  <button
                    type="button"
                    aria-label={`移除标签 ${t}`}
                    onClick={() => {
                      const next = tags.filter((x) => x !== t);
                      setTags(next);
                      void saveAnnPatch(ann.id, { tags: next });
                    }}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <input
                className="tag-input-inline"
                placeholder="+ #标签 回车"
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newTag.trim()) {
                    e.preventDefault();
                    const clean = newTag.trim().replace(/^#/, "");
                    if (!tags.includes(clean)) {
                      const next = [...tags, clean];
                      setTags(next);
                      void saveAnnPatch(ann.id, { tags: next });
                    }
                    setNewTag("");
                  }
                }}
              />
            </div>

            {/* Independent Collapsed Accordions for Words: Other Meanings / Morphology / Etymology / Word Family */}
            {showDictArea && (
              <>
                <div className="accordion-item">
                  <button
                    type="button"
                    className="accordion-trigger"
                    onClick={() => toggleAccordion("other_meanings")}
                  >
                    <span>其他义项与英文补充</span>
                    {openAcc.other_meanings ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {openAcc.other_meanings && (
                    <div className="accordion-content">
                      {loadingModules.zh ? (
                        <span className="muted-text">正在在线查询其他义项…</span>
                      ) : (
                        <>
                          {dictData?.zh_glosses?.length ? (
                            <div className="field-group">
                              {dictData.zh_glosses.map((z, i) => (
                                <div key={i} className="muted-text">
                                  {z.pos && <strong>{z.pos} </strong>}
                                  <span>{z.gloss}</span>
                                  {z.sense_en && <span className="sense-en-hint"> ({z.sense_en})</span>}
                                </div>
                              ))}
                              <span className="source-pill">{dictData.zh_glosses[0].source}</span>
                            </div>
                          ) : (
                            <span className="muted-text">{dictData?.error_message || "暂无更多在线中文义项。"}</span>
                          )}
                          {dictData?.meanings?.length ? (
                            <div className="field-group">
                              {dictData.meanings.slice(0, 3).map((m, mi) => (
                                <div key={mi} className="muted-text">
                                  <strong>{m.partOfSpeech}</strong>{" "}
                                  {m.definitions.slice(0, 2).map((d) => d.definition).join(" / ")}
                                </div>
                              ))}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="accordion-item">
                  <button
                    type="button"
                    className="accordion-trigger"
                    onClick={() => toggleAccordion("morphology")}
                  >
                    <span>词根词缀与构词</span>
                    {openAcc.morphology ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {openAcc.morphology && (
                    <div className="accordion-content">
                      {loadingModules.morphology ? (
                        <span className="muted-text">正在查询构词拆解…</span>
                      ) : morphData?.status === "ok" && morphData.parts?.length ? (
                        <div className="field-group">
                          <div className="morph-parts-row">
                            {morphData.parts.map((p, idx) => (
                              <span key={idx} className={`morph-chip role-${p.role}`}>
                                <strong>{p.part}</strong>
                                {p.meaning && <span>（{p.meaning}）</span>}
                              </span>
                            ))}
                          </div>
                          {morphData.explanation && (
                            <div className="muted-text">{morphData.explanation}</div>
                          )}
                          {morphData.source && (
                            <span className="source-pill">
                              {morphData.is_coinage ? "临时造词 · " : ""}
                              {morphData.source}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="muted-text">
                          暂无可靠构词拆分资料，请参考原笔记或使用下方词典外查核对（不虚构拆词）。
                          {extLinks.etymonline && (
                            <a
                              className="inline-ext-link"
                              href={extLinks.etymonline}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              前往 Etymonline <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="accordion-item">
                  <button
                    type="button"
                    className="accordion-trigger"
                    onClick={() => toggleAccordion("etymology")}
                  >
                    <span>历史词源</span>
                    {openAcc.etymology ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {openAcc.etymology && (
                    <div className="accordion-content">
                      {loadingModules.etymology ? (
                        <span className="muted-text">正在查询历史词源…</span>
                      ) : etymData?.status === "ok" && etymData.summary ? (
                        <div className="field-group">
                          {etymData.origin_lang && (
                            <span className="source-pill">来源语言线索：{etymData.origin_lang}</span>
                          )}
                          <div className="muted-text">{etymData.summary}</div>
                          <div className="field-inline">
                            {etymData.source && <span className="source-pill">{etymData.source}</span>}
                            {(etymData.etymonline_url || extLinks.etymonline) && (
                              <a
                                className="dict-link-chip"
                                href={etymData.etymonline_url || extLinks.etymonline}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Etymonline 核对 <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="muted-text">
                          暂无可靠历史词源出处。
                          {extLinks.etymonline && (
                            <a
                              className="inline-ext-link"
                              href={extLinks.etymonline}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              前往 Etymonline 查询 <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="accordion-item">
                  <button
                    type="button"
                    className="accordion-trigger"
                    onClick={() => toggleAccordion("word_family")}
                  >
                    <span>同根词族与近义词</span>
                    {openAcc.word_family ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                  {openAcc.word_family && (
                    <div className="accordion-content">
                      {loadingModules.word_family ? (
                        <span className="muted-text">正在查询同根词族…</span>
                      ) : wfData?.status === "ok" &&
                        (wfData.derivatives?.length || wfData.related?.length || wfData.synonyms?.length) ? (
                        <div className="field-group">
                          {wfData.derivatives?.length > 0 && (
                            <div>
                              <span className="field-label">派生词</span>
                              <div className="overlap-chips">
                                {wfData.derivatives.map((w) => (
                                  <span key={w.term} className="term-chip">
                                    <button
                                      type="button"
                                      className="inline-edit-trigger"
                                      onClick={() => void handleLookupWfTerm(w.term)}
                                      title="查找书内/全库原句"
                                    >
                                      {w.term}
                                      {w.gloss_zh && <span className="muted-text"> · {w.gloss_zh}</span>}
                                    </button>
                                    <a
                                      href={`https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(w.term.toLowerCase().replace(/\s+/g, "-"))}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title="在牛津词典中查看"
                                    >
                                      <ExternalLink size={10} />
                                    </a>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {wfData.related?.length > 0 && (
                            <div>
                              <span className="field-label">同根/相关词</span>
                              <div className="overlap-chips">
                                {wfData.related.map((w) => (
                                  <span key={w.term} className="term-chip">
                                    <button
                                      type="button"
                                      className="inline-edit-trigger"
                                      onClick={() => void handleLookupWfTerm(w.term)}
                                      title="查找书内/全库原句"
                                    >
                                      {w.term}
                                      {w.gloss_zh && <span className="muted-text"> · {w.gloss_zh}</span>}
                                    </button>
                                    <a
                                      href={`https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(w.term.toLowerCase().replace(/\s+/g, "-"))}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      <ExternalLink size={10} />
                                    </a>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {wfData.synonyms?.length > 0 && (
                            <div>
                              <span className="field-label">近义词</span>
                              <div className="overlap-chips">
                                {wfData.synonyms.map((w) => (
                                  <span key={w.term} className="term-chip">
                                    <button
                                      type="button"
                                      className="inline-edit-trigger"
                                      onClick={() => void handleLookupWfTerm(w.term)}
                                      title="查找书内/全库原句"
                                    >
                                      {w.term}
                                    </button>
                                    <a
                                      href={`https://www.merriam-webster.com/dictionary/${encodeURIComponent(w.term)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      <ExternalLink size={10} />
                                    </a>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {wfTermLookup && (
                            <div className="field-group">
                              <div className="inspector-section-header">
                                <span className="muted-text">
                                  <strong>{wfTermLookup.term}</strong> 书内复现
                                </span>
                                <button
                                  type="button"
                                  className="inline-edit-trigger"
                                  onClick={() => setWfTermLookup(null)}
                                >
                                  关闭
                                </button>
                              </div>
                              {wfTermLookup.loading ? (
                                <span className="muted-text">检索中…</span>
                              ) : wfTermLookup.hits.length === 0 ? (
                                <span className="muted-text">书库内暂未收录该词原句。</span>
                              ) : (
                                wfTermLookup.hits.slice(0, 5).map((occ) => (
                                  <button
                                    key={occ.id}
                                    type="button"
                                    className="checklist-item"
                                    onClick={() => {
                                      if (occ.book_id === activeBook?.id) {
                                        setForcedHighlightIds([occ.id]);
                                        setSelected({ kind: "annotation", id: occ.id });
                                        onJumpToLocation({
                                          cfi: occ.cfi,
                                          chapterIndex: occ.chapter_index,
                                          paragraphId: occ.paragraph_id,
                                          exact: occ.exact,
                                        });
                                      } else {
                                        void openBook(occ.book_id, {
                                          annotationId: occ.id,
                                          cfi: occ.cfi,
                                          paragraphId: occ.paragraph_id,
                                          chapterIndex: occ.chapter_index,
                                          exact: occ.exact,
                                        });
                                      }
                                    }}
                                  >
                                    <div className="checklist-item-top">
                                      <span className="muted-text">《{occ.book_title}》</span>
                                      <span className="checklist-item-pid">{occ.paragraph_id}</span>
                                    </div>
                                    <span className="checklist-item-sub">
                                      {occ.context_sentence || occ.short_gloss || occ.exact}
                                    </span>
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                          {wfData.source && <span className="source-pill">{wfData.source}</span>}
                        </div>
                      ) : (
                        <span className="muted-text">暂无可靠同根词族记录。</span>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Collocations & Synonyms (P2 curated / optional fields) */}
            {(ann.extra_data?.collocations?.length || ann.extra_data?.synonyms?.length) ? (
              <div className="accordion-item">
                <button
                  type="button"
                  className="accordion-trigger"
                  onClick={() => toggleAccordion("collocations")}
                >
                  <span>搭配与近义词辨析</span>
                  {openAcc.collocations ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {openAcc.collocations && (
                  <div className="accordion-content">
                    {ann.extra_data?.collocations?.map((c, i) => (
                      <div key={i} className="muted-text">
                        <strong>{c.phrase}</strong> {c.gloss_zh || ""}
                      </div>
                    ))}
                    {ann.extra_data?.synonyms?.map((s, i) => (
                      <div key={i} className="muted-text">
                        <strong>{s.term}</strong> {s.nuance_zh || ""}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("examples")}
              >
                <span>我的仿写与迁移写作 ({myExamples.length})</span>
                {openAcc.examples ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.examples && (
                <div className="accordion-content">
                  {myExamples.map((ex, idx) => (
                    <div key={idx} className="inspector-section-header">
                      <span className="muted-text">{ex}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="删除例句"
                        onClick={() => {
                          const next = myExamples.filter((_, i) => i !== idx);
                          setMyExamples(next);
                          void saveAnnPatch(ann.id, { extra_data: { my_examples: next } });
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  <div className="field-inline">
                    <input
                      className="input-ctrl"
                      placeholder="输入你的造句仿写…"
                      value={newExample}
                      onChange={(e) => setNewExample(e.target.value)}
                    />
                    <button
                      type="button"
                      className="pill-btn sm primary"
                      onClick={() => {
                        if (!newExample.trim()) return;
                        const next = [...myExamples, newExample.trim()];
                        setMyExamples(next);
                        setNewExample("");
                        void saveAnnPatch(ann.id, { extra_data: { my_examples: next } });
                      }}
                    >
                      <Plus size={12} /> 添加
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("occurrences")}
              >
                <span>本书 / 全库复现原句</span>
                {openAcc.occurrences ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.occurrences && (
                <div className="accordion-content">
                  {loadingOcc ? (
                    <span className="muted-text">检索全库语境中…</span>
                  ) : !occurrences?.length ? (
                    <span className="muted-text">暂无其他复现原句记录。</span>
                  ) : (
                    occurrences.map((occ) => (
                      <button
                        key={occ.id}
                        type="button"
                        className="checklist-item"
                        onClick={async () => {
                          if (occ.book_id === activeBook?.id) {
                            await loadChapterPack(occ.book_id, occ.chapter_index);
                            setForcedHighlightIds([occ.id]);
                            setSelected({ kind: "annotation", id: occ.id });
                            if (occ.cfi) onJumpToCfi(occ.cfi);
                          } else {
                            void openBook(occ.book_id, {
                              annotationId: occ.id,
                              cfi: occ.cfi,
                              paragraphId: occ.paragraph_id,
                              chapterIndex: occ.chapter_index,
                            });
                          }
                        }}
                      >
                        <div className="checklist-item-top">
                          <span className="muted-text">《{occ.book_title}》</span>
                          <span className="checklist-item-pid">{occ.paragraph_id}</span>
                        </div>
                        <span className="checklist-item-sub">
                          {occ.context_sentence || occ.short_gloss || occ.exact}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="accordion-item">
              <button
                type="button"
                className="accordion-trigger"
                onClick={() => toggleAccordion("style")}
              >
                <span>分类标识与删除</span>
                {openAcc.style ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {openAcc.style && (
                <div className="accordion-content">
                  <div className="field-group">
                    <span className="field-label">固定语义标识（分类与线型 1:1 绑定）</span>
                    <div className="category-picker-grid">
                      {legendCategories
                        .filter((c) => isFixedCategory(c.category_key))
                        .map((c) => {
                          const fixedSt = FIXED_CATEGORY_STYLE_MAP[c.category_key];
                          const col = getMorandiColor(theme, c.category_key, c.color);
                          const isCurrent = catKey === c.category_key;
                          return (
                            <button
                              key={c.category_key}
                              type="button"
                              className={`category-chip-btn ${isCurrent ? "active" : ""}`}
                              onClick={() => {
                                setCatKey(c.category_key);
                                setStyle(fixedSt);
                                void saveAnnPatch(ann.id, { category_key: c.category_key, style: fixedSt });
                              }}
                            >
                              <AnnotationStyleSwatch style={fixedSt} color={col} />
                              <span className="category-chip-text">
                                <strong>{c.label}</strong>
                                <span className="category-chip-meta">{STYLE_LABELS_ZH[fixedSt]}</span>
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  </div>

                  {legendCategories.some((c) => !isFixedCategory(c.category_key)) && (
                    <div className="field-group">
                      <span className="field-label">灵活标识（可自定义线型）</span>
                      <div className="category-picker-grid">
                        {legendCategories
                          .filter((c) => !isFixedCategory(c.category_key))
                          .map((c) => {
                            const curSt =
                              catKey === c.category_key
                                ? style
                                : resolveAnnotationStyle(c.category_key, c.style, c.style);
                            const col = getMorandiColor(theme, c.category_key, c.color);
                            const isCurrent = catKey === c.category_key;
                            return (
                              <button
                                key={c.category_key}
                                type="button"
                                className={`category-chip-btn ${isCurrent ? "active" : ""}`}
                                onClick={() => {
                                  const nextSt = resolveAnnotationStyle(c.category_key, c.style, c.style);
                                  setCatKey(c.category_key);
                                  setStyle(nextSt);
                                  void saveAnnPatch(ann.id, { category_key: c.category_key, style: nextSt });
                                }}
                              >
                                <AnnotationStyleSwatch style={curSt} color={col} />
                                <span className="category-chip-text">
                                  <strong>{c.label}</strong>
                                  <span className="category-chip-meta">灵活 · {STYLE_LABELS_ZH[curSt]}</span>
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {!isFixedCategory(catKey) && (
                    <div className="field-group">
                      <span className="field-label">自选线型（当前为灵活标识）</span>
                      <div className="flex-style-grid">
                        {STYLE_OPTIONS.map((st) => {
                          const cat = legendCategories.find((c) => c.category_key === catKey);
                          const col = getMorandiColor(theme, catKey, cat?.color);
                          return (
                            <button
                              key={st}
                              type="button"
                              className={`flex-style-btn ${style === st ? "active" : ""}`}
                              onClick={() => {
                                setStyle(st);
                                void saveAnnPatch(ann.id, { style: st });
                              }}
                            >
                              <AnnotationStyleSwatch style={st} color={col} />
                              <span>{STYLE_LABELS_ZH[st]}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div>
                    <button
                      type="button"
                      className="pill-btn sm danger-outline"
                      onClick={() => void deleteAnnotation(ann.id)}
                    >
                      <Trash2 size={12} /> 删除此标注
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Selected Link */}
        {lnk && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button type="button" className="pill-btn sm ghost" onClick={() => setSelected(null)}>
                <ArrowLeft size={12} /> 本页清单
              </button>
              <span className="save-status-pill">
                <GitBranch size={12} /> 语义连线
              </span>
            </div>

            <div className="editorial-term">{lnk.label}</div>

            <div className="editable-block">
              <div className="inspector-section-header">
                <span className="muted-text">
                  起点 ({lnk.from_pid || `Ch ${lnk.from_chapter + 1}`})
                </span>
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={async () => {
                    if (activeBook && lnk.from_chapter !== currentChapterIndex) {
                      await loadChapterPack(activeBook.id, lnk.from_chapter);
                    }
                    onJumpToLocation({
                      cfi: lnk.from_cfi,
                      chapterIndex: lnk.from_chapter,
                      paragraphId: lnk.from_pid,
                      exact: lnk.from_exact,
                    });
                  }}
                >
                  跳转
                </button>
              </div>
              <strong>{lnk.from_exact}</strong>

              <div className="inspector-section-header">
                <span className="muted-text">
                  终点 ({lnk.to_pid || `Ch ${lnk.to_chapter + 1}`})
                </span>
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={async () => {
                    if (activeBook && lnk.to_chapter !== currentChapterIndex) {
                      await loadChapterPack(activeBook.id, lnk.to_chapter);
                    }
                    onJumpToLocation({
                      cfi: lnk.to_cfi,
                      chapterIndex: lnk.to_chapter,
                      paragraphId: lnk.to_pid,
                      exact: lnk.to_exact,
                    });
                  }}
                >
                  跳转
                </button>
              </div>
              <strong>{lnk.to_exact}</strong>
            </div>

            <div className="field-row-2">
              <input
                className="input-ctrl"
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                onBlur={() => void updateLink(lnk.id, { label: linkLabel })}
              />
              <select
                className="select-ctrl"
                value={linkStyle}
                onChange={(e) => {
                  const st = e.target.value as "solid" | "dashed";
                  setLinkStyle(st);
                  void updateLink(lnk.id, { line_style: st });
                }}
              >
                <option value="solid">实线 solid</option>
                <option value="dashed">虚线 dashed</option>
              </select>
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>连线解析</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={4}
                value={linkNote}
                onChange={(e) => setLinkNote(e.target.value)}
                onBlur={() => void updateLink(lnk.id, { note: linkNote })}
              />
            </div>

            <div>
              <button
                type="button"
                className="pill-btn sm danger-outline"
                onClick={() => void deleteLink(lnk.id)}
              >
                <Trash2 size={12} /> 删除连线
              </button>
            </div>
          </div>
        )}

        {/* Selected Paragraph Note */}
        {pnote && (
          <div className="editorial-card">
            <div className="inspector-section-header">
              <button type="button" className="pill-btn sm ghost" onClick={() => setSelected(null)}>
                <ArrowLeft size={12} /> 本页清单
              </button>
              <span className="save-status-pill">段落批注 · {pnote.paragraph_id}</span>
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>段落大意 / 译文（开启双语对照时显示在段末）</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={3}
                placeholder="概括本段核心论点或输入整段参考译文…"
                value={pnSummary}
                onChange={(e) => setPnSummary(e.target.value)}
                onBlur={() => void updateParagraphNote(pnote.id, { summary_zh: pnSummary })}
              />
            </div>

            <div className="editable-block">
              <div className="editable-block-header">
                <span>段落深度批注（Markdown）</span>
              </div>
              <textarea
                className="textarea-ctrl"
                rows={7}
                placeholder="记录本段论证结构、修辞手法或背景补充…"
                value={pnNote}
                onChange={(e) => setPnNote(e.target.value)}
                onBlur={() => void updateParagraphNote(pnote.id, { note: pnNote })}
              />
            </div>

            <div>
              <button
                type="button"
                className="pill-btn sm danger-outline"
                onClick={() => void deleteParagraphNote(pnote.id)}
              >
                <Trash2 size={12} /> 删除段落批注
              </button>
            </div>
          </div>
        )}
      </aside>

      <PresetDiffModal
        open={presetModalOpen}
        info={presetInfo}
        labels={appreciationLabels}
        onClose={() => setPresetModalOpen(false)}
        onRestoreFields={(fields, useLatest) => void handleRestoreFields(fields, useLatest)}
      />
    </>
  );
}
