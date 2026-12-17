export const DEFAULT_GEMINI_PROMPT_TEMPLATE =
  "我正在精读《{book_title}》。请帮我深度解析以下选段/词句：\n\n" +
  "【目标片段】\n{selection}\n\n" +
  "【所在段落上下文】\n{context}\n\n" +
  "请用清晰紧凑的 Markdown 格式输出：\n" +
  "1. **语境释义与核心意象**（结合上下文说明为何用此词/句式）\n" +
  "2. **语法主干与从句切分**（若是长难句请标出主谓宾及修饰关系）\n" +
  "3. **地道译文**（自然流畅的中文）\n" +
  "4. **常见搭配与 1 句可迁移仿写例句**";

export function formatGeminiPrompt(params: {
  template?: string;
  selection: string;
  context?: string;
  bookTitle?: string;
}): string {
  const tpl = (params.template || "").trim() || DEFAULT_GEMINI_PROMPT_TEMPLATE;
  return tpl
    .replace(/\{book_title\}/g, params.bookTitle || "Untitled")
    .replace(/\{selection\}/g, params.selection.trim())
    .replace(/\{context\}/g, (params.context || params.selection).trim());
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const GEMINI_WEB_URL = "https://gemini.google.com/app";
