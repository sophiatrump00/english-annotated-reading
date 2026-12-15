import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "foliate-js/view.js";

import { api } from "../api/client";
import { compileMissingCfisForSection } from "../engine/anchorToCfi";
import { renderLinkOverlay, type CrossPageCapsule } from "../engine/LinkOverlay";
import { createOverlayerDrawFn } from "../engine/overlayerExt";
import { useReaderStore } from "../store/readerStore";
import { buildReaderIframeCSS, getMorandiColor } from "../themes/themes";
import type { Annotation, LegendStyle } from "../types/api";

export interface FoliateReaderHandle {
  goTo: (target: string | number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  getVisibleParagraphs: () => Array<{ pid: string; text: string }>;
  highlightParagraph: (pid: string | null) => void;
}

interface FoliateReaderProps {
  bookId: string;
  onScrollFade: (faded: boolean) => void;
}

interface FoliateViewElement extends HTMLElement {
  open: (file: File) => Promise<void>;
  close: () => void;
  init: (opts: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  goTo: (target: string | number) => Promise<unknown>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  addAnnotation: (ann: { value: string; id?: string }, remove?: boolean) => Promise<unknown>;
  getCFI: (index: number, range: Range) => string;
  resolveNavigation: (target: string) => { index: number; anchor: (doc: Document) => Range | Element };
  renderer?: {
    setAttribute: (k: string, v: string) => void;
    setStyles?: (css: string | [string, string]) => void;
    getContents?: () => Array<{ index: number; doc: Document; overlayer?: unknown }>;
  };
}

export const FoliateReader = forwardRef<FoliateReaderHandle, FoliateReaderProps>(
  function FoliateReader({ bookId, onScrollFade }, ref) {
    const stageRef = useRef<HTMLDivElement | null>(null);
    const hostRef = useRef<HTMLDivElement | null>(null);
    const svgRef = useRef<SVGSVGElement | null>(null);
    const viewRef = useRef<FoliateViewElement | null>(null);
    const renderedCfisRef = useRef<Set<string>>(new Set());

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [progressText, setProgressText] = useState("");
    const [capsules, setCapsules] = useState<CrossPageCapsule[]>([]);

    const activeBook = useReaderStore((s) => s.activeBook);
    const annotations = useReaderStore((s) => s.annotations);
    const links = useReaderStore((s) => s.links);
    const legendCategories = useReaderStore((s) => s.legendCategories);
    const theme = useReaderStore((s) => s.theme);
    const mode = useReaderStore((s) => s.mode);
    const linkMode = useReaderStore((s) => s.linkMode);
    const fontSize = useReaderStore((s) => s.fontSize);
    const flow = useReaderStore((s) => s.flow);
    const selected = useReaderStore((s) => s.selected);
    const setSelected = useReaderStore((s) => s.setSelected);
    const setPendingSelection = useReaderStore((s) => s.setPendingSelection);
    const pendingLinkStart = useReaderStore((s) => s.pendingLinkStart);
    const createLink = useReaderStore((s) => s.createLink);
    const cacheAnnotationCfis = useReaderStore((s) => s.cacheAnnotationCfis);
    const cacheLinkCfis = useReaderStore((s) => s.cacheLinkCfis);
    const saveReadingProgress = useReaderStore((s) => s.saveReadingProgress);

    // Keep fresh state refs for iframe event listeners
    const stateRef = useRef({
      annotations,
      links,
      legendCategories,
      theme,
      mode,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
    });
    stateRef.current = {
      annotations,
      links,
      legendCategories,
      theme,
      mode,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
    };

    const isAnnVisible = useCallback((ann: Annotation): boolean => {
      const cat = stateRef.current.legendCategories.find((c) => c.category_key === ann.category_key);
      if (cat) {
        if (!cat.visible) return false;
        return stateRef.current.mode === "immersive" ? cat.show_in_immersive : cat.show_in_intensive;
      }
      return true;
    }, []);

    const syncLinkOverlay = useCallback(() => {
      if (!svgRef.current || !stageRef.current || !viewRef.current) return;
      const caps = renderLinkOverlay({
        svgEl: svgRef.current,
        stageEl: stageRef.current,
        view: viewRef.current,
        links: stateRef.current.links,
        mode: stateRef.current.mode,
        linkMode: stateRef.current.linkMode,
        theme: stateRef.current.theme,
        selectedLinkId: stateRef.current.selected?.kind === "link" ? stateRef.current.selected.id : null,
        onSelectLink: (linkId) => setSelected({ kind: "link", id: linkId }),
      });
      setCapsules(caps);
    }, [setSelected]);

    const syncAnnotationsToView = useCallback(async () => {
      const view = viewRef.current;
      if (!view) return;
      // Clear previously rendered CFIs
      for (const cfi of Array.from(renderedCfisRef.current)) {
        try {
          await view.addAnnotation({ value: cfi }, true);
        } catch {
          // section may not be loaded
        }
      }
      renderedCfisRef.current.clear();

      for (const ann of stateRef.current.annotations) {
        if (!ann.cfi || !isAnnVisible(ann)) continue;
        try {
          renderedCfisRef.current.add(ann.cfi);
          await view.addAnnotation({ value: ann.cfi, id: ann.id });
        } catch {
          // section not currently mounted; will render on load
        }
      }
      requestAnimationFrame(syncLinkOverlay);
    }, [isAnnVisible, syncLinkOverlay]);

    useImperativeHandle(
      ref,
      () => ({
        async goTo(target) {
          await viewRef.current?.goTo(target);
        },
        async next() {
          await viewRef.current?.next();
        },
        async prev() {
          await viewRef.current?.prev();
        },
        getVisibleParagraphs() {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          const out: Array<{ pid: string; text: string }> = [];
          for (const { doc } of contents) {
            const nodes = doc.querySelectorAll("[data-pid], p");
            nodes.forEach((el, idx) => {
              const text = (el.textContent || "").replace(/\s+/g, " ").trim();
              if (text) {
                out.push({ pid: el.getAttribute("data-pid") || `p-${idx}`, text });
              }
            });
          }
          return out;
        },
        highlightParagraph(pid) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            doc.querySelectorAll("[data-tts-active]").forEach((el) => el.removeAttribute("data-tts-active"));
            if (pid) {
              const target = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
              if (target) {
                target.setAttribute("data-tts-active", "true");
                target.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }
            }
          }
        },
      }),
      []
    );

    // Mount foliate-view when bookId changes
    useEffect(() => {
      let disposed = false;
      const host = hostRef.current;
      if (!host) return;
      host.innerHTML = "";
      renderedCfisRef.current.clear();
      setLoading(true);
      setError(null);

      const view = document.createElement("foliate-view") as FoliateViewElement;
      view.style.display = "block";
      view.style.width = "100%";
      view.style.height = "100%";
      viewRef.current = view;
      host.appendChild(view);

      const handleDrawAnnotation = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        const { draw, annotation } = detail;
        const ann = stateRef.current.annotations.find((a) => a.cfi === annotation.value);
        if (!ann) return;
        const cat = stateRef.current.legendCategories.find((c) => c.category_key === ann.category_key);
        const style = (ann.style || cat?.style || "underline") as LegendStyle;
        const color = getMorandiColor(stateRef.current.theme, ann.category_key, cat?.color);
        const isSel =
          stateRef.current.selected?.kind === "annotation" && stateRef.current.selected.id === ann.id;
        draw(createOverlayerDrawFn(style), {
          color,
          mode: stateRef.current.mode,
          selected: isSel,
          style,
        });
      };

      const handleShowAnnotation = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        const ann = stateRef.current.annotations.find((a) => a.cfi === detail.value);
        if (ann) {
          setSelected({ kind: "annotation", id: ann.id });
          setPendingSelection(null);
        }
      };

      const handleLoad = async (ev: Event) => {
        const { doc, index } = (ev as CustomEvent).detail as { doc: Document; index: number };
        const css = buildReaderIframeCSS(
          stateRef.current.theme,
          stateRef.current.fontSize,
          stateRef.current.mode
        );
        view.renderer?.setStyles?.(css);

        // Compile missing Anchor -> CFI lazily and persist to PostgreSQL
        const { annUpdates, linkUpdates } = compileMissingCfisForSection(
          view,
          doc,
          index,
          stateRef.current.annotations,
          stateRef.current.links
        );
        if (annUpdates.length > 0) {
          await cacheAnnotationCfis(annUpdates);
        }
        if (linkUpdates.length > 0) {
          await cacheLinkCfis(linkUpdates);
        }

        // Bind selection menu + scroll fade inside iframe document
        const handleSel = () => {
          setTimeout(() => {
            const sel = doc.defaultView?.getSelection();
            if (!sel || sel.isCollapsed) {
              setPendingSelection(null);
              return;
            }
            const exact = sel.toString().trim();
            if (!exact || exact.length > 260) {
              setPendingSelection(null);
              return;
            }
            const range = sel.getRangeAt(0);
            let node: Node | null = range.startContainer;
            let pid = "";
            while (node && node !== doc.body) {
              if (node instanceof doc.defaultView!.Element && node.hasAttribute("data-pid")) {
                pid = node.getAttribute("data-pid") || "";
                break;
              }
              node = node.parentNode;
            }
            const fullNodeText = node?.textContent || "";
            const idxInNode = fullNodeText.indexOf(exact);
            const prefix = idxInNode >= 0 ? fullNodeText.slice(Math.max(0, idxInNode - 24), idxInNode) : "";
            const suffix =
              idxInNode >= 0 ? fullNodeText.slice(idxInNode + exact.length, idxInNode + exact.length + 24) : "";

            let cfi = "";
            try {
              cfi = view.getCFI(index, range);
            } catch {
              cfi = "";
            }

            if (stateRef.current.pendingLinkStart) {
              const start = stateRef.current.pendingLinkStart;
              createLink({
                link_type: "user_link",
                label: `${start.exact} → ${exact}`,
                line_style: "solid",
                from_chapter: start.chapterIndex,
                from_pid: start.paragraphId,
                from_exact: start.exact,
                from_prefix: start.prefix,
                from_suffix: start.suffix,
                from_cfi: start.cfi,
                to_chapter: index,
                to_pid: pid,
                to_exact: exact,
                to_prefix: prefix,
                to_suffix: suffix,
                to_cfi: cfi,
                note: "阅读过程中手动创建的语义连线。",
              });
              sel.removeAllRanges();
              return;
            }

            const frameEl = doc.defaultView?.frameElement as HTMLElement | null;
            const frameRect = frameEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
            const r = range.getBoundingClientRect();
            setPendingSelection({
              chapterIndex: index,
              paragraphId: pid,
              exact,
              prefix,
              suffix,
              cfi,
              rect: {
                left: frameRect.left + r.left,
                top: frameRect.top + r.top,
                width: r.width,
                height: r.height,
              },
            });
          }, 15);
        };

        doc.addEventListener("mouseup", handleSel);
        doc.addEventListener("touchend", handleSel);

        let lastScroll = 0;
        doc.addEventListener(
          "scroll",
          () => {
            const cur = doc.documentElement.scrollTop || doc.body.scrollTop || 0;
            if (cur > lastScroll + 12 && cur > 60) onScrollFade(true);
            else if (cur < lastScroll - 12 || cur <= 30) onScrollFade(false);
            lastScroll = cur;
            requestAnimationFrame(syncLinkOverlay);
          },
          { passive: true }
        );

        await syncAnnotationsToView();
      };

      const handleRelocate = (ev: Event) => {
        const detail = (ev as CustomEvent).detail;
        const pct = typeof detail.fraction === "number" ? Math.round(detail.fraction * 100) : 0;
        const chapTitle = detail.tocItem?.label ? `${detail.tocItem.label} · ` : "";
        setProgressText(`${chapTitle}${pct}%`);
        if (detail.cfi) {
          saveReadingProgress({ cfi: detail.cfi, fraction: detail.fraction });
        }
        requestAnimationFrame(syncLinkOverlay);
      };

      view.addEventListener("draw-annotation", handleDrawAnnotation);
      view.addEventListener("show-annotation", handleShowAnnotation);
      view.addEventListener("load", handleLoad);
      view.addEventListener("relocate", handleRelocate);

      (async () => {
        try {
          const epubFile = await api.fetchEpubFile(bookId);
          if (disposed) return;
          await view.open(epubFile);
          if (disposed) return;

          if (view.renderer) {
            view.renderer.setAttribute("flow", flow);
            view.renderer.setAttribute("max-inline-size", "740px");
            view.renderer.setAttribute("max-column-count", "1");
            view.renderer.setAttribute("gap", "5%");
            view.renderer.setAttribute("margin", "36px");
          }

          const savedCfi = activeBook?.reading_progress?.cfi;
          await view.init({ lastLocation: savedCfi, showTextStart: !savedCfi });
          if (!disposed) setLoading(false);
        } catch (err) {
          if (!disposed) {
            setError(err instanceof Error ? err.message : "无法打开 EPUB 文件");
            setLoading(false);
          }
        }
      })();

      const handleKey = (e: KeyboardEvent) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        if (e.key === "ArrowRight") view.next();
        if (e.key === "ArrowLeft") view.prev();
      };
      const handleResize = () => requestAnimationFrame(syncLinkOverlay);
      window.addEventListener("keydown", handleKey);
      window.addEventListener("resize", handleResize);

      return () => {
        disposed = true;
        window.removeEventListener("keydown", handleKey);
        window.removeEventListener("resize", handleResize);
        try {
          view.close();
        } catch {
          // ignore
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId]);

    // Apply live theme, fontSize, flow, mode, linkMode, annotation/legend updates
    useEffect(() => {
      const view = viewRef.current;
      if (!view?.renderer) return;
      view.renderer.setAttribute("flow", flow);
      view.renderer.setStyles?.(buildReaderIframeCSS(theme, fontSize, mode));
      syncAnnotationsToView();
    }, [theme, fontSize, flow, mode, annotations, legendCategories, selected, syncAnnotationsToView]);

    useEffect(() => {
      requestAnimationFrame(syncLinkOverlay);
    }, [links, linkMode, mode, theme, selected, syncLinkOverlay]);

    return (
      <div className="foliate-stage" ref={stageRef}>
        <div className="foliate-host" ref={hostRef} />
        <svg className="link-svg-layer" ref={svgRef} aria-hidden="true" />

        {/* 跨页方向胶囊 */}
        <div className="cross-page-layer">
          {capsules.map((cap) => (
            <button
              key={cap.linkId}
              type="button"
              className="cross-capsule-btn"
              style={{ left: cap.x, top: cap.y, borderColor: cap.color }}
              onClick={() => setSelected({ kind: "link", id: cap.linkId })}
              title={cap.label}
            >
              <span>{cap.direction === "prev" ? "↖ 见前文:" : "↘ 见下文:"}</span>
              <strong>{cap.remoteExact.slice(0, 18)}</strong>
            </button>
          ))}
        </div>

        {flow === "paginated" && (
          <>
            <button
              type="button"
              className="page-nav-zone prev"
              onClick={() => viewRef.current?.prev()}
              aria-label="上一页"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              className="page-nav-zone next"
              onClick={() => viewRef.current?.next()}
              aria-label="下一页"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}

        {progressText && <div className="reader-progress-bar">{progressText}</div>}

        {loading && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "var(--ink-muted)" }}>
            正在加载 EPUB 排版引擎…
          </div>
        )}
        {error && (
          <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "var(--danger)" }}>
            加载失败：{error}
          </div>
        )}
      </div>
    );
  }
);
