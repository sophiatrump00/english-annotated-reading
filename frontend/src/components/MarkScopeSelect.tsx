import { BookOpen, Globe2 } from "lucide-react";
import type { MarkScope } from "../types/api";

export function MarkScopeSelect({ value, onChange, disabled, sourceBook }: {
  value: MarkScope;
  onChange: (scope: MarkScope) => void;
  disabled?: boolean;
  sourceBook?: string;
}) {
  return (
    <label className="mark-scope" title={sourceBook ? `仅原书指《${sourceBook}》` : "标记同步范围"}>
      {value === "book" ? <BookOpen size={13} /> : <Globe2 size={13} />}
      <select aria-label="标记同步范围" value={value} disabled={disabled}
        onChange={(e) => onChange(e.target.value as MarkScope)}>
        <option value="global">全书架</option>
        <option value="book">{sourceBook ? "仅原书" : "仅本书"}</option>
      </select>
    </label>
  );
}
