import { useReaderStore } from "../store/readerStore";

interface SelectionMenuProps {
  onSpeakSelection: (text: string) => void;
}

export function SelectionMenu({ onSpeakSelection }: SelectionMenuProps) {
  const pendingSelection = useReaderStore((s) => s.pendingSelection);
  const pendingLinkStart = useReaderStore((s) => s.pendingLinkStart);
  const setPendingSelection = useReaderStore((s) => s.setPendingSelection);
  const setPendingLinkStart = useReaderStore((s) => s.setPendingLinkStart);
  const createAnnotation = useReaderStore((s) => s.createAnnotation);

  return (
    <>
      {pendingSelection && !pendingLinkStart && (
        <div
          className="selection-pill"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 260, pendingSelection.rect.left)),
            top: Math.max(54, pendingSelection.rect.top - 44),
          }}
        >
          <button
            type="button"
            onClick={() => {
              onSpeakSelection(pendingSelection.exact);
              setPendingSelection(null);
            }}
          >
            🔊 朗读
          </button>
          <button
            type="button"
            onClick={() => {
              createAnnotation({
                category_key: "vocab",
                style: "underline",
                chapter_index: pendingSelection.chapterIndex,
                paragraph_id: pendingSelection.paragraphId,
                exact: pendingSelection.exact,
                prefix: pendingSelection.prefix,
                suffix: pendingSelection.suffix,
                cfi: pendingSelection.cfi || null,
                short_gloss: "新标注词条（请在右侧编辑）",
                note: "",
              });
            }}
          >
            ＋ 添加注释
          </button>
          <button
            type="button"
            onClick={() => {
              setPendingLinkStart({
                chapterIndex: pendingSelection.chapterIndex,
                paragraphId: pendingSelection.paragraphId,
                exact: pendingSelection.exact,
                prefix: pendingSelection.prefix,
                suffix: pendingSelection.suffix,
                cfi: pendingSelection.cfi,
              });
              setPendingSelection(null);
            }}
          >
            ↗ 设为连线起点
          </button>
        </div>
      )}

      {pendingLinkStart && (
        <div className="link-pending-banner">
          <span>
            正在连线：起点 <strong>&ldquo;{pendingLinkStart.exact}&rdquo;</strong> — 请在正文中拖选终点短语
          </span>
          <button
            type="button"
            className="pill-btn"
            style={{ height: 24, padding: "0 9px", fontSize: 11.5 }}
            onClick={() => setPendingLinkStart(null)}
          >
            取消
          </button>
        </div>
      )}
    </>
  );
}
