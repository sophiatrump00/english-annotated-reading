import type { LegendStyle } from "../types/api";

export const STYLE_LABELS_ZH: Record<LegendStyle, string> = {
  underline: "单实下划线",
  "dashed-underline": "虚下划线",
  "double-underline": "双下划线",
  "dotted-underline": "点状下划线",
  squiggly: "波浪线",
  highlight: "荧光底",
  box: "虚线框",
};

export const FIXED_CATEGORY_STYLE_MAP: Record<string, LegendStyle> = {
  vocab: "underline",
  idiom: "dashed-underline",
  syntax: "double-underline",
  nuance: "dotted-underline",
  rhetoric: "squiggly",
  key_point: "highlight",
  clause_box: "box",
};

export const FLEXIBLE_CATEGORY_KEYS = new Set<string>(["question", "free_mark"]);

export function isFixedCategory(categoryKey: string): boolean {
  return categoryKey in FIXED_CATEGORY_STYLE_MAP;
}

export function resolveAnnotationStyle(
  categoryKey: string,
  customStyle?: LegendStyle | string | null,
  fallbackStyle?: LegendStyle | string | null
): LegendStyle {
  if (categoryKey in FIXED_CATEGORY_STYLE_MAP) {
    return FIXED_CATEGORY_STYLE_MAP[categoryKey];
  }
  const cand = (customStyle || fallbackStyle || "underline") as LegendStyle;
  return cand in STYLE_LABELS_ZH ? cand : "underline";
}

interface AnnotationStyleSwatchProps {
  style: LegendStyle;
  color: string;
}

export function AnnotationStyleSwatch({ style, color }: AnnotationStyleSwatchProps) {
  return (
    <svg
      className="style-swatch-svg"
      width="28"
      height="14"
      viewBox="0 0 28 14"
      aria-hidden="true"
    >
      {style === "highlight" && (
        <rect x="2" y="2" width="24" height="10" rx="2.5" fill={color} fillOpacity="0.28" />
      )}
      {style === "box" && (
        <rect
          x="2"
          y="2"
          width="24"
          height="10"
          rx="2.5"
          fill="none"
          stroke={color}
          strokeWidth="1.25"
          strokeDasharray="3 2"
        />
      )}
      {style === "underline" && (
        <line x1="2" y1="10.5" x2="26" y2="10.5" stroke={color} strokeWidth="1.8" />
      )}
      {style === "dashed-underline" && (
        <line
          x1="2"
          y1="10.5"
          x2="26"
          y2="10.5"
          stroke={color}
          strokeWidth="1.8"
          strokeDasharray="5 3"
        />
      )}
      {style === "dotted-underline" && (
        <line
          x1="3"
          y1="10.5"
          x2="25"
          y2="10.5"
          stroke={color}
          strokeWidth="2"
          strokeDasharray="1.5 3.2"
          strokeLinecap="round"
        />
      )}
      {style === "double-underline" && (
        <>
          <line x1="2" y1="9" x2="26" y2="9" stroke={color} strokeWidth="1.35" />
          <line x1="2" y1="12" x2="26" y2="12" stroke={color} strokeWidth="1.35" />
        </>
      )}
      {style === "squiggly" && (
        <path
          d="M 2 10.5 L 5.5 8.5 L 9 11.5 L 12.5 8.5 L 16 11.5 L 19.5 8.5 L 23 11.5 L 26 9.5"
          fill="none"
          stroke={color}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <text
        x="14"
        y="8"
        textAnchor="middle"
        fontSize="7.5"
        fontWeight="600"
        fill="currentColor"
        opacity="0.72"
      >
        Aa
      </text>
    </svg>
  );
}
