import { api } from "../api/client";
import type { DictionaryResult } from "../types/api";

const STORAGE_KEY = "ear.dict.cache.v1";
const memCache = new Map<string, DictionaryResult>();

function readStorage(): Record<string, DictionaryResult> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, DictionaryResult>) : {};
  } catch {
    return {};
  }
}

function writeStorage(map: Record<string, DictionaryResult>) {
  try {
    const entries = Object.entries(map).slice(-200);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore quota errors
  }
}

export function getMerriamWebsterUrl(term: string): string {
  const clean = term.trim().replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, "");
  return `https://www.merriam-webster.com/dictionary/${encodeURIComponent(clean || term.trim())}`;
}

export async function lookupEnglishDefinition(term: string): Promise<DictionaryResult> {
  const clean = term.trim().replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, "").toLowerCase();
  if (!clean || clean.includes(" ")) {
    return {
      word: term.trim(),
      phonetic: "",
      audio_url: "",
      meanings: [],
      mw_url: getMerriamWebsterUrl(term),
      source: "merriam-webster-link",
    };
  }

  if (memCache.has(clean)) {
    return memCache.get(clean)!;
  }

  const stored = readStorage();
  if (stored[clean]) {
    memCache.set(clean, stored[clean]);
    return stored[clean];
  }

  try {
    const res = await api.lookupDictionary(clean);
    memCache.set(clean, res);
    stored[clean] = res;
    writeStorage(stored);
    return res;
  } catch {
    return {
      word: clean,
      phonetic: "",
      audio_url: "",
      meanings: [],
      mw_url: getMerriamWebsterUrl(clean),
      source: "fallback",
    };
  }
}
