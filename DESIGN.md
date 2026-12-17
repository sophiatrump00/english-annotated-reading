# DESIGN.md — English Annotated Reading Editorial Workspace

## 1. Design Philosophy & Aesthetic Direction

This system is an **Editorial Reading Workspace** inspired by **Readwise Reader**, **Apple Books**, and **Linear**:

- **Serene editorial hierarchy**: Prose is sacred. In reading view, the text column (`max-inline-size: 70ch` / `720px`) owns the visual center on a quiet canvas, while tools, annotations, and controls live in collapsible, hairline-separated surfaces.
- **Minimalism ≠ Poverty**: Rich intensive-reading features (4-layer notes, word–sentence overlap linkage, SM-2 review, shadowing audio controls, multi-format export) are exposed through **progressive disclosure** — collapsible drawers, default-closed accordions, compact floating popovers, and inline click-to-edit document cards rather than bloated admin forms.
- **Strict Icon & Surface Discipline**:
  - Icons: **Lucide linear icons** exclusively (`strokeWidth={1.75}`). Zero raw emojis (`🔊`, `☆`, `✕`, `⚙️`) in UI chrome.
  - Styling: **100% CSS Tokens & utility/component classes**. Inline `style` is forbidden for static layout or theme colors; permitted only for dynamic runtime coordinates (`left`/`top`), user-dragged drawer width, or per-category annotation swatch colors.

---

## 2. Three-Layer Surface System & Hairline Borders

Every theme defines three distinct, perceptually calibrated surface layers and hairline borders (`1px`):

| Token | Role | Usage |
| :--- | :--- | :--- |
| `--bg-canvas` | Layer 0 (Canvas) | Main reading stage, app background |
| `--bg-surface` | Layer 1 (Surface) | Left/right sidebars, topbar backdrop, cards, subtle panels |
| `--bg-elevated` | Layer 2 (Elevated) | Floating popovers, modals, selection pills, active editorial cards |
| `--border-hairline` | Structural Separator | 1px subtle dividers (8–14% ink alpha) replacing heavy boxes |
| `--border-strong` | Interactive Border | Hover states, focused inputs, active capsules |

---

## 3. Four Recalibrated Eye-Care Themes

All four themes satisfy WCAG AA text contrast (`>= 4.5:1` for UI, `>= 7:1` for primary reading ink) while preserving low-glare reading comfort:

### 3.1 Warm Paper (`warm-paper`, Default)
- `--bg-canvas`: `#FAF7F1`
- `--bg-surface`: `#F2EDE3`
- `--bg-elevated`: `#FFFDF9`
- `--ink-primary`: `#262320`
- `--ink-secondary`: `#665E54`
- `--ink-tertiary`: `#8E8579`
- `--border-hairline`: `rgba(38, 35, 32, 0.09)`
- `--accent`: `#4E708E` (Morandi Slate Blue)
- `--accent-secondary`: `#4F755C` (Sage Green)
- `--accent-warm`: `#AD7C38` (Ochre Gold)
- `--danger`: `#A65963` (Muted Crimson)

### 3.2 Forest Mist (`forest-mist`)
- `--bg-canvas`: `#F0F5F1`
- `--bg-surface`: `#E4EDE6`
- `--bg-elevated`: `#F9FCFA`
- `--ink-primary`: `#1B2B21`
- `--ink-secondary`: `#4E6656`
- `--ink-tertiary`: `#748B7B`
- `--border-hairline`: `rgba(27, 43, 33, 0.10)`
- `--accent`: `#437355`
- `--accent-secondary`: `#3E737D`
- `--accent-warm`: `#986B3E`
- `--danger`: `#9F5E5E`

### 3.3 Ocean Calm (`ocean-calm`)
- `--bg-canvas`: `#EFF5F9`
- `--bg-surface`: `#E2ECF4`
- `--bg-elevated`: `#F8FBFE`
- `--ink-primary`: `#18293A`
- `--ink-secondary`: `#4E6479`
- `--ink-tertiary`: `#758B9E`
- `--border-hairline`: `rgba(24, 41, 58, 0.10)`
- `--accent`: `#3F6C90`
- `--accent-secondary`: `#447E79`
- `--accent-warm`: `#A47C3A`
- `--danger`: `#AD6258`

### 3.4 Midnight Ocean (`midnight-ocean`)
- `--bg-canvas`: `#0D1822`
- `--bg-surface`: `#132230`
- `--bg-elevated`: `#192C3E`
- `--ink-primary`: `#DCE6EF`
- `--ink-secondary`: `#92AABF`
- `--ink-tertiary`: `#667F94`
- `--border-hairline`: `rgba(220, 230, 239, 0.11)`
- `--accent`: `#72AEBB`
- `--accent-secondary`: `#6FA2CC`
- `--accent-warm`: `#CEA86F`
- `--danger`: `#C77E88`

---

## 4. Typography Scale & Spacing Grid

### Font Families
- **Editorial Prose (`--font-serif`)**: `"Charter", "Iowan Old Style", Georgia, "Noto Serif SC", "Songti SC", serif`
- **Workspace UI (`--font-sans`)**: `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans SC", sans-serif`
- **Phonetics / Shortcuts / Code (`--font-mono`)**: `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace`

### Type Scale
| Token | Size | Line Height | Role |
| :--- | :--- | :--- | :--- |
| `--text-xs` | `11.5px` | `1.4` | Badges, keyboard hints (`⌘K`), timestamps, progress |
| `--text-sm` | `12.5px` | `1.5` | Secondary controls, table headers, tag chips |
| `--text-base` | `13.5px` | `1.6` | Primary UI body, note previews, inspector cards |
| `--text-md` | `15px` | `1.5` | Modal titles, section headings, card titles |
| `--text-lg` | `18px` | `1.38` | Editorial term header, shelf card titles |
| `--text-xl` | `24px` | `1.28` | Page display headers (Library, Vocab Center, Flashcard front) |
| `--reader-font-size` | `18px` (user `14–26px`) | `1.98` | EPUB prose body inside `foliate-js` |

### 4/8px Spacing Grid & Radii
- Spacing tokens: `--sp-1: 4px`, `--sp-2: 8px`, `--sp-3: 12px`, `--sp-4: 16px`, `--sp-5: 20px`, `--sp-6: 24px`, `--sp-8: 32px`
- Radii: `--radius-sm: 6px`, `--radius-md: 10px`, `--radius-lg: 14px`, `--radius-pill: 999px`
- Shadows: `--shadow-popover`, `--shadow-modal` (soft ambient elevation, never harsh borders).

---

## 5. Component Specifications

### 5.1 Global Top Navigation (Library & Vocab Center)
- `52px` sticky hairline header with frosted canvas backdrop.
- Left: Minimal book mark + brand title.
- Center/Right: View switcher (`书架`, `生词本与复习` with due-count badge), `⌘K` search button, `+ 导入文稿` primary action, `系统设置` icon button.

### 5.2 Reader Workspace (Three-Pane Adaptive Layout)
- **TopBar (`44px` height)**: Scroll-fade (`opacity: 0.08` on scroll down, full reveal on hover/focus). Left: Back, Left Drawer toggle, Book title + active chapter label. Right: Immersive/Intensive pill, TTS Play/Pause + Speed + Shadowing bar trigger, Appearance & Legend popover button, Right Drawer toggle.
- **Left Collapsible Drawer (`280px`, default collapsed)**:
  - 4 compact icon+label tabs: `目录 (TOC)`, `搜书`, `人物 (X-Ray)`, `笔记 (章节/全书)`.
  - Mobile (`<= 900px`): full-height slide-over left sheet with backdrop.
- **Center Reading Stage**:
  - Centered `foliate-js` column (`max-inline-size: 720px`) with subtle prev/next hover zones and bottom progress indicator.
  - Supports CSS Custom Highlight API (`ear-tts-word`, `ear-vocab-0..3`), CFI-safe paragraph bilingual `::after` blocks, and blind-listening blur/click-to-reveal.
- **Right Collapsible & Resizable Workbench (`300px–560px`, default `360px`)**:
  - Auto-collapses when entering Immersive mode; auto-opens on item selection or Intensive mode.
  - **Empty/Unselected**: "当前页精读清单" grouped by `词汇搭配`, `长难句与论点`, `段落批注`, `语义连线` + "+ 添加段落批注".
  - **Selected Annotation**: Editorial Document Card (NOT an admin form):
    - Word header + IPA + US TTS + Loop + Star + **Copy for Gemini** + **Merriam-Webster link (ONLY)** + Delete.
    - Word↔Sentence Overlap Linkage: when clicking a word inside a syntax annotation, displays linked parent syntax banner + sibling chips; when clicking a syntax annotation, displays contained word chips for 1-click navigation.
    - **Direct Unified Display + Click-to-Edit** (no `.blurred-zh` mask, no duplicate inputs): Short Gloss, Markdown Note (`MarkdownView` ↔ textarea), Sentence Translation, `#tags`. Saves automatically on blur or 600ms debounce.
    - **Default-collapsed Accordions**: `我的仿写例句`, `本书/全库复现原句`, `分类与线型`, `删除标注`.
  - Mobile (`<= 900px`): bottom sheet (`68vh`) with drag handle.

### 5.3 Selection & Immersive Quick Lookup
- Immersive mode or single-word tap: compact editorial lookup card showing term, cached IPA, US TTS play, free En-En short gloss, Merriam-Webster external link, `+ 加入生词本`, `复制给 Gemini`, and `在侧栏打开`.

### 5.4 Vocab Center & SRS Study Mode
- Dedicated view with 4 tabs: `生词与搭配`, `长难句与金句`, `读书笔记`, `开始复习`.
- Supports multi-context term grouping (same word across books with 1-click jump back to source).
- Unified Export Modal supporting Anki TSV/CSV (with `{{c1::...}}`), Universal UTF-8 BOM CSV, Plain Wordlist `.txt`, and Obsidian/Notion Markdown study guide.
- Distraction-free SRS card stage supporting Flashcard (`Space` flip, `1/2/3/4` rating), Cloze Fill-in, and Audio Dictation.

---

## 6. Annotation Visual Grammar (7 Fixed 1:1 + 2 Flexible)

To establish instant visual conditioning during intensive reading, the 7 core annotation categories bind 1:1 to fixed line styles, while 2 flexible markers remain customizable:

| Category | Key | Binding | Visual Style |
| :--- | :--- | :--- | :--- |
| 重点词汇 | `vocab` | Fixed 1:1 | 单实下划线 (`underline`) |
| 地道搭配 / 习语 | `idiom` | Fixed 1:1 | 虚下划线 (`dashed-underline`) |
| 长难句主干 | `syntax` | Fixed 1:1 | 双下划线 (`double-underline`) |
| 熟词僻义 / 语境微义 | `nuance` | Fixed 1:1 | 点状下划线 (`dotted-underline`) |
| 修辞与文化典故 | `rhetoric` | Fixed 1:1 | 波浪线 (`squiggly`) |
| 核心论点 / 伏笔 | `key_point` | Fixed 1:1 | 荧光底 (`highlight`) |
| 特殊结构 / 倒装省略 | `clause_box` | Fixed 1:1 | 虚线框 (`box`) |
| 存疑 / 待查 | `question` | Flexible | 默认点状下划线，可自选任意线型 |
| 自由标记 | `free_mark` | Flexible | 默认荧光底，可自选任意线型 |

---

## 7. Forbidden Anti-Patterns
1. **No built-in AI sentence dissection API calls** from the inspector — always delegate deep analysis via one-click **Copy for Gemini** prompt template + Markdown paste.
2. **No multi-dictionary icon clutter** — **Merriam-Webster only** for external links.
3. **No `.blurred-zh` mask** or duplicated display + input boxes for translations.
4. **No raw Unicode emojis** in buttons/headers/badges — always use `lucide-react`.
5. **No scattered static `style={{...}}`** in React components — keep presentation in CSS token stylesheets.
6. **No uncollapsed secondary form fields** bloating the reading inspector.
