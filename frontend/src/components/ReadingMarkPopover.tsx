import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, BookmarkPlus, Check, Pencil, Plus, Star, Volume2, X } from "lucide-react";
import { api } from "../api/client";
import { useReaderStore, type MarkTarget, type QuickCardTarget } from "../store/readerStore";
import type { Annotation, MarkScope, VocabItem } from "../types/api";
import { MarkScopeSelect } from "./MarkScopeSelect";

interface Props {
  target: QuickCardTarget;
  matches: MarkTarget[];
  onSpeakWord: (text: string) => void;
}

export function ReadingMarkPopover({ target, matches, onSpeakWord }: Props) {
  const book = useReaderStore((s) => s.activeBook)!;
  const annotations = useReaderStore((s) => s.annotations);
  const categories = useReaderStore((s) => s.legendCategories);
  const [part, setPart] = useState(0);
  const [entries, setEntries] = useState<VocabItem[]>([]);
  const added = useRef(new Map<string, string[]>());
  const [chosen, setChosen] = useState("");
  const [mode, setMode] = useState<"read" | "edit" | "add" | "remove">("read");
  const [gloss, setGloss] = useState("");
  const [note, setNote] = useState("");
  const editingVersion = useRef<string>();
  const [scope, setScope] = useState<MarkScope>("global");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const { selection, ids } = matches[part] ?? matches[0];
  const selectedEntry = entries.find((a) => a.id === chosen) ?? entries[0];
  const localEntry = selectedEntry && annotations.find((a) => a.id === selectedEntry.id);
  const ann = localEntry ? { ...selectedEntry, ...localEntry } : selectedEntry;
  const mastered = ann?.mastery_level >= 3;
  const sourceHere = ann?.book_id === book.id;
  const { setQuickCardTarget, showToast, updateAnnotation, deleteAnnotation, createAnnotation } = useReaderStore.getState();
  const close = () => {
    if (useReaderStore.getState().quickCardTarget === target) setQuickCardTarget(null);
  };

  useEffect(() => {
    let stale = false;
    const local = useReaderStore.getState().annotations;
    const allIds = [...ids, ...(added.current.get(selection.cfi) ?? [])];
    const here = local.filter((a) => allIds.includes(a.id)).map((a) => ({ ...a, book_title: book.title }));
    const rank = (a: Annotation) =>
      (a.mastery_level >= 3 ? 10 : 0) +
      (a.book_id === book.id && a.chapter_index === selection.chapterIndex &&
        (a.cfi === selection.cfi || (a.paragraph_id === selection.paragraphId && a.context_sentence === selection.contextSentence))
        ? 0 : a.book_id === book.id ? 1 : 2);
    const sorted = (rows: VocabItem[]) => rows.sort((a, b) => rank(a) - rank(b));
    setChosen("");
    setEntries(sorted(here));
    setError("");
    const missing = allIds.filter((id) => !here.some((a) => a.id === id));
    setLoading(!!missing.length);
    if (!missing.length) return;
    api.getReadingMarks(book.id, missing).then((rows) => {
      if (stale) return;
      setEntries((current) => sorted([...current, ...rows]));
      if (rows.length !== missing.length) void useReaderStore.getState().refreshSavedVocabMap();
    }).catch(() => {
      if (!stale) setError("未能加载其他章节的标记，请检查连接后重试。");
    }).finally(() => {
      if (!stale) setLoading(false);
    });
    return () => { stale = true; };
  }, [book.id, book.title, ids, selection, retry]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const position = () => {
      const { top, left, height } = target.rect;
      const below = top + height + 8;
      const y = below + el.offsetHeight < window.innerHeight - 8 ? below : top - el.offsetHeight - 8;
      el.style.top = `${Math.max(52, Math.min(window.innerHeight - el.offsetHeight - 8, y))}px`;
      el.style.left = `${Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, left))}px`;
    };
    const observer = new ResizeObserver(position);
    observer.observe(el);
    position();
    window.addEventListener("resize", position);
    const outside = (e: PointerEvent) => { if (!el.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", outside);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside);
    };
  }, [target]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error && e.message === "conflict"
        ? "这条标记已在其他地方修改，请重新打开后再编辑。"
        : "操作未完成，请检查连接后重试。");
    } finally {
      setBusy(false);
    }
  }

  async function patch(fields: Partial<Annotation>) {
    const updated = await updateAnnotation(ann.id, {
      ...fields,
      ...(fields.note !== undefined ? { expected_updated_at: editingVersion.current } : {}),
    });
    setEntries((rows) => rows.map((row) => row.id === updated.id ? { ...row, ...updated } : row));
    if (fields.sync_scope === "book" && !sourceHere) {
      showToast(`已改为仅在《${ann.book_title}》中标记`);
      close();
    }
  }

  function start(next: "add" | "edit") {
    editingVersion.current = ann.updated_at;
    setGloss(next === "edit" ? ann.short_gloss : "");
    setNote(next === "edit" ? ann.note : "");
    setScope(ann.sync_scope);
    setChosen(ann.id);
    setMode(next);
  }

  async function save() {
    if (mode === "add") {
      const result = await createAnnotation({
        chapter_index: selection.chapterIndex, paragraph_id: selection.paragraphId,
        exact: selection.exact, prefix: selection.prefix, suffix: selection.suffix,
        context_sentence: selection.contextSentence, cfi: selection.cfi || null,
        short_gloss: gloss.trim(), note: note.trim(), sync_scope: scope,
        category_key: ann.category_key, style: ann.style,
      }, false);
      added.current.set(selection.cfi, [...(added.current.get(selection.cfi) ?? []), result.id]);
      setEntries((rows) => [{ ...result, book_title: book.title }, ...rows]);
      setChosen(result.id);
      showToast("已保存本句的新义项");
    } else {
      await patch({ short_gloss: gloss.trim(), note: note.trim() });
      showToast("已同步修改");
    }
    setMode("read");
  }

  function goToSource() {
    const jump = {
      annotationId: ann.id, chapterIndex: ann.chapter_index, paragraphId: ann.paragraph_id,
      exact: ann.exact, cfi: ann.cfi,
    };
    close();
    const st = useReaderStore.getState();
    if (sourceHere) st.requestJump(jump);
    else void st.openBook(ann.book_id, jump);
  }

  const original = selection.cfi && annotations.find((a) => a.cfi === selection.cfi && !ids.includes(a.id) && a.origin === "external");
  const category = categories.find((c) => c.category_key === ann?.category_key)?.label || ann?.category_key;
  const isVocab = ann && ["vocab", "idiom", "nuance"].includes(ann.category_key);
  return (
    <div ref={card} role="dialog" aria-label="我的标记" className="quick-gloss-popover reading-mark-card">
      <div className="quick-gloss-head">
        <div className="quick-gloss-title-wrap">
          <strong className="quick-gloss-term">{selection.exact}</strong>
          {ann && <span className="muted-text">{category}
            {ann.exact.toLowerCase() !== selection.exact.toLowerCase() && ` · 原标记 ${ann.exact}`}
            {ann.extra_data.phonetic && ` · ${ann.extra_data.phonetic}`}
          </span>}
        </div>
        <div className="field-inline">
          <button type="button" className="icon-btn" aria-label="朗读" onClick={() => onSpeakWord(selection.exact)}><Volume2 size={15} /></button>
          {ann && <button type="button" className={`icon-btn ${ann.starred ? "starred" : ""}`} disabled={busy || mode !== "read"}
            aria-label={ann.starred ? "取消星标" : "星标收藏"}
            onClick={() => void run(() => patch({ starred: !ann.starred }))}>
            <Star size={15} fill={ann.starred ? "currentColor" : "none"} />
          </button>}
          <button type="button" className="icon-btn" aria-label="关闭标记" onClick={close}><X size={15} /></button>
        </div>
      </div>
      {matches.length > 1 && mode === "read" && <div className="mark-parts" aria-label="重叠标记">
        {matches.map((m, i) => <button key={m.selection.cfi} type="button"
          className={`pill-btn sm ${part === i ? "active" : ""}`} aria-pressed={i === part} disabled={busy}
          onClick={() => setPart(i)}>{i === 0 ? "完整表达" : m.selection.exact}</button>)}
      </div>}
      {loading && <div className="muted-text">正在读取标记…</div>}
      {error && <div role="alert" className="mark-danger">{error}
        {!ann && <button type="button" className="pill-btn sm" onClick={() => setRetry(retry + 1)}>重试</button>}
      </div>}
      {!ann && !loading && !error && <span className="muted-text">这条标记已被移除或更改了范围。</span>}
      {ann && (mode === "add" || mode === "edit" ? (
        <form className="mark-editor" onSubmit={(e) => { e.preventDefault(); void run(save); }}>
          <div className="mark-meta">
            <strong>{mode === "add" ? "为本句新增义项" : "编辑此义项"}</strong>
            {mode === "add" && <MarkScopeSelect value={scope} onChange={setScope} />}
          </div>
          <div className="mark-context">{mode === "add" ? selection.contextSentence : ann.context_sentence}</div>
          <input autoFocus className="input-ctrl" aria-label="释义" placeholder="释义" value={gloss}
            onChange={(e) => setGloss(e.target.value)} />
          <textarea className="input-ctrl" rows={3} aria-label="笔记" placeholder="笔记（可选）" value={note}
            onChange={(e) => setNote(e.target.value)} />
          <div className="quick-gloss-actions">
            <button type="submit" className="pill-btn sm primary" disabled={busy || (mode === "add" && !gloss.trim() && !note.trim())}>保存</button>
            <button type="button" className="pill-btn sm" disabled={busy} onClick={() => setMode("read")}>返回</button>
          </div>
        </form>
      ) : mode === "remove" ? (
        <div className="mark-editor">
          <strong>取消「{ann.short_gloss || ann.exact}」的标记？</strong>
          <div className="muted-text">
            {ann.sync_scope === "book" ? "本书" : "全书架"}中的所有显示位置都会取消。
            {ann.origin === "user" ? "同时删除对应的笔记和复习记录。" : "移除个人星标和复习状态，保留书中原批注。"}
            {entries.length > 1 && "其他义项会保留。"}
          </div>
          <div className="quick-gloss-actions">
            <button type="button" className="pill-btn sm mark-danger" disabled={busy} onClick={() => void run(async () => {
              if (ann.origin === "user") await deleteAnnotation(ann.id);
              else await patch({ starred: false, in_personal_review: false, mastery_level: 0 });
              close();
              showToast("已在所有出现位置取消这条标记");
            })}>确认取消标记</button>
            <button type="button" className="pill-btn sm" disabled={busy} onClick={() => setMode("read")}>保留</button>
          </div>
        </div>
      ) : (
        <>
          {entries.length > 1 && <div className="mark-senses" aria-label="已存义项">
            {entries.map((row, i) => (
              <button key={row.id} type="button" aria-pressed={ann.id === row.id} disabled={busy}
                onClick={() => setChosen(row.id)}>
                {i + 1}. {row.short_gloss || row.note || row.exact}{row.mastery_level >= 3 && " · 已掌握"}
              </button>
            ))}
          </div>}
          <div className="mark-content">
            <div className="quick-gloss-zh">{ann.short_gloss || ann.sentence_zh || ann.extra_data.en_def || (!ann.note && "尚未填写释义")}</div>
            {ann.note && <div className="mark-note">{ann.note}</div>}
            {ann.extra_data.appreciation?.why_it_works && <div className="mark-note">{ann.extra_data.appreciation.why_it_works}</div>}
            {ann.context_sentence && <div className="mark-context">{ann.context_sentence}</div>}
          </div>
          <div className="mark-meta">
            <button type="button" className="mark-source" title="查看原文和完整批注" aria-label="查看原文和完整批注" onClick={goToSource}>
              <span>{sourceHere ? "本书" : ann.book_title} · 第 {ann.chapter_index + 1} 章</span><ArrowUpRight size={13} />
            </button>
            <MarkScopeSelect value={ann.sync_scope} sourceBook={sourceHere ? undefined : ann.book_title} disabled={busy} onChange={(sync_scope) => void run(() => patch({ sync_scope }))} />
          </div>
          {original && <button type="button" className="enclosing-phrase-banner"
            onClick={() => useReaderStore.getState().setSelected({ kind: "annotation", id: original.id })}>
            本句原批注 · {original.short_gloss || original.exact}
          </button>}
          <div className="quick-gloss-actions">
            <button type="button" className="pill-btn sm primary" disabled={busy} onClick={() => void run(async () => {
              await patch({ mastery_level: mastered ? 1 : 3 });
              close();
              showToast(mastered ? "已恢复学习" : "已隐藏这条标记，释义和笔记已保留");
            })}><Check size={13} />{mastered ? "恢复学习" : "已掌握"}</button>
            <button type="button" className="pill-btn sm" disabled={busy} onClick={() => start("edit")}><Pencil size={12} />编辑</button>
            <button type="button" className="pill-btn sm" disabled={busy} onClick={() => start("add")}><Plus size={13} />新增义项</button>
          </div>
          <div className="mark-meta">
            {isVocab && <button type="button" className="pill-btn sm ghost" disabled={busy}
              onClick={() => void run(() => patch({ in_personal_review: !ann.in_personal_review }))}>
              <BookmarkPlus size={13} />{ann.in_personal_review ? "移出复习" : "加入复习"}
            </button>}
            {ann.origin === "external" && !ann.in_personal_review && !ann.starred && !mastered ? (
              <button type="button" className="pill-btn sm" disabled={busy} onClick={() => void run(() => patch({ starred: true }))}>
                <Star size={12} /> 星标并同步
              </button>
            ) : (
              <button type="button" className="pill-btn sm ghost mark-danger" disabled={busy} onClick={() => { setChosen(ann.id); setMode("remove"); }}>取消标记</button>
            )}
          </div>
        </>
      ))}
    </div>
  );
}
