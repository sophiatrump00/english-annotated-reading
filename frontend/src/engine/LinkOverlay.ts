import { getMorandiColor } from "../themes/themes";
import type { LinkItem, LinkMode, ReadingMode, ThemeId } from "../types/api";
import { resolveAnchorRangeInDoc } from "./anchorToCfi";

export interface StagePoint {
  x: number;
  y: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  chapterIndex: number;
}

export interface CrossPageCapsule {
  linkId: string;
  x: number;
  y: number;
  direction: "prev" | "next";
  remoteExact: string;
  targetCfi: string | null;
  targetChapter: number;
  label: string;
  color: string;
}

export interface ComputedLinkVisual {
  link: LinkItem;
  fromPt: StagePoint | null;
  toPt: StagePoint | null;
  color: string;
}

interface FoliateContentEntry {
  index: number;
  doc: Document;
}

interface FoliateViewOverlayHost {
  renderer?: {
    getContents?: () => FoliateContentEntry[];
  };
  resolveNavigation?: (target: string) => { index: number; anchor: (doc: Document) => Range | Element };
}

function getEndpointPoint(
  view: FoliateViewOverlayHost,
  contents: FoliateContentEntry[],
  stageRect: DOMRect,
  chapterIndex: number,
  spineIndex: number,
  pid: string,
  exact: string,
  prefix: string,
  suffix: string,
  cfi: string | null
): StagePoint | null {
  let targetEntry = contents.find((c) => c.index === spineIndex) ?? contents.find((c) => c.index === chapterIndex);
  let range: Range | null = null;

  if (cfi && view.resolveNavigation) {
    try {
      const resolved = view.resolveNavigation(cfi);
      if (resolved) {
        targetEntry = contents.find((c) => c.index === resolved.index) ?? targetEntry;
        if (targetEntry?.doc) {
          const frag = resolved.anchor(targetEntry.doc);
          if (frag instanceof Range) {
            range = frag;
          } else if (frag) {
            range = targetEntry.doc.createRange();
            range.selectNodeContents(frag);
          }
        }
      }
    } catch {
      // fall back to DOM pid lookup
    }
  }

  if (!range && targetEntry?.doc) {
    range = resolveAnchorRangeInDoc(targetEntry.doc, pid, exact, prefix, suffix);
  }
  if (!range || !targetEntry?.doc) return null;

  const frameEl = targetEntry.doc.defaultView?.frameElement as HTMLElement | null;
  if (!frameEl) return null;
  const frameRect = frameEl.getBoundingClientRect();
  const rects = Array.from(range.getClientRects());
  const firstRect = rects[0] || range.getBoundingClientRect();
  if (!firstRect || (firstRect.width === 0 && firstRect.height === 0)) return null;

  const left = frameRect.left + firstRect.left - stageRect.left;
  const right = frameRect.left + firstRect.right - stageRect.left;
  const top = frameRect.top + firstRect.top - stageRect.top;
  const bottom = frameRect.top + firstRect.bottom - stageRect.top;
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;

  // Check if endpoint actually lies on the currently visible page viewport
  if (x < -8 || x > stageRect.width + 8 || y < -8 || y > stageRect.height + 8) {
    return null;
  }

  return { x, y, top, bottom, left, right, chapterIndex: targetEntry.index };
}

export function renderLinkOverlay(params: {
  svgEl: SVGSVGElement;
  stageEl: HTMLElement;
  view: FoliateViewOverlayHost;
  links: LinkItem[];
  mode: ReadingMode;
  linkMode: LinkMode;
  theme: ThemeId;
  selectedLinkId: string | null;
  onSelectLink: (linkId: string) => void;
  chapterToSpine?: Record<string, number>;
}): CrossPageCapsule[] {
  const { svgEl, stageEl, view, links, mode, linkMode, theme, selectedLinkId, onSelectLink, chapterToSpine } = params;
  const toSpine = (ch: number) =>
    chapterToSpine && Object.prototype.hasOwnProperty.call(chapterToSpine, String(ch))
      ? chapterToSpine[String(ch)]
      : ch;
  svgEl.innerHTML = "";
  if (mode !== "intensive" || !view.renderer?.getContents) {
    return [];
  }

  const contents = view.renderer.getContents();
  if (!contents || contents.length === 0) return [];

  const stageRect = stageEl.getBoundingClientRect();
  svgEl.setAttribute("viewBox", `0 0 ${stageRect.width} ${stageRect.height}`);

  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  const capsules: CrossPageCapsule[] = [];

  links.forEach((lnk, idx) => {
    const color =
      lnk.link_type === "syntax_sv"
        ? getMorandiColor(theme, "syntax", lnk.color)
        : lnk.link_type === "discourse" || lnk.link_type === "foreshadow"
        ? getMorandiColor(theme, "idiom", lnk.color)
        : getMorandiColor(theme, "vocab", lnk.color);

    const fromPt = getEndpointPoint(
      view,
      contents,
      stageRect,
      lnk.from_chapter,
      toSpine(lnk.from_chapter),
      lnk.from_pid,
      lnk.from_exact,
      lnk.from_prefix,
      lnk.from_suffix,
      lnk.from_cfi
    );
    const toPt = getEndpointPoint(
      view,
      contents,
      stageRect,
      lnk.to_chapter,
      toSpine(lnk.to_chapter),
      lnk.to_pid,
      lnk.to_exact,
      lnk.to_prefix,
      lnk.to_suffix,
      lnk.to_cfi
    );

    // Cross-page or cross-chapter degradation -> directional capsule
    if (fromPt && !toPt) {
      capsules.push({
        linkId: lnk.id,
        x: Math.min(stageRect.width - 150, Math.max(10, fromPt.right + 6)),
        y: Math.max(12, fromPt.top - 4),
        direction: "next",
        remoteExact: lnk.to_exact,
        targetCfi: lnk.to_cfi,
        targetChapter: lnk.to_chapter,
        label: lnk.label,
        color,
      });
      return;
    }
    if (!fromPt && toPt) {
      capsules.push({
        linkId: lnk.id,
        x: Math.min(stageRect.width - 150, Math.max(10, toPt.right + 6)),
        y: Math.max(12, toPt.top - 4),
        direction: "prev",
        remoteExact: lnk.from_exact,
        targetCfi: lnk.from_cfi,
        targetChapter: lnk.from_chapter,
        label: lnk.label,
        color,
      });
      return;
    }

    if (!fromPt || !toPt) return;

    const markerId = `ear-arrow-${idx}`;
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    marker.setAttribute("id", markerId);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "7");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "5.5");
    marker.setAttribute("markerHeight", "5.5");
    marker.setAttribute("orient", "auto-start-reverse");
    const mPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    mPath.setAttribute("d", "M 0 1.5 L 8 5 L 0 8.5 z");
    mPath.setAttribute("fill", color);
    marker.appendChild(mPath);
    defs.appendChild(marker);

    const x1 = fromPt.x;
    const y1 = fromPt.bottom + 1.5;
    const x2 = toPt.x;
    const y2 = toPt.top - 1.5;
    const dy = y2 - y1;
    const bow = Math.abs(dy) < 26 ? -24 : Math.min(46, Math.max(20, Math.abs(x2 - x1) * 0.25));
    const cx1 = x1 + (Math.abs(dy) < 26 ? 0 : bow);
    const cy1 = y1 + (Math.abs(dy) < 26 ? bow : dy * 0.35);
    const cx2 = x2 + (Math.abs(dy) < 26 ? 0 : bow);
    const cy2 = y2 - (Math.abs(dy) < 26 ? -bow : dy * 0.35);
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    const isSelected = selectedLinkId === lnk.id;
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");

    const arc = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arc.setAttribute("d", d);
    arc.setAttribute("fill", "none");
    arc.setAttribute("stroke", color);
    arc.setAttribute("stroke-width", isSelected ? "2.1" : "1.45");
    if (lnk.line_style === "dashed") arc.setAttribute("stroke-dasharray", "5 4");
    arc.setAttribute("marker-end", `url(#${markerId})`);
    arc.style.opacity = isSelected ? "0.95" : linkMode === "always-faint" ? "0.36" : "0";
    arc.style.transition = "opacity 160ms ease";

    const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.setAttribute("d", d);
    hit.setAttribute("fill", "none");
    hit.setAttribute("stroke", "transparent");
    hit.setAttribute("stroke-width", "14");
    hit.classList.add("link-hit");

    const dot1 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot1.setAttribute("cx", String(x1));
    dot1.setAttribute("cy", String(y1 - 2));
    dot1.setAttribute("r", isSelected ? "4.2" : "3.2");
    dot1.setAttribute("fill", color);
    dot1.style.opacity = isSelected ? "1" : "0.68";
    dot1.classList.add("link-dot");

    const dot2 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot2.setAttribute("cx", String(x2));
    dot2.setAttribute("cy", String(y2 + 2));
    dot2.setAttribute("r", isSelected ? "4.2" : "3.2");
    dot2.setAttribute("fill", color);
    dot2.style.opacity = isSelected ? "1" : "0.68";
    dot2.classList.add("link-dot");

    const showArc = () => {
      arc.style.opacity = "0.92";
      dot1.style.opacity = "1";
      dot2.style.opacity = "1";
    };
    const hideArc = () => {
      if (!isSelected) {
        arc.style.opacity = linkMode === "always-faint" ? "0.36" : "0";
        dot1.style.opacity = "0.68";
        dot2.style.opacity = "0.68";
      }
    };
    const clickHandler = (ev: Event) => {
      ev.stopPropagation();
      onSelectLink(lnk.id);
    };

    [hit, dot1, dot2].forEach((el) => {
      el.addEventListener("mouseenter", showArc);
      el.addEventListener("mouseleave", hideArc);
      el.addEventListener("click", clickHandler);
    });

    g.appendChild(arc);
    g.appendChild(hit);
    g.appendChild(dot1);
    g.appendChild(dot2);
    svgEl.appendChild(g);
  });

  svgEl.prepend(defs);
  return capsules;
}
