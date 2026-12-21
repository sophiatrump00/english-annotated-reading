import { useEffect, useState } from "react";
import { BookText, ListTree, Plus, Search, Sparkles, Trash2, Users } from "lucide-react";

import { api } from "../api/client";
import { useReaderStore } from "../store/readerStore";
import type { Annotation, BookNote, EntityItem, TocItem } from "../types/api";
import { MarkdownView } from "./MarkdownView";

interface LeftSidebarProps {
  onJumpToTarget: (target: string | number) => void;
  onJumpToLocation: (target: { cfi?: string | null; chapterIndex?: number; paragraphId?: string; exact?: string }) => void;
  onJumpToParagraph: (pid: string) => void;
  onSearchBook: (query: string) => Promise<Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }>>;
  onClearSearch: () => void;
}

const RETELLING_TEMPLATE = `### 核心脉络（3 句话复述）
- 

### 关键表达复用
- 

### 我的思考与联系
- `;

export function LeftSidebar({
  onJumpToTarget,
  onJumpToLocation,
  onJumpToParagraph,
  onSearchBook,
  onClearSearch,
}: LeftSidebarProps) {
  const leftDrawerOpen = useReaderStore((s) => s.leftDrawerOpen);
  const leftDrawerTab = useReaderStore((s) => s.leftDrawerTab);
  const setLeftDrawer = useReaderStore((s) => s.setLeftDrawer);

  const activeBook = useReaderStore((s) => s.activeBook);
  const tocItems = useReaderStore((s) => s.tocItems);
  const currentChapterIndex = useReaderStore((s) => s.currentChapterIndex);
  const currentChapterLabel = useReaderStore((s) => s.currentChapterLabel);
  const entities = useReaderStore((s) => s.entities);
  const annotations = useReaderStore((s) => s.annotations);
  const setSelected = useReaderStore((s) => s.setSelected);
  const setForcedHighlightIds = useReaderStore((s) => s.setForcedHighlightIds);
  const loadChapterPack = useReaderStore((s) => s.loadChapterPack);
  const bookNotes = useReaderStore((s) => s.bookNotes);
  const loadBookNotes = useReaderStore((s) => s.loadBookNotes);
  const createBookNote = useReaderStore((s) => s.createBookNote);
  const updateBookNote = useReaderStore((s) => s.updateBookNote);
  const deleteBookNote = useReaderStore((s) => s.deleteBookNote);
  const showToast = useReaderStore((s) => s.showToast);

  const [remoteEntities, setRemoteEntities] = useState<EntityItem[]>([]);
  const [remoteEntitiesTotal, setRemoteEntitiesTotal] = useState(0);
  const [remoteApps, setRemoteApps] = useState<Annotation[]>([]);
  const [remoteAppsTotal, setRemoteAppsTotal] = useState(0);
  const [loadingSideTab, setLoadingSideTab] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [bookQuery, setBookQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<
    Array<{ label: string; subitems: Array<{ cfi: string; excerpt: string }> }>
  >([]);

  const [noteScope, setNoteScope] = useState<"chapter" | "appreciation" | "book">("chapter");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftType, setDraftType] = useState<BookNote["note_type"]>("summary");

  const PAGE_SIZE = 50;

  // Reset paginated lists and search state when switching books
  useEffect(() => {
    setRemoteEntities([]);
    setRemoteEntitiesTotal(0);
    setRemoteApps([]);
    setRemoteAppsTotal(0);
    setSearchResults([]);
    setBookQuery("");
    setEditingNoteId(null);
  }, [activeBook?.id]);

  // Lazy-load full-book entities, appreciations & whole-book notes independently of the 3-chapter cache window
  useEffect(() => {
    if (!leftDrawerOpen || !activeBook) return;
    if (leftDrawerTab === "xray") {
      setLoadingSideTab(true);
      api
        .listBookEntities(activeBook.id, { offset: 0, limit: PAGE_SIZE })
        .then((res) => {
          setRemoteEntities(res.items);
          setRemoteEntitiesTotal(res.total);
        })
        .catch(() => undefined)
        .finally(() => setLoadingSideTab(false));
    } else if (leftDrawerTab === "notes" && noteScope === "appreciation") {
      setLoadingSideTab(true);
      api
        .listBookAppreciations(activeBook.id, { offset: 0, limit: PAGE_SIZE })
        .then((res) => {
          setRemoteApps(res.items);
          setRemoteAppsTotal(res.total);
        })
        .catch(() => undefined)
        .finally(() => setLoadingSideTab(false));
    } else if (leftDrawerTab === "notes" && noteScope === "book") {
      void loadBookNotes(activeBook.id);
    }
  }, [leftDrawerOpen, leftDrawerTab, noteScope, activeBook, loadBookNotes]);

  const handleLoadMoreEntities = async () => {
    if (!activeBook || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.listBookEntities(activeBook.id, { offset: remoteEntities.length, limit: PAGE_SIZE });
      setRemoteEntities((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
      });
      setRemoteEntitiesTotal(res.total);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleLoadMoreApps = async () => {
    if (!activeBook || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await api.listBookAppreciations(activeBook.id, { offset: remoteApps.length, limit: PAGE_SIZE });
      setRemoteApps((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
      });
      setRemoteAppsTotal(res.total);
    } finally {
      setLoadingMore(false);
    }
  };

  if (!leftDrawerOpen) return null;

  const handleRunSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookQuery.trim()) {
      setSearchResults([]);
      onClearSearch();
      return;
    }
    setSearching(true);
    try {
      const res = await onSearchBook(bookQuery.trim());
      setSearchResults(res);
    } finally {
      setSearching(false);
    }
  };

  const renderTocTree = (items: TocItem[], depth = 0) =>
    items.map((item, idx) => (
      <div key={`${item.href}-${idx}`}>
        <button
          type="button"
          className={`toc-item-btn ${depth > 0 ? "toc-subitem" : ""} ${
            currentChapterLabel && item.label === currentChapterLabel ? "active" : ""
          }`}
          onClick={() => onJumpToTarget(item.href)}
        >
          {item.label}
        </button>
        {item.subitems && item.subitems.length > 0 && renderTocTree(item.subitems, depth + 1)}
      </div>
    ));

  const visibleBookNotes = bookNotes.filter((n) =>
    noteScope === "book"
      ? n.scope === "book"
      : n.scope === "chapter" && (n.chapter_index ?? 0) === currentChapterIndex
  );

  const displayedEntities = remoteEntities.length > 0 ? remoteEntities : entities;
  const appreciationSource = remoteApps.length > 0 ? remoteApps : annotations;
  const appreciationNotes = appreciationSource
    .filter((a) => a.category_key === "rhetoric" || Boolean(a.extra_data?.appreciation))
    .sort((a, b) => {
      const aCur = a.chapter_index === currentChapterIndex ? 0 : 1;
      const bCur = b.chapter_index === currentChapterIndex ? 0 : 1;
      if (aCur !== bCur) return aCur - bCur;
      if (a.chapter_index !== b.chapter_index) return a.chapter_index - b.chapter_index;
      return a.paragraph_id.localeCompare(b.paragraph_id);
    });

  const startEditNote = (note: BookNote) => {
    setEditingNoteId(note.id);
    setDraftTitle(note.title);
    setDraftContent(note.content);
    setDraftType(note.note_type);
  };

  return (
    <>
      <div className="mobile-drawer-backdrop" onClick={() => setLeftDrawer(false)} />
      <aside className="left-drawer" aria-label="书籍导航与笔记">
        <div className="left-drawer-tabs">
          <button
            type="button"
            className={`drawer-tab-btn ${leftDrawerTab === "toc" ? "active" : ""}`}
            onClick={() => setLeftDrawer(true, "toc")}
          >
            <ListTree size={13} /> 目录
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${leftDrawerTab === "search" ? "active" : ""}`}
            onClick={() => setLeftDrawer(true, "search")}
          >
            <Search size={13} /> 搜书
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${leftDrawerTab === "xray" ? "active" : ""}`}
            onClick={() => setLeftDrawer(true, "xray")}
          >
            <Users size={13} /> 人物
          </button>
          <button
            type="button"
            className={`drawer-tab-btn ${leftDrawerTab === "notes" ? "active" : ""}`}
            onClick={() => setLeftDrawer(true, "notes")}
          >
            <BookText size={13} /> 笔记
          </button>
        </div>

        <div className="left-drawer-body">
          {leftDrawerTab === "toc" && (
            <>
              {tocItems.length === 0 ? (
                <p className="muted-text">当前文稿暂无章节目录。</p>
              ) : (
                renderTocTree(tocItems)
              )}
            </>
          )}

          {leftDrawerTab === "search" && (
            <>
              <form className="field-inline" onSubmit={handleRunSearch}>
                <input
                  className="input-ctrl"
                  placeholder="搜索书内原文…"
                  value={bookQuery}
                  onChange={(e) => setBookQuery(e.target.value)}
                />
                <button type="submit" className="pill-btn sm primary" disabled={searching}>
                  {searching ? "…" : "搜"}
                </button>
              </form>
              {searchResults.length > 0 && (
                <button
                  type="button"
                  className="pill-btn sm"
                  onClick={() => {
                    setBookQuery("");
                    setSearchResults([]);
                    onClearSearch();
                  }}
                >
                  清除高亮结果
                </button>
              )}
              {searchResults.map((group, gi) => (
                <div key={gi} className="field-group">
                  {group.label && <div className="inspector-group-title">{group.label}</div>}
                  {group.subitems.map((sub, si) => (
                    <button
                      key={si}
                      type="button"
                      className="checklist-item"
                      onClick={() => onJumpToTarget(sub.cfi)}
                    >
                      <span className="checklist-item-sub">{sub.excerpt}</span>
                    </button>
                  ))}
                </div>
              ))}
              {!searching && bookQuery.trim() && searchResults.length === 0 && (
                <p className="muted-text">输入关键词点击「搜」在全书正文检索。</p>
              )}
            </>
          )}

          {leftDrawerTab === "xray" && (
            <>
              {loadingSideTab && displayedEntities.length === 0 ? (
                <p className="muted-text">正在加载人物与实体列表…</p>
              ) : displayedEntities.length === 0 ? (
                <p className="muted-text">本篇暂未提取人物或关键实体。</p>
              ) : (
                <>
                  {remoteEntitiesTotal > 0 && (
                    <div className="muted-text">全书共 {remoteEntitiesTotal} 个实体</div>
                  )}
                  {displayedEntities.map((ent) => (
                    <button
                      key={ent.id}
                      type="button"
                      className="checklist-item"
                      onClick={() => {
                        if (ent.first_paragraph_id) {
                          onJumpToParagraph(ent.first_paragraph_id);
                        }
                      }}
                    >
                      <div className="checklist-item-top">
                        <span className="checklist-item-term">{ent.name}</span>
                        <span className="checklist-item-pid">
                          {ent.entity_type} · {ent.first_paragraph_id}
                        </span>
                      </div>
                      <div className="checklist-item-sub">{ent.summary}</div>
                    </button>
                  ))}
                  {remoteEntities.length < remoteEntitiesTotal && (
                    <button
                      type="button"
                      className="pill-btn sm"
                      disabled={loadingMore}
                      onClick={() => void handleLoadMoreEntities()}
                    >
                      {loadingMore ? "加载中…" : `加载更多（${remoteEntities.length} / ${remoteEntitiesTotal}）`}
                    </button>
                  )}
                </>
              )}
            </>
          )}

          {leftDrawerTab === "notes" && (
            <>
              <div className="inspector-section-header">
                <div className="field-inline">
                  <button
                    type="button"
                    className={`pill-btn sm ${noteScope === "chapter" ? "primary" : ""}`}
                    onClick={() => setNoteScope("chapter")}
                  >
                    本章笔记
                  </button>
                  <button
                    type="button"
                    className={`pill-btn sm ${noteScope === "appreciation" ? "primary" : ""}`}
                    onClick={() => setNoteScope("appreciation")}
                  >
                    <Sparkles size={11} strokeWidth={1.75} /> 佳句赏析
                  </button>
                  <button
                    type="button"
                    className={`pill-btn sm ${noteScope === "book" ? "primary" : ""}`}
                    onClick={() => setNoteScope("book")}
                  >
                    全书总结
                  </button>
                </div>
                {noteScope !== "appreciation" && (
                  <button
                    type="button"
                    className="pill-btn sm"
                    onClick={async () => {
                      const scopeVal = noteScope === "book" ? "book" : "chapter";
                      const created = await createBookNote({
                        scope: scopeVal,
                        chapter_index: scopeVal === "chapter" ? currentChapterIndex : null,
                        title:
                          scopeVal === "chapter"
                            ? `第 ${currentChapterIndex + 1} 章读后复述`
                            : "全书阅读总结",
                        content: RETELLING_TEMPLATE,
                        note_type: "retelling",
                      });
                      startEditNote(created);
                      showToast("已新建读后复述模板");
                    }}
                  >
                    <Plus size={12} /> 复述模板
                  </button>
                )}
              </div>

              {noteScope === "appreciation" ? (
                loadingSideTab && appreciationNotes.length === 0 ? (
                  <p className="muted-text">正在加载佳句赏析…</p>
                ) : appreciationNotes.length === 0 ? (
                  <div className="panel-card">
                    <p className="muted-text">
                      本书暂无佳句赏析卡片。划选精彩句子点击「佳句赏析」，或导入包含文学笔法赏析的 .ann.json。
                    </p>
                  </div>
                ) : (
                  <>
                    {remoteAppsTotal > 0 && (
                      <div className="muted-text">全书共 {remoteAppsTotal} 张赏析卡（显示前 {appreciationNotes.length} 张）</div>
                    )}
                    {appreciationNotes.map((ann) => {
                      const cTags = ann.extra_data?.appreciation?.craft_tags || [];
                      return (
                        <button
                          key={ann.id}
                          type="button"
                          className="checklist-item appreciation-item"
                          onClick={async () => {
                            if (activeBook && ann.chapter_index !== currentChapterIndex) {
                              await loadChapterPack(activeBook.id, ann.chapter_index);
                            }
                            setForcedHighlightIds([ann.id]);
                            setSelected({ kind: "annotation", id: ann.id });
                            onJumpToLocation({
                              cfi: ann.cfi,
                              chapterIndex: ann.chapter_index,
                              paragraphId: ann.paragraph_id,
                              exact: ann.exact,
                            });
                          }}
                        >
                          <div className="checklist-item-top">
                            <span className="checklist-item-term">
                              {ann.exact.slice(0, 40)}
                              {ann.exact.length > 40 ? "…" : ""}
                            </span>
                            <span className="checklist-item-pid">
                              Ch.{ann.chapter_index + 1} · {ann.paragraph_id}
                            </span>
                          </div>
                          {cTags.length > 0 && (
                            <div className="craft-tags-row">
                              {cTags.slice(0, 3).map((t) => (
                                <span key={t} className="craft-tag-chip">
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="checklist-item-sub">
                            {ann.short_gloss || ann.extra_data?.appreciation?.takeaway || ann.note}
                          </div>
                        </button>
                      );
                    })}
                    {remoteApps.length < remoteAppsTotal && (
                      <button
                        type="button"
                        className="pill-btn sm"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMoreApps()}
                      >
                        {loadingMore ? "加载中…" : `加载更多（${remoteApps.length} / ${remoteAppsTotal}）`}
                      </button>
                    )}
                  </>
                )
              ) : visibleBookNotes.length === 0 ? (
                <div className="panel-card">
                  <p className="muted-text">
                    暂无{noteScope === "chapter" ? "本章" : "全书"}笔记。点击上方「+ 复述模板」记录你的章节总结或读后复述（支持 Markdown）。
                  </p>
                </div>
              ) : (
                visibleBookNotes.map((note) => {
                  const isEditing = editingNoteId === note.id;
                  return (
                    <div key={note.id} className="editable-block">
                      {isEditing ? (
                        <>
                          <div className="field-inline nowrap">
                            <input
                              className="input-ctrl grow"
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              placeholder="笔记标题"
                            />
                            <select
                              className="select-ctrl compact"
                              value={draftType}
                              onChange={(e) =>
                                setDraftType(e.target.value as BookNote["note_type"])
                              }
                            >
                              <option value="summary">摘要</option>
                              <option value="retelling">复述</option>
                              <option value="reflection">思考</option>
                            </select>
                          </div>
                          <textarea
                            className="textarea-ctrl"
                            rows={7}
                            value={draftContent}
                            onChange={(e) => setDraftContent(e.target.value)}
                          />
                          <div className="inspector-section-header">
                            <button
                              type="button"
                              className="pill-btn sm danger-outline"
                              onClick={async () => {
                                await deleteBookNote(note.id);
                                setEditingNoteId(null);
                              }}
                            >
                              <Trash2 size={11} /> 删除
                            </button>
                            <button
                              type="button"
                              className="pill-btn sm primary"
                              onClick={async () => {
                                await updateBookNote(note.id, {
                                  title: draftTitle,
                                  content: draftContent,
                                  note_type: draftType,
                                });
                                setEditingNoteId(null);
                                showToast("笔记已保存");
                              }}
                            >
                              完成
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="editable-block-header">
                            <strong>{note.title || "未命名笔记"}</strong>
                            <span className="book-tag">{note.note_type}</span>
                          </div>
                          <div
                            className="editable-surface"
                            onClick={() => startEditNote(note)}
                            title="点击编辑 Markdown 笔记"
                          >
                            <MarkdownView
                              content={note.content}
                              emptyPlaceholder="点击填写 Markdown 笔记或读后复述…"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
