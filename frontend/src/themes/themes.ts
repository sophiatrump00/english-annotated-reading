import type { ReadingMode, ThemeId } from "../types/api";

export interface ThemeDefinition {
  id: ThemeId;
  nameZh: string;
  nameEn: string;
  bg: string;
  surface: string;
  surfaceElevated: string;
  ink: string;
  inkMuted: string;
  border: string;
  ttsTint: string;
  palette: Record<string, string>;
}

export const THEMES: Record<ThemeId, ThemeDefinition> = {
  "warm-paper": {
    id: "warm-paper",
    nameZh: "暖纸",
    nameEn: "Warm Paper",
    bg: "#FAF7F1",
    surface: "#F2EDE3",
    surfaceElevated: "#FFFDF9",
    ink: "#262320",
    inkMuted: "#665E54",
    border: "rgba(38, 35, 32, 0.09)",
    ttsTint: "rgba(173, 124, 56, 0.13)",
    palette: {
      vocab: "#4E708E",
      idiom: "#4F755C",
      syntax: "#AD7C38",
      nuance: "#A65963",
      rhetoric: "#76658B",
      key_point: "#AD7C38",
      clause_box: "#4E708E",
      question: "#A65963",
      free_mark: "#4F755C",
    },
  },
  "forest-mist": {
    id: "forest-mist",
    nameZh: "林间晨雾",
    nameEn: "Forest Mist",
    bg: "#F0F5F1",
    surface: "#E4EDE6",
    surfaceElevated: "#F9FCFA",
    ink: "#1B2B21",
    inkMuted: "#4E6656",
    border: "rgba(27, 43, 33, 0.10)",
    ttsTint: "rgba(67, 115, 85, 0.13)",
    palette: {
      vocab: "#437355",
      idiom: "#3E737D",
      syntax: "#986B3E",
      nuance: "#9F5E5E",
      rhetoric: "#76628A",
      key_point: "#986B3E",
      clause_box: "#3E737D",
      question: "#9F5E5E",
      free_mark: "#437355",
    },
  },
  "ocean-calm": {
    id: "ocean-calm",
    nameZh: "静谧海岸",
    nameEn: "Ocean Calm",
    bg: "#EFF5F9",
    surface: "#E2ECF4",
    surfaceElevated: "#F8FBFE",
    ink: "#18293A",
    inkMuted: "#4E6479",
    border: "rgba(24, 41, 58, 0.10)",
    ttsTint: "rgba(63, 108, 144, 0.13)",
    palette: {
      vocab: "#3F6C90",
      idiom: "#447E79",
      syntax: "#A47C3A",
      nuance: "#AD6258",
      rhetoric: "#6B6994",
      key_point: "#A47C3A",
      clause_box: "#3F6C90",
      question: "#AD6258",
      free_mark: "#447E79",
    },
  },
  "midnight-ocean": {
    id: "midnight-ocean",
    nameZh: "深海暗夜",
    nameEn: "Midnight Ocean",
    bg: "#0D1822",
    surface: "#132230",
    surfaceElevated: "#192C3E",
    ink: "#DCE6EF",
    inkMuted: "#92AABF",
    border: "rgba(220, 230, 239, 0.11)",
    ttsTint: "rgba(114, 174, 187, 0.18)",
    palette: {
      vocab: "#72AEBB",
      idiom: "#6FA2CC",
      syntax: "#CEA86F",
      nuance: "#C77E88",
      rhetoric: "#A18DC0",
      key_point: "#CEA86F",
      clause_box: "#72AEBB",
      question: "#C77E88",
      free_mark: "#6FA2CC",
    },
  },
};

export function getThemeDefinition(themeId?: string): ThemeDefinition {
  if (themeId && themeId in THEMES) {
    return THEMES[themeId as ThemeId];
  }
  return THEMES["warm-paper"];
}

export function getMorandiColor(themeId: ThemeId, categoryKey: string, fallback?: string): string {
  const t = getThemeDefinition(themeId);
  return t.palette[categoryKey] || fallback || t.palette.vocab;
}

export function buildReaderIframeCSS(
  themeId: ThemeId,
  fontSize: number,
  _mode: ReadingMode,
  options?: { bilingual?: boolean; blindListening?: boolean }
): string {
  const t = getThemeDefinition(themeId);
  const bilingual = Boolean(options?.bilingual);
  const blindListening = Boolean(options?.blindListening);

  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html, body {
      --theme-bg-color: ${t.bg};
      background: ${t.bg} !important;
      color: ${t.ink} !important;
      font-family: "Charter", "Iowan Old Style", Georgia, "Noto Serif SC", "Songti SC", serif !important;
      font-size: ${fontSize}px !important;
      line-height: 1.98 !important;
      letter-spacing: 0.004em;
      -webkit-font-smoothing: antialiased;
    }
    body {
      padding-top: 8px;
      padding-bottom: 24px;
    }
    p, blockquote, li {
      line-height: 1.98 !important;
      margin-bottom: 1.25em !important;
      transition: filter 180ms ease, opacity 180ms ease;
    }
    h1, h2, h3 {
      color: ${t.ink} !important;
      line-height: 1.36 !important;
    }
    a {
      color: ${t.palette.vocab} !important;
    }
    [data-tts-active="true"] {
      background: ${t.ttsTint} !important;
      border-radius: 6px;
      box-shadow: -6px 0 0 ${t.ttsTint}, 6px 0 0 ${t.ttsTint};
      transition: background-color 220ms ease;
    }
    ::selection {
      background: ${t.palette.vocab}36;
    }
    ::highlight(ear-tts-word) {
      background-color: ${t.palette.syntax}45;
      color: ${t.ink};
      border-radius: 3px;
    }
    ::highlight(ear-vocab-0) {
      background-color: ${t.palette.nuance}24;
      text-decoration: underline dotted ${t.palette.nuance};
    }
    ::highlight(ear-vocab-1) {
      background-color: ${t.palette.syntax}1e;
    }
    ::highlight(ear-vocab-2) {
      background-color: ${t.palette.vocab}14;
    }
    ::highlight(ear-vocab-3) {
      background-color: transparent;
    }
    ${
      bilingual
        ? `
    [data-ear-zh]::after {
      content: attr(data-ear-zh);
      display: block;
      margin-top: 0.48em;
      padding: 0.45em 0.75em;
      border-left: 2px solid ${t.palette.vocab};
      background: ${t.surface};
      color: ${t.inkMuted};
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif;
      font-size: 0.8em;
      line-height: 1.65;
      border-radius: 0 6px 6px 0;
      cursor: pointer;
    }
    [data-ear-zh][data-ear-zh-open="false"]::after {
      content: "译 · 点击展开段落译文/大意";
      display: inline-block;
      padding: 0.15em 0.55em;
      font-size: 0.72em;
      border-left: none;
      border: 1px solid ${t.border};
      border-radius: 999px;
      opacity: 0.78;
    }
    `
        : ""
    }
    ${
      blindListening
        ? `
    p[data-pid]:not([data-blind-revealed="true"]),
    blockquote[data-pid]:not([data-blind-revealed="true"]) {
      filter: blur(6.5px);
      opacity: 0.36;
      cursor: pointer;
      user-select: none;
    }
    p[data-pid]:not([data-blind-revealed="true"]):hover,
    blockquote[data-pid]:not([data-blind-revealed="true"]):hover {
      opacity: 0.55;
    }
    `
        : ""
    }
  `;
}
