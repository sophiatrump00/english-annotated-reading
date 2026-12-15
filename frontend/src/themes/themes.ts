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
    bg: "#FAF8F3",
    surface: "#F2EFE6",
    surfaceElevated: "#FFFDF8",
    ink: "#2B2926",
    inkMuted: "#6C655B",
    border: "rgba(43, 41, 38, 0.11)",
    ttsTint: "rgba(181, 132, 63, 0.13)",
    palette: {
      vocab: "#5C7C99",
      idiom: "#5E8068",
      syntax: "#B5843F",
      nuance: "#A96873",
      rhetoric: "#7C6D91",
      key_point: "#B5843F",
      clause_box: "#5C7C99",
    },
  },
  "forest-mist": {
    id: "forest-mist",
    nameZh: "林间晨雾",
    nameEn: "Forest Mist",
    bg: "#F1F6F2",
    surface: "#E5EFE7",
    surfaceElevated: "#F8FCF9",
    ink: "#1E2E24",
    inkMuted: "#546A5B",
    border: "rgba(30, 46, 36, 0.12)",
    ttsTint: "rgba(77, 124, 95, 0.13)",
    palette: {
      vocab: "#4D7C5F",
      idiom: "#457B84",
      syntax: "#9E7246",
      nuance: "#A36A6A",
      rhetoric: "#7D698F",
      key_point: "#9E7246",
      clause_box: "#457B84",
    },
  },
  "ocean-calm": {
    id: "ocean-calm",
    nameZh: "静谧海岸",
    nameEn: "Ocean Calm",
    bg: "#F0F6FA",
    surface: "#E4EEF5",
    surfaceElevated: "#F8FBFE",
    ink: "#1A2B3C",
    inkMuted: "#52687D",
    border: "rgba(26, 43, 60, 0.12)",
    ttsTint: "rgba(70, 115, 150, 0.13)",
    palette: {
      vocab: "#467396",
      idiom: "#4B8580",
      syntax: "#AD8642",
      nuance: "#B36F65",
      rhetoric: "#6F6D99",
      key_point: "#AD8642",
      clause_box: "#467396",
    },
  },
  "midnight-ocean": {
    id: "midnight-ocean",
    nameZh: "深海暗夜",
    nameEn: "Midnight Ocean",
    bg: "#0F1B26",
    surface: "#162635",
    surfaceElevated: "#1B2E40",
    ink: "#DCE7F0",
    inkMuted: "#8FA7BC",
    border: "rgba(220, 231, 240, 0.14)",
    ttsTint: "rgba(111, 168, 181, 0.17)",
    palette: {
      vocab: "#6FA8B5",
      idiom: "#6B9BC4",
      syntax: "#C7A36B",
      nuance: "#BD7D86",
      rhetoric: "#9C88B8",
      key_point: "#C7A36B",
      clause_box: "#6FA8B5",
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

export function buildReaderIframeCSS(themeId: ThemeId, fontSize: number, _mode: ReadingMode): string {
  const t = getThemeDefinition(themeId);
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html, body {
      background: ${t.bg} !important;
      color: ${t.ink} !important;
      font-family: "Charter", "Iowan Old Style", Georgia, "Noto Serif SC", serif !important;
      font-size: ${fontSize}px !important;
      line-height: 2.0 !important;
      letter-spacing: 0.005em;
      -webkit-font-smoothing: antialiased;
    }
    body {
      padding-top: 10px;
      padding-bottom: 20px;
    }
    p, blockquote, li {
      line-height: 2.0 !important;
      margin-bottom: 1.25em !important;
    }
    h1, h2, h3 {
      color: ${t.ink} !important;
      line-height: 1.38 !important;
    }
    a {
      color: ${t.palette.vocab} !important;
    }
    [data-tts-active="true"] {
      background: ${t.ttsTint} !important;
      border-radius: 6px;
      transition: background-color 220ms ease;
    }
    ::selection {
      background: ${t.palette.vocab}33;
    }
  `;
}
