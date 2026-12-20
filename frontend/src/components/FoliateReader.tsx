import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import "foliate-js/view.js";

import { api } from "../api/client";
import { compileMissingCfisForSection, findRangeInElement } from "../engine/anchorToCfi";
import { renderLinkOverlay, type CrossPageCapsule } from "../engine/LinkOverlay";
import { createOverlayerDrawFn } from "../engine/overlayerExt";
import { useReaderStore } from "../store/readerStore";
import { buildReaderIframeCSS, getMorandiColor } from "../themes/themes";
import type { Annotation, LegendStyle, TocItem } from "../types/api";
import { extractSentenceFromParagraph } from "../utils/textContext";
import { resolveAnnotationStyle } from "./AnnotationStyleSwatch";

export interface FoliateReaderHandle {
  goTo: (target: string | number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  turnPageIfPossible: () => Promise<boolean>;
  getVisibleParagraphs: () => Array<{ pid: string; text: string }>;
  highlightParagraph: (pid: string | null) => void;
  highlightWord: (pid: string | null, wordIndex: number, wordText: string) => void;
  scrollToParagraph: (pid: string) => boolean;
  searchBook: (
    query: string
  ) => Promise<Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }>>;
  clearSearch: () => void;
}

interface FoliateReaderProps {
  bookId: string;
  onScrollFade: (faded: boolean) => void;
  onParagraphPlayFrom?: (pid: string) => void;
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
  search?: (opts: { query: string }) => AsyncIterable<{
    label?: string;
    subitems?: Array<{ cfi: string; excerpt: string }>;
  }>;
  clearSearch?: () => void;
  lastLocation?: {
    cfi?: string;
    fraction?: number;
    tocItem?: { label?: string };
  };
  book?: {
    toc?: TocItem[];
    sections?: Array<{ load: () => Promise<string> }>;
  };
  renderer?: {
    setAttribute: (k: string, v: string) => void;
    setStyles?: (css: string | [string, string]) => void;
    getContents?: () => Array<{ index: number; doc: Document; overlayer?: unknown }>;
  };
}

function getCssHighlights(doc: Document): Map<string, unknown> | null {
  const win = doc.defaultView as (Window & { CSS?: { highlights?: Map<string, unknown> } }) | null;
  return win?.CSS?.highlights ?? null;
}

function getHighlightCtor(doc: Document): (new (...ranges: Range[]) => unknown) | null {
  const win = doc.defaultView as (Window & { Highlight?: new (...ranges: Range[]) => unknown }) | null;
  return win?.Highlight ?? null;
}

export const FoliateReader = forwardRef<FoliateReaderHandle, FoliateReaderProps>(
  function FoliateReader({ bookId, onScrollFade, onParagraphPlayFrom }, ref) {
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
    const paragraphNotes = useReaderStore((s) => s.paragraphNotes);
    const legendCategories = useReaderStore((s) => s.legendCategories);
    const savedVocabMap = useReaderStore((s) => s.savedVocabMap);
    const theme = useReaderStore((s) => s.theme);
    const mode = useReaderStore((s) => s.mode);
    const linkMode = useReaderStore((s) => s.linkMode);
    const fontSize = useReaderStore((s) => s.fontSize);
    const flow = useReaderStore((s) => s.flow);
    const selected = useReaderStore((s) => s.selected);
    const pendingLinkStart = useReaderStore((s) => s.pendingLinkStart);
    const pendingJump = useReaderStore((s) => s.pendingJump);
    const bilingualEnabled = useReaderStore((s) => s.bilingualEnabled);
    const vocabHighlightEnabled = useReaderStore((s) => s.vocabHighlightEnabled);
    const blindListening = useReaderStore((s) => s.blindListening);
    const shadowingBarOpen = useReaderStore((s) => s.shadowingBarOpen);

    const setSelected = useReaderStore((s) => s.setSelected);
    const setPendingSelection = useReaderStore((s) => s.setPendingSelection);
    const createLink = useReaderStore((s) => s.createLink);
    const cacheAnnotationCfis = useReaderStore((s) => s.cacheAnnotationCfis);
    const cacheLinkCfis = useReaderStore((s) => s.cacheLinkCfis);
    const saveReadingProgress = useReaderStore((s) => s.saveReadingProgress);
    const setTocItems = useReaderStore((s) => s.setTocItems);
    const setReaderLocation = useReaderStore((s) => s.setReaderLocation);
    const clearPendingJump = useReaderStore((s) => s.clearPendingJump);

    const stateRef = useRef({
      annotations,
      links,
      paragraphNotes,
      legendCategories,
      savedVocabMap,
      theme,
      mode,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
      bilingualEnabled,
      vocabHighlightEnabled,
      blindListening,
      shadowingBarOpen,
      onParagraphPlayFrom,
    });
    stateRef.current = {
      annotations,
      links,
      paragraphNotes,
      legendCategories,
      savedVocabMap,
      theme,
      mode,
      linkMode,
      fontSize,
      selected,
      pendingLinkStart,
      bilingualEnabled,
      vocabHighlightEnabled,
      blindListening,
      shadowingBarOpen,
      onParagraphPlayFrom,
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

    const syncBilingualAndVocabHighlights = useCallback(() => {
      const contents = viewRef.current?.renderer?.getContents?.() || [];
      for (const { index, doc } of contents) {
        // 1. CFI-safe bilingual paragraph attributes
        const paras = Array.from(doc.querySelectorAll("[data-pid]"));
        for (const el of paras) {
          const pid = el.getAttribute("data-pid") || "";
          if (!stateRef.current.bilingualEnabled) {
            el.removeAttribute("data-ear-zh");
            el.removeAttribute("data-ear-zh-open");
            continue;
          }
          const pn = stateRef.current.paragraphNotes.find(
            (p) => p.chapter_index === index && p.paragraph_id === pid && p.summary_zh
          );
          const annZh = stateRef.current.annotations.find(
            (a) => a.chapter_index === index && a.paragraph_id === pid && a.sentence_zh
          );
          const zhText = pn?.summary_zh || annZh?.sentence_zh || "";
          if (zhText) {
            el.setAttribute("data-ear-zh", zhText);
            if (!el.hasAttribute("data-ear-zh-open")) {
              el.setAttribute("data-ear-zh-open", "true");
            }
          } else {
            el.removeAttribute("data-ear-zh");
          }
        }

        // 2. Cross-book saved vocab CSS Custom Highlight API (zero DOM mutation)
        const registry = getCssHighlights(doc);
        const HighlightCtor = getHighlightCtor(doc);
        if (!registry || !HighlightCtor) continue;

        for (let lvl = 0; lvl <= 3; lvl++) {
          registry.delete(`ear-vocab-${lvl}`);
        }
        if (!stateRef.current.vocabHighlightEnabled) continue;

        const terms = Object.entries(stateRef.current.savedVocabMap);
        if (terms.length === 0) continue;

        const buckets: Record<number, Range[]> = { 0: [], 1: [], 2: [], 3: [] };
        const termMap = new Map<string, number>(terms);
        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const textNode = node as Text;
          const val = textNode.nodeValue || "";
          const wordRe = /\b[A-Za-z][A-Za-z'-]{2,}\b/g;
          let m: RegExpExecArray | null;
          while ((m = wordRe.exec(val)) !== null) {
            const mastery = termMap.get(m[0].toLowerCase());
            if (mastery !== undefined && mastery < 3) {
              const r = doc.createRange();
              r.setStart(textNode, m.index);
              r.setEnd(textNode, m.index + m[0].length);
              buckets[Math.min(3, Math.max(0, mastery))].push(r);
            }
          }
          node = walker.nextNode();
        }
        for (let lvl = 0; lvl <= 2; lvl++) {
          if (buckets[lvl].length > 0) {
            registry.set(`ear-vocab-${lvl}`, new HighlightCtor(...buckets[lvl]));
          }
        }
      }
    }, []);

    const syncAnnotationsToView = useCallback(async () => {
      const view = viewRef.current;
      if (!view) return;
      for (const cfi of Array.from(renderedCfisRef.current)) {
        try {
          await view.addAnnotation({ value: cfi }, true);
        } catch {
          // section may not be loaded
        }
      }
      renderedCfisRef.current.clear();

      // Sort longest-to-shortest so shorter word annotations render on top & hit-test first
      const sorted = [...stateRef.current.annotations]
        .filter((ann) => Boolean(ann.cfi) && isAnnVisible(ann))
        .sort((a, b) => b.exact.length - a.exact.length);

      for (const ann of sorted) {
        if (!ann.cfi) continue;
        try {
          renderedCfisRef.current.add(ann.cfi);
          await view.addAnnotation({ value: ann.cfi, id: ann.id });
        } catch {
          // section not currently mounted
        }
      }
      syncBilingualAndVocabHighlights();
      requestAnimationFrame(syncLinkOverlay);
    }, [isAnnVisible, syncBilingualAndVocabHighlights, syncLinkOverlay]);

    const collectVisibleParagraphs = useCallback((): Array<{ pid: string; text: string }> => {
      const contents = viewRef.current?.renderer?.getContents?.() || [];
      const stageRect = stageRef.current?.getBoundingClientRect();
      const out: Array<{ pid: string; text: string }> = [];
      for (const { doc } of contents) {
        const frameEl = doc.defaultView?.frameElement as HTMLElement | null;
        const frameRect = frameEl?.getBoundingClientRect();
        const nodes = doc.querySelectorAll("[data-pid], p");
        nodes.forEach((el, idx) => {
          const text = (el.textContent || "").replace(/\s+/g, " ").trim();
          if (!text) return;
          if (stageRect && frameRect) {
            const rect = el.getBoundingClientRect();
            const absLeft = frameRect.left + rect.left;
            const absRight = frameRect.left + rect.right;
            if (absRight < stageRect.left - 8 || absLeft > stageRect.right + 8) {
              return;
            }
          }
          out.push({ pid: el.getAttribute("data-pid") || `p-${idx}`, text });
        });
      }
      return out;
    }, []);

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
        async turnPageIfPossible() {
          const view = viewRef.current;
          if (!view) return false;
          const before = view.lastLocation?.cfi || "";
          await view.next();
          await new Promise((r) => setTimeout(r, 120));
          const after = view.lastLocation?.cfi || "";
          return Boolean(after && after !== before);
        },
        getVisibleParagraphs() {
          return collectVisibleParagraphs();
        },
        highlightParagraph(pid) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            doc.querySelectorAll("[data-tts-active]").forEach((el) => el.removeAttribute("data-tts-active"));
            if (!pid) {
              getCssHighlights(doc)?.delete("ear-tts-word");
              continue;
            }
            const target = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (target) {
              target.setAttribute("data-tts-active", "true");
              target.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }
          }
        },
        highlightWord(pid, wordIndex, wordText) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            const registry = getCssHighlights(doc);
            const HighlightCtor = getHighlightCtor(doc);
            if (!registry || !HighlightCtor) continue;
            if (!pid || wordIndex < 0 || !wordText) {
              registry.delete("ear-tts-word");
              continue;
            }
            const para = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (!para) continue;
            const cleanWord = wordText.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9'-]+$/g, "");
            if (!cleanWord) continue;
            const fullText = para.textContent || "";
            const words = fullText.split(/\s+/);
            // Approximate search near wordIndex ratio
            const approxChar = Math.floor(
              (wordIndex / Math.max(1, words.length)) * Math.max(0, fullText.length - 10)
            );
            const searchWindow = fullText.slice(Math.max(0, approxChar - 32));
            const relIdx = searchWindow.toLowerCase().indexOf(cleanWord.toLowerCase());
            const prefixHint =
              relIdx >= 0
                ? fullText.slice(Math.max(0, Math.max(0, approxChar - 32) + relIdx - 12), Math.max(0, approxChar - 32) + relIdx)
                : "";
            const range = findRangeInElement(para, cleanWord, prefixHint, "");
            if (range) {
              registry.set("ear-tts-word", new HighlightCtor(range));
            }
          }
        },
        scrollToParagraph(pid) {
          const contents = viewRef.current?.renderer?.getContents?.() || [];
          for (const { doc } of contents) {
            const target = doc.querySelector(`[data-pid="${CSS.escape(pid)}"]`);
            if (target) {
              target.scrollIntoView({ behavior: "smooth", block: "center" });
              return true;
            }
          }
          return false;
        },
        async searchBook(query) {
          const view = viewRef.current;
          if (!view?.search) return [];
          const out: Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }> = [];
          for await (const res of view.search({ query })) {
            if (res && typeof res === "object" && Array.isArray(res.subitems)) {
              out.push({
                label: res.label || "",
                subitems: res.subitems,
              });
            }
          }
          return out;
        },
        clearSearch() {
          viewRef.current?.clearSearch?.();
        },
      }),
      [collectVisibleParagraphs]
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
        const style = resolveAnnotationStyle(ann.category_key, ann.style, cat?.style);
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
          stateRef.current.mode,
          {
            bilingual: stateRef.current.bilingualEnabled,
            blindListening: stateRef.current.blindListening,
          }
        );
        view.renderer?.setStyles?.(css);

        const { annUpdates, linkUpdates } = compileMissingCfisForSection(
          view,
          doc,
          index,
          stateRef.current.annotations,
          stateRef.current.links
        );
        if (annUpdates.length > 0) await cacheAnnotationCfis(annUpdates);
        if (linkUpdates.length > 0) await cacheLinkCfis(linkUpdates);

        // Paragraph click handlers (bilingual collapse toggle, blind listening reveal, shadowing play-from)
        doc.addEventListener("click", (e) => {
          const target = e.target as Element | null;
          const paraEl = target?.closest?.("[data-pid]") as HTMLElement | null;
          if (!paraEl) return;
          const pid = paraEl.getAttribute("data-pid") || "";

          const sel = doc.defaultView?.getSelection();
          if (sel && !sel.isCollapsed) return;

          if (stateRef.current.blindListening) {
            const cur = paraEl.getAttribute("data-blind-revealed") === "true";
            paraEl.setAttribute("data-blind-revealed", cur ? "false" : "true");
          }
          if (stateRef.current.bilingualEnabled && paraEl.hasAttribute("data-ear-zh")) {
            const cur = paraEl.getAttribute("data-ear-zh-open") !== "false";
            paraEl.setAttribute("data-ear-zh-open", cur ? "false" : "true");
          }
          if (e.altKey || stateRef.current.shadowingBarOpen) {
            if (pid) stateRef.current.onParagraphPlayFrom?.(pid);
          }
        });

        const handleSel = () => {
          setTimeout(() => {
            const sel = doc.defaultView?.getSelection();
            if (!sel || sel.isCollapsed) {
              setPendingSelection(null);
              return;
            }
            const exact = sel.toString().trim();
            if (!exact || exact.length > 320) {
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
            const fullNodeText = (node?.textContent || "").replace(/\s+/g, " ").trim();
            const idxInNode = fullNodeText.indexOf(exact);
            const prefix = idxInNode >= 0 ? fullNodeText.slice(Math.max(0, idxInNode - 24), idxInNode) : "";
            const suffix =
              idxInNode >= 0 ? fullNodeText.slice(idxInNode + exact.length, idxInNode + exact.length + 24) : "";
            const contextSentence = extractSentenceFromParagraph(fullNodeText, exact);

            let cfi = "";
            try {
              cfi = view.getCFI(index, range);
            } catch {
              cfi = "";
            }

            if (stateRef.current.pendingLinkStart) {
              const start = stateRef.current.pendingLinkStart;
              void createLink({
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
              contextSentence,
              paragraphText: fullNodeText,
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
        if (!Number.isFinite(detail.fraction)) return;
        const pct = Math.round(detail.fraction * 100);
        const chapLabel = detail.tocItem?.label || "";
        setProgressText(`${chapLabel ? `${chapLabel} · ` : ""}${pct}%`);
        const contents = view.renderer?.getContents?.() || [];
        const activeIdx = contents[0]?.index ?? 0;
        const visPids = collectVisibleParagraphs().map((p) => p.pid);
        setReaderLocation(activeIdx, chapLabel, visPids);
        if (detail.cfi) {
          void saveReadingProgress({
            cfi: detail.cfi,
            fraction: detail.fraction,
            chapter_index: activeIdx,
          });
        }
        syncBilingualAndVocabHighlights();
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

          // Use same-origin chapter URLs for server-generated books. Some browsers
          // never fire a load event for Foliate's embedded blob: documents.
          if (activeBook && ["md", "txt", "pdf", "url"].includes(activeBook.source_type) && navigator.onLine) {
            view.book?.sections?.forEach((section, index) => {
              section.load = async () => `/api/books/${bookId}/reader/chapters/${index}`;
            });
          }

          setTocItems(Array.isArray(view.book?.toc) ? view.book!.toc! : []);

          if (view.renderer) {
            view.renderer.setAttribute("flow", flow);
            view.renderer.setAttribute("max-inline-size", "720px");
            view.renderer.setAttribute("max-column-count", "1");
            view.renderer.setAttribute("gap", "5%");
            view.renderer.setAttribute("margin", "36px");
          }

          const jumpTarget = pendingJump;
          const savedCfi = jumpTarget?.cfi || activeBook?.reading_progress?.cfi;
          if (jumpTarget?.cfi) {
            await view.init({ lastLocation: jumpTarget.cfi });
          } else if (jumpTarget?.chapterIndex !== undefined) {
            await view.init({ showTextStart: true });
            await view.goTo(jumpTarget.chapterIndex);
          } else {
            await view.init({ lastLocation: savedCfi, showTextStart: !savedCfi });
          }
          clearPendingJump();
          if (!disposed) setLoading(false);
        } catch (err) {
          if (!disposed) {
            setError(err instanceof Error ? err.message : "无法打开 EPUB 文件");
            setLoading(false);
          }
        }
      })();

      const handleResize = () => requestAnimationFrame(syncLinkOverlay);
      window.addEventListener("resize", handleResize);

      return () => {
        disposed = true;
        window.removeEventListener("resize", handleResize);
        try {
          view.close();
        } catch {
          // ignore
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId]);

    // Apply live theme, fontSize, flow, mode, bilingual, blindListening, vocabHighlight updates
    useEffect(() => {
      const view = viewRef.current;
      if (!view?.renderer) return;
      view.renderer.setAttribute("flow", flow);
      view.renderer.setStyles?.(
        buildReaderIframeCSS(theme, fontSize, mode, {
          bilingual: bilingualEnabled,
          blindListening,
        })
      );
      void syncAnnotationsToView();
    }, [
      theme,
      fontSize,
      flow,
      mode,
      bilingualEnabled,
      blindListening,
      vocabHighlightEnabled,
      savedVocabMap,
      paragraphNotes,
      annotations,
      legendCategories,
      selected,
      syncAnnotationsToView,
    ]);

    useEffect(() => {
      requestAnimationFrame(syncLinkOverlay);
    }, [links, linkMode, mode, theme, selected, syncLinkOverlay]);

    return (
      <div className="foliate-stage" ref={stageRef}>
        <div className="foliate-host" ref={hostRef} />
        <svg className="link-svg-layer" ref={svgRef} aria-hidden="true" />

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
              <span>{cap.direction === "prev" ? "前文:" : "下文:"}</span>
              <strong>{cap.remoteExact.slice(0, 18)}</strong>
            </button>
          ))}
        </div>

        {flow === "paginated" && (
          <>
            <button
              type="button"
              className="page-nav-zone prev"
              onClick={() => void viewRef.current?.prev()}
              aria-label="上一页"
            >
              <ChevronLeft size={22} />
            </button>
            <button
              type="button"
              className="page-nav-zone next"
              onClick={() => void viewRef.current?.next()}
              aria-label="下一页"
            >
              <ChevronRight size={22} />
            </button>
          </>
        )}

        {progressText && <div className="reader-progress-bar">{progressText}</div>}

        {loading && <div className="stage-overlay-msg">正在加载 EPUB 排版引擎…</div>}
        {error && <div className="stage-overlay-msg error">加载失败：{error}</div>}
      </div>
    );
  }
);
