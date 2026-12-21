import test from "node:test";
import assert from "node:assert/strict";

import { matchSelectionToLocalAnnotations } from "./contextMatch.ts";
import { deepMergePatch } from "./offlineQueue.ts";
import { extractSelectionContext } from "./textContext.ts";

const mkAnn = (overrides) => ({
  id: overrides.id || "a1",
  book_id: "b1",
  category_key: "vocab",
  style: null,
  chapter_index: 0,
  paragraph_id: "c01-p001",
  exact: "drills",
  prefix: "",
  suffix: "",
  cfi: null,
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
  starred: false,
  origin: "external",
  state: "active",
  updated_at: "2026-12-21T00:00:00Z",
  ...overrides,
});

test("matchSelectionToLocalAnnotations disambiguates identical terms in same paragraph via prefix/suffix", () => {
  const anns = [
    mkAnn({ id: "d1", exact: "drills", prefix: "He sold ", suffix: " for digging", short_gloss: "钻具" }),
    mkAnn({ id: "d2", exact: "drills", prefix: "army ", suffix: " for training", short_gloss: "操练" }),
  ];
  const r1 = matchSelectionToLocalAnnotations(
    { chapterIndex: 0, paragraphId: "c01-p001", exact: "drills", prefix: "He sold ", suffix: " for digging" },
    anns
  );
  assert.equal(r1.sentenceMatch?.short_gloss, "钻具");

  const r2 = matchSelectionToLocalAnnotations(
    { chapterIndex: 0, paragraphId: "c01-p001", exact: "drills", prefix: "army ", suffix: " for training" },
    anns
  );
  assert.equal(r2.sentenceMatch?.short_gloss, "操练");
});

test("matchSelectionToLocalAnnotations matches multi-word sub-phrase 'hold with' to 'didn’t hold with'", () => {
  const anns = [
    mkAnn({
      id: "h1",
      category_key: "idiom",
      exact: "didn\u2019t hold with",
      short_gloss: "很不以为然",
      note: "常用于否定语境",
    }),
  ];
  const res = matchSelectionToLocalAnnotations(
    { chapterIndex: 0, paragraphId: "c01-p001", exact: "hold with" },
    anns
  );
  assert.equal(res.sentenceMatch, null);
  assert.equal(res.enclosingPhrase?.exact, "didn\u2019t hold with");
  assert.equal(res.enclosingPhrase?.short_gloss, "很不以为然");
  assert.equal(res.enclosingPhrase?.note, "常用于否定语境");
});

test("deepMergePatch merges nested appreciation edits without losing sibling fields", () => {
  const merged = deepMergePatch(
    { extra_data: { appreciation: { why_it_works: "我的拆解" } } },
    { extra_data: { appreciation: { takeaway: "我的笔法" }, my_examples: ["Example 1"] } }
  );
  assert.deepEqual(merged, {
    extra_data: {
      appreciation: { why_it_works: "我的拆解", takeaway: "我的笔法" },
      my_examples: ["Example 1"],
    },
  });
});

test("extractSelectionContext uses exact Range offsets to disambiguate duplicate 'drills'", () => {
  const para = "He sold drills for digging. The army used drills for training.";
  const firstIdx = para.indexOf("drills");
  const secondIdx = para.indexOf("drills", firstIdx + 1);

  const ctx1 = extractSelectionContext(
    para.slice(0, firstIdx),
    para.slice(firstIdx, firstIdx + 6),
    para.slice(firstIdx + 6)
  );
  assert.equal(ctx1.startOffset, 8);
  assert.equal(ctx1.exact, "drills");
  assert.equal(ctx1.contextSentence, "He sold drills for digging.");
  assert.equal(ctx1.prefix, "He sold ");
  assert.equal(ctx1.suffix, " for digging. The army u");

  const ctx2 = extractSelectionContext(
    para.slice(0, secondIdx),
    para.slice(secondIdx, secondIdx + 6),
    para.slice(secondIdx + 6)
  );
  assert.equal(ctx2.startOffset, 42);
  assert.equal(ctx2.exact, "drills");
  assert.equal(ctx2.contextSentence, "The army used drills for training.");
  assert.equal(ctx2.prefix, " digging. The army used ");
  assert.equal(ctx2.suffix, " for training.");

  const anns = [
    mkAnn({
      id: "d1",
      exact: "drills",
      prefix: "He sold ",
      suffix: " for digging.",
      context_sentence: "He sold drills for digging.",
      short_gloss: "钻具",
    }),
    mkAnn({
      id: "d2",
      exact: "drills",
      prefix: "The army used ",
      suffix: " for training.",
      context_sentence: "The army used drills for training.",
      short_gloss: "操练",
    }),
  ];

  const m1 = matchSelectionToLocalAnnotations(
    { chapterIndex: 0, paragraphId: "c01-p001", ...ctx1 },
    anns
  );
  const m2 = matchSelectionToLocalAnnotations(
    { chapterIndex: 0, paragraphId: "c01-p001", ...ctx2 },
    anns
  );
  assert.equal(m1.sentenceMatch?.short_gloss, "钻具");
  assert.equal(m2.sentenceMatch?.short_gloss, "操练");
});
