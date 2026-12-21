/**
 * Unified online dictionary client.
 *
 * Strictly NO persistent local dictionary cache (ear.dict.cache.v1 is retired and never read/written).
 * Only coalesces identical in-flight requests in memory during the current call.
 */
import { api } from "../api/client";
import type { DictionaryLookupRequest, DictionaryResult } from "../types/api";

const inFlight = new Map<string, Promise<DictionaryResult>>();

export function isLongSentenceTerm(term: string): boolean {
  const clean = (term || "").trim();
  if (!clean) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  return words.length > 4 || clean.length > 48 || /[.!?].+\S/.test(clean);
}

export function cleanLookupTerm(term: string): string {
  return (term || "").trim().replace(/^[^A-Za-z]+|[^A-Za-z'\- ]+$/g, "").trim();
}

export function getExternalDictionaryLinks(term: string): Record<string, string> {
  const clean = cleanLookupTerm(term);
  if (!clean || isLongSentenceTerm(clean)) return {};
  const slug = clean.toLowerCase().replace(/\s+/g, "-");
  const enc = encodeURIComponent(clean);
  return {
    oxford: `https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(slug)}`,
    collins: `https://www.collinsdictionary.com/dictionary/english/${encodeURIComponent(slug)}`,
    cambridge: `https://dictionary.cambridge.org/dictionary/english-chinese-simplified/${encodeURIComponent(slug)}`,
    longman: `https://www.ldoceonline.com/dictionary/${encodeURIComponent(slug)}`,
    merriam_webster: `https://www.merriam-webster.com/dictionary/${enc}`,
    etymonline: `https://www.etymonline.com/search?q=${enc}`,
    wiktionary: `https://en.wiktionary.org/wiki/${encodeURIComponent(clean.replace(/ /g, "_"))}`,
  };
}

export function getMerriamWebsterUrl(term: string): string {
  const clean = cleanLookupTerm(term);
  if (!clean || isLongSentenceTerm(clean)) return "";
  return `https://www.merriam-webster.com/dictionary/${encodeURIComponent(clean)}`;
}

export function containsChinese(text?: string | null): boolean {
  return Boolean(text && /[\u4e00-\u9fff]/.test(text));
}

export async function lookupOnlineDictionary(
  req: DictionaryLookupRequest,
  signal?: AbortSignal
): Promise<DictionaryResult> {
  const raw = (req.term || "").trim();
  if (!raw || isLongSentenceTerm(raw)) {
    return {
      word: raw,
      lemma: "",
      phonetic: "",
      audio_url: "",
      meanings: [],
      zh_glosses: [],
      mw_url: "",
      external_links: {},
      source: "skipped",
      skipped: true,
      reason: "sentence_too_long",
      error_message: "选段较长，不发起整句词典查询。",
    };
  }

  const mods = [...(req.modules || ["zh", "en"])].sort().join(",");
  const key = `${raw.toLowerCase()}|${req.book_id || ""}|${req.chapter_index ?? ""}|${req.paragraph_id || ""}|${req.annotation_id || ""}|${mods}`;
  if (!signal && inFlight.has(key)) {
    return inFlight.get(key)!;
  }

  const p = api
    .lookupDictionaryV2(req, signal)
    .catch((err) => {
      if (signal?.aborted) throw err;
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      return {
        word: cleanLookupTerm(raw) || raw,
        lemma: "",
        phonetic: "",
        audio_url: "",
        meanings: [],
        zh_glosses: [],
        mw_url: getMerriamWebsterUrl(raw),
        external_links: getExternalDictionaryLinks(raw),
        source: "fallback",
        provider_status: { client: offline ? "offline" : "error" },
        error_message: offline
          ? "当前离线，联网后可查词。已下载章节中的原有中文批注仍可查看。"
          : "在线查词失败，可重试或手动填写。",
      } as DictionaryResult;
    })
    .finally(() => {
      inFlight.delete(key);
    });

  if (!signal) {
    inFlight.set(key, p);
  }
  return p;
}

/** Backward-compatible helper (no localStorage persistence). */
export async function lookupEnglishDefinition(term: string): Promise<DictionaryResult> {
  return lookupOnlineDictionary({ term, modules: ["zh", "en"] });
}
