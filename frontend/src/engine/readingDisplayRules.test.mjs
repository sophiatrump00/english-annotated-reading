import test from "node:test";
import assert from "node:assert/strict";

import { buildMarkIndex, findMarkSpans, groupMarkSpans, marksForSelection, occurrenceSelection } from "./readingMarks.ts";
import { selectVisibleAnnotations, shouldShowCrossBookVocabHighlight, shouldShowLinks, shouldShowBilingual } from "./readingDisplayRules.ts";

const baseLegend = [
  { id: "1", book_id: null, category_key: "vocab", label: "重点词汇", description: "", color: "#4E708E", style: "underline", show_in_immersive: true, show_in_intensive: true, visible: true, sort_order: 1 },
  { id: "2", book_id: null, category_key: "idiom", label: "地道搭配", description: "", color: "#4F755C", style: "dashed-underline", show_in_immersive: true, show_in_intensive: true, visible: true, sort_order: 2 },
  { id: "3", book_id: null, category_key: "syntax", label: "长难句", description: "", color: "#AD7C38", style: "double-underline", show_in_immersive: false, show_in_intensive: true, visible: true, sort_order: 3 },
  { id: "4", book_id: null, category_key: "nuance", label: "熟词僻义", description: "", color: "#A65963", style: "dotted-underline", show_in_immersive: true, show_in_intensive: true, visible: true, sort_order: 4 },
  { id: "5", book_id: null, category_key: "rhetoric", label: "佳句赏析", description: "", color: "#76658B", style: "squiggly", show_in_immersive: true, show_in_intensive: true, visible: true, sort_order: 5 },
  { id: "6", book_id: null, category_key: "question", label: "存疑", description: "", color: "#A65963", style: "dotted-underline", show_in_immersive: true, show_in_intensive: true, visible: true, sort_order: 8 },
];

const mk = (overrides) => ({
  id: overrides.id || "a1",
  book_id: "b1",
  category_key: "vocab",
  style: null,
  chapter_index: 0,
  paragraph_id: "c01-p001",
  exact: "drills",
  prefix: "",
  suffix: "",
  cfi: "epubcfi(/6/2!/4/2)",
  short_gloss: "钻具",
  note: "",
  sentence_zh: "",
  context_sentence: "",
  tags: [],
  extra_data: {},
  mastery_level: 0,
  ease_factor: 2.5,
  interval_days: 0,
  review_count: 0,
  next_review_at: null,
  in_personal_review: false,
  starred: false,
  origin: "external",
  state: "active",
  updated_at: "2026-12-21T00:00:00Z",
  ...overrides,
});

const defaultOpts = {
  mode: "immersive",
  density: "moderate",
  hideMastered: true,
  reduceRepeats: true,
  preferIdiom: true,
  preferNuance: true,
  keepPersonalMarks: true,
  showCrossBookVocabInLight: false,
  legendCategories: baseLegend,
  learningTerms: {},
  masteredTerms: new Set(),
};

test("plain mode hides all automatic annotations, links, vocab highlights, and bilingual blocks", () => {
  const anns = [mk({ id: "1", category_key: "idiom", exact: "hold with" }), mk({ id: "2", starred: true, exact: "drills" })];
  const res = selectVisibleAnnotations(anns, { ...defaultOpts, mode: "plain" });
  assert.equal(res.visible.length, 0);
  assert.equal(res.hidden.length, 2);
  assert.equal(shouldShowLinks("plain"), false);
  assert.equal(shouldShowLinks("immersive"), false);
  assert.equal(shouldShowLinks("intensive"), true);
  assert.equal(shouldShowCrossBookVocabHighlight("plain", true, true), false);
  assert.equal(shouldShowCrossBookVocabHighlight("immersive", true, false), false);
  assert.equal(shouldShowCrossBookVocabHighlight("immersive", true, true), true);
  assert.equal(shouldShowBilingual("plain", true), false);
});

test("mastered ordinary vocab is hidden in light mode while idiom/nuance sense of same word stays", () => {
  const anns = [
    mk({ id: "v1", category_key: "vocab", exact: "hold", short_gloss: "拿着", mastery_level: 3 }),
    mk({ id: "i1", category_key: "idiom", exact: "hold with", short_gloss: "赞同，认同", paragraph_id: "c01-p002" }),
    mk({ id: "n1", category_key: "nuance", exact: "hold", short_gloss: "认为，主张", paragraph_id: "c01-p003" }),
  ];
  const res = selectVisibleAnnotations(anns, {
    ...defaultOpts,
    masteredTerms: new Set(["hold"]),
  });
  const ids = res.visible.map((a) => a.id).sort();
  assert.deepEqual(ids, ["i1", "n1"]);
});

test("moderate density caps 1 auto hint per paragraph while keeping personal marks free of quota", () => {
  const anns = [
    mk({ id: "i1", category_key: "idiom", exact: "hold with", short_gloss: "赞同", paragraph_id: "c01-p001" }),
    mk({ id: "n1", category_key: "nuance", exact: "drills", short_gloss: "钻具", paragraph_id: "c01-p001" }),
    mk({ id: "s1", category_key: "rhetoric", exact: "not a single owl", short_gloss: "反讽", paragraph_id: "c01-p001", starred: true }),
    mk({ id: "q1", category_key: "question", exact: "peculiar", short_gloss: "存疑", paragraph_id: "c01-p001", origin: "user" }),
  ];
  const res = selectVisibleAnnotations(anns, defaultOpts);
  const visIds = res.visible.map((a) => a.id).sort();
  // nuance beats idiom (85 > 80) for the 1 auto slot; starred + user question do NOT consume quota
  assert.deepEqual(visIds, ["n1", "q1", "s1"]);
});

test("repeat suppression merges same-sense duplicates but keeps distinct senses of drills", () => {
  const anns = [
    mk({ id: "d1", category_key: "nuance", exact: "drills", short_gloss: "钻具", paragraph_id: "c01-p001" }),
    mk({ id: "d2", category_key: "nuance", exact: "drills", short_gloss: "钻具", paragraph_id: "c01-p002" }),
    mk({ id: "d3", category_key: "nuance", exact: "drills", short_gloss: "操练", paragraph_id: "c01-p003" }),
  ];
  const res = selectVisibleAnnotations(anns, defaultOpts);
  assert.deepEqual(res.visible.map((a) => a.id).sort(), ["d1", "d3"]);
});

test("phrase beats contained single word and rich density restores full legacy immersive set", () => {
  const anns = [
    mk({ id: "w1", category_key: "vocab", exact: "hold", short_gloss: "拿着", in_personal_review: true, paragraph_id: "c01-p001" }),
    mk({ id: "p1", category_key: "idiom", exact: "didn't hold with", short_gloss: "很不以为然", paragraph_id: "c01-p001" }),
    mk({ id: "r1", category_key: "rhetoric", exact: "cold humor", short_gloss: "冷面幽默", paragraph_id: "c01-p001" }),
  ];
  const modRes = selectVisibleAnnotations(anns, { ...defaultOpts, density: "moderate" });
  assert.deepEqual(modRes.visible.map((a) => a.id), ["p1"]);

  const richRes = selectVisibleAnnotations(anns, { ...defaultOpts, density: "rich" });
  assert.deepEqual(richRes.visible.map((a) => a.id).sort(), ["p1", "r1", "w1"]);
});

const personal = (id, exact, forms = [], level = 0) => ({ id, exact, forms, level, personal: true });

test("matching keeps word boundaries, apostrophes, punctuation and offsets across repeated hits", () => {
  const idx = buildMarkIndex([
    personal("a", "run", ["ran", "running", "runs"]),
    personal("b", "didn't care"),
    personal("c", "Never mind."),
  ]);
  const text = "Runner ran; run-in, runs. They didn’t   care. NEVER\nmind. Never mind?";
  const hits = findMarkSpans(text, idx);
  assert.deepEqual(hits.map((h) => text.slice(h.start, h.end)), ["ran", "runs", "didn’t   care", "NEVER\nmind."]);
  const selection = occurrenceSelection({ ...hits[1], text, chapterIndex: 9, paragraphId: "p1", cfi: "second" });
  assert.equal(selection.cfi, "second");
  assert.equal(selection.contextSentence, "Runner ran; run-in, runs.");
  assert.equal(selection.exact, "runs");
  const sentence = occurrenceSelection({ ...hits[3], text, chapterIndex: 9, paragraphId: "p1", cfi: "fourth" });
  assert.equal(sentence.contextSentence, "NEVER mind.");
});

test("one clickable phrase retains its component word without hiding another occurrence", () => {
  const idx = buildMarkIndex([
    personal("word", "take"), personal("phrase", "take care of"), personal("inner", "care"),
  ]);
  const text = "Take care of those you take with you.";
  const groups = groupMarkSpans(findMarkSpans(text, idx));
  assert.deepEqual(groups.map((g) => g.map((hit) => hit.marks[0].id)),
    [["phrase", "word", "inner"], ["word"]]);
  assert.equal(text.slice(groups[1][0].start, groups[1][0].end), "take");
});

test("mastery hides all positions, while selection can still restore a sense", () => {
  const done = personal("learned", "bank", ["banks"], 3);
  const learning = personal("new", "bank", ["banks"]);
  assert.deepEqual(findMarkSpans("Bank, banks.", buildMarkIndex([done])), []);
  assert.deepEqual(marksForSelection("banks", buildMarkIndex([done])), [done]);
  const hits = findMarkSpans("Bank, banks.", buildMarkIndex([done, learning]));
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[1].marks, [done, learning]);
  for (const mode of ["immersive", "intensive"]) {
    const source = mk({ id: "s", exact: "Never mind.", category_key: "rhetoric", origin: "user", starred: true, mastery_level: 3 });
    assert.equal(selectVisibleAnnotations([source], { ...defaultOpts, mode }).visible.length, 0);
  }
});
