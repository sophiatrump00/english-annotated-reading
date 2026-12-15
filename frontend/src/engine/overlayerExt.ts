import type { LegendStyle, ReadingMode } from "../types/api";

export interface RectBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface DrawOptions {
  color: string;
  mode: ReadingMode;
  selected?: boolean;
  style: LegendStyle;
}

function svgEl(tag: string): SVGElement {
  return document.createElementNS("http://www.w3.org/2000/svg", tag);
}

/**
 * Extended SVG Overlayer draw factory supporting all 7 annotation styles
 * with subtle reduced-saturation/thickness rendering in immersive mode.
 */
export function createOverlayerDrawFn(style: LegendStyle) {
  return (rects: RectBox[], opts: DrawOptions): SVGElement => {
    const { color = "#5C7C99", mode = "intensive", selected = false } = opts;
    const g = svgEl("g");
    const baseOpacity = mode === "immersive" ? 0.56 : 0.92;
    const strokeWidth = mode === "immersive" ? 1.2 : 1.75;

    if (selected) {
      for (const r of rects) {
        const bg = svgEl("rect");
        bg.setAttribute("x", String(r.left - 1));
        bg.setAttribute("y", String(r.top - 1));
        bg.setAttribute("width", String(r.width + 2));
        bg.setAttribute("height", String(r.height + 2));
        bg.setAttribute("rx", "3");
        bg.setAttribute("fill", color);
        bg.style.opacity = "0.18";
        g.appendChild(bg);
      }
    }

    if (style === "highlight") {
      g.setAttribute("fill", color);
      g.style.opacity = mode === "immersive" ? "0.10" : "0.20";
      for (const r of rects) {
        const el = svgEl("rect");
        el.setAttribute("x", String(r.left));
        el.setAttribute("y", String(r.top));
        el.setAttribute("width", String(r.width));
        el.setAttribute("height", String(r.height));
        el.setAttribute("rx", "3");
        g.appendChild(el);
      }
      return g;
    }

    if (style === "box") {
      g.setAttribute("fill", "none");
      g.setAttribute("stroke", color);
      g.setAttribute("stroke-width", String(mode === "immersive" ? 0.95 : 1.25));
      g.setAttribute("stroke-dasharray", "3 2.5");
      g.style.opacity = String(baseOpacity);
      for (const r of rects) {
        const el = svgEl("rect");
        el.setAttribute("x", String(r.left - 1));
        el.setAttribute("y", String(r.top));
        el.setAttribute("width", String(r.width + 2));
        el.setAttribute("height", String(r.height));
        el.setAttribute("rx", "3");
        g.appendChild(el);
      }
      return g;
    }

    if (style === "squiggly") {
      g.setAttribute("fill", "none");
      g.setAttribute("stroke", color);
      g.setAttribute("stroke-width", String(mode === "immersive" ? 1.15 : 1.5));
      g.style.opacity = String(baseOpacity);
      const amp = 2.0;
      const step = 4.5;
      for (const r of rects) {
        const n = Math.max(2, Math.round(r.width / step));
        const dx = r.width / n;
        let d = `M ${r.left.toFixed(1)} ${(r.bottom - 0.5).toFixed(1)}`;
        for (let i = 0; i < n; i++) {
          d += ` l ${dx.toFixed(2)} ${i % 2 === 0 ? amp : -amp}`;
        }
        const path = svgEl("path");
        path.setAttribute("d", d);
        g.appendChild(path);
      }
      return g;
    }

    if (style === "double-underline") {
      g.setAttribute("fill", "none");
      g.setAttribute("stroke", color);
      g.setAttribute("stroke-width", String(mode === "immersive" ? 0.95 : 1.25));
      g.style.opacity = String(baseOpacity);
      for (const r of rects) {
        const l1 = svgEl("line");
        l1.setAttribute("x1", String(r.left));
        l1.setAttribute("x2", String(r.right));
        l1.setAttribute("y1", String(r.bottom - 1.5));
        l1.setAttribute("y2", String(r.bottom - 1.5));
        const l2 = svgEl("line");
        l2.setAttribute("x1", String(r.left));
        l2.setAttribute("x2", String(r.right));
        l2.setAttribute("y1", String(r.bottom + 1.5));
        l2.setAttribute("y2", String(r.bottom + 1.5));
        g.appendChild(l1);
        g.appendChild(l2);
      }
      return g;
    }

    // underline | dashed-underline | dotted-underline
    g.setAttribute("fill", "none");
    g.setAttribute("stroke", color);
    g.setAttribute("stroke-width", String(strokeWidth));
    g.style.opacity = String(baseOpacity);
    if (style === "dashed-underline") {
      g.setAttribute("stroke-dasharray", "5 3.5");
    } else if (style === "dotted-underline") {
      g.setAttribute("stroke-dasharray", "1.6 3");
      g.setAttribute("stroke-linecap", "round");
    }

    for (const r of rects) {
      const line = svgEl("line");
      line.setAttribute("x1", String(r.left));
      line.setAttribute("x2", String(r.right));
      line.setAttribute("y1", String(r.bottom - 0.5));
      line.setAttribute("y2", String(r.bottom - 0.5));
      g.appendChild(line);
    }
    return g;
  };
}
