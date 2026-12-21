# 英语沉浸与精读一体化系统（English Annotated Reading System）

> **完整技术规划**：[PLAN.md](./PLAN.md)（`PLAN v2.0`：Docker 一体化 + PostgreSQL + `foliate-js` 极简 Web/PWA + 暖纸/森林/海洋/深海暗夜主题 + 服务端美式 TTS 缓存）。

面向非英语母语者（ESL / EFL）的英文阅读与精读系统：支持 **小说沉浸阅读** 与 **外刊深度精读**，前后端一体化打包，电脑、平板、手机浏览器（支持 PWA 添加到主屏幕）直连同一个 **PostgreSQL** 数据库实时同步。

---

## 快速启动与可视化配置（免改 `.env`）

### 方式 A：一键启动脚本（最简单，推荐）

- **Linux / macOS**：直接运行（首次自动创建 `.env`、自动构建并拉起容器、就绪后自动打开浏览器）：
  ```bash
  ./start.sh
  ```
  - 安装桌面应用快捷方式（支持在系统应用菜单双击打开）：`./start.sh --install-desktop`
  - 停止服务：`./stop.sh`
- **Windows**：直接双击项目根目录的 **[start.bat](./start.bat)**，会自动启动 Docker 并在浏览器打开 `http://localhost:8080`。

### 个人标记与多义词

选中单词、词组或句子，选择 **仅本书** 或 **全书架** 再标记。已有个人标记和新建标记默认使用全书架范围，可以在卡片中随时调整。从别的书改为「仅原书」后，标记只保留在最初保存的书里。

- 在轻读或精读中，点任意一处标记即可查看和修改原释义、笔记。点击书名和章节可回到原文。原文模式仍隐藏自动提示。
- 同一个词有不同意思时，在新位置点 **新增义项**。每条义项分别保留例句、笔记和学习状态。词组与单词重叠时，点完整词组后可切换到其中的单词。
- **已掌握** 隐藏这条标记的所有出现位置并保留历史。以后重新选中文字，点 **查看标记** 或 **查看已有标记**，可恢复学习。
- **取消标记** 需确认，会在所选范围内移除这一条个人标记、笔记和复习记录，其他义项不受影响。对书中预设批注只取消个人星标和复习状态。
- **设置 → 词典与标记 → 关联单词的不同词形** 默认开启，例如 run、ran、running。关闭后按原词匹配。词组和句子按段内完整文本匹配，忽略大小写和多余空白。

### 书架与书目同步

服务启动时会在后台检查项目下的 `books/` 和 GitHub 原仓库。打开书架的 **书目同步** 可以查看每本书的来源、章节数和批注数。启动脚本在服务已运行时也会发起检查，30 秒内的重复启动会合并。首次升级已有安装时，运行一次 `docker compose up -d --build` 使新代码生效。

- **检查更新** 只刷新可用书目。勾选需要的书，点击 **导入所选**。已在书架且版本一致的书会打勾，无需重复导入。
- **立即同步** 会添加新书、合并同一正文的新版批注包，补回缺失的电子书文件。本机编辑的批注和阅读进度会保留。书名相同但正文不同的版本、曾经同步后主动移除的书，需要手动勾选。移除后重新导入只能找回书目来源中的内容。
- **上传本地文件** 支持 EPUB、PDF、TXT 和 Markdown，还可以同时选择对应的 `.ann.json`。导入 PDF 或 EPUB 请用此入口，自动检查只读取 Markdown 和 TXT 整书，避免重复导入原始 PDF 和章节草稿。
- 本地整书可放在 `books/` 或其下一级目录，如 `books/story/story.md`。批注放在同目录下的 `story.full.ann.json` 或 `story.ann.json`，优先读取完整包。正文与批注不匹配时会提示并跳过这本书。
- 默认从公开仓库 `sophiatrump00/english-annotated-reading` 的 `main` 分支读取。相同路径优先使用仓库版本，下载的文件缓存于 `data/catalog/`，不会改写本机 `books/`。GitHub 无法连接时会使用本地文件和缓存。单文件上限 32 MB。
- 同步只从 GitHub 读取书目，不上传笔记或修改代码。个人批注和阅读进度保存在 PostgreSQL 数据卷中，电子书文件保存在 `data/epubs/`。迁移电脑前请备份数据库和 `data/`，单独复制项目源码无法带走最新个人记录。
- 可在 `.env` 设置 `CATALOG_ON_START=false` 仅手动检查，设置 `CATALOG_GITHUB=` 仅使用本地文件，或修改 `CATALOG_GITHUB` 和 `CATALOG_BRANCH` 指定其他公开仓库。更改后重新运行启动脚本。

### 方式 B：Docker Compose / Dockge 标准启动

```bash
docker compose up -d --build
# 若国内服务器构建较慢，可启用 PyPI 加速：
# PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple docker compose up -d --build
```

启动后浏览器打开：**`http://localhost:8080`**（可通过 `.env` 的 `APP_PORT` 修改端口）。

- **网页内可视化配置（无需手动编辑 `.env`）**：
  点击书架右上角（或阅读时「图例 & 主题」底部）的 **「⚙️ 系统设置」**，即可直接在界面中：
  1. 切换并配置 **AI 注释引擎**（内置免 Key `Mock` / `Google Gemini` / `OpenAI · DeepSeek · 本地 Ollama` / `Claude`），带 **「测试连接」** 诊断；
  2. 切换 **美式朗读引擎与音色**（默认免费 `Edge-TTS` / `Gemini 3.8 TTS` / `Kokoro-82M` / 浏览器离线），带 **「试听美式发音」**；
  3. 设置默认体裁模式、PDF 解析引擎，并查看 PostgreSQL 与缓存统计。所有修改自动持久化到 PostgreSQL `app_settings` 表并**立即生效（无需重启容器）**。
- 首次进入书架点击 **「加载内置样例」** 即可一键体验小说（*The Keeper of Saltwind Point*）、外刊（*How Ancient Courtyard Cities Outsmart Modern Heatwaves*）与样例 PDF。

### 外连已有 PostgreSQL 与 Dockge 管理

- **Dockge 部署**：直接将本仓库目录作为 Dockge Stack 导入即可；默认内置 `db`（`postgres:16-alpine`）容器仅在 Compose 内网运行，**不占用宿主机 5432 端口**，数据持久化在 `pg_data` 卷与 `./data` 目录。
- **外连已有 PostgreSQL**：仅需在 `.env` 中设置 `DATABASE_URL`：
  ```env
  DATABASE_URL=postgresql+psycopg://username:password@your-pg-host:5432/annotated_reading
  ```
  容器启动脚本 `docker-entrypoint.sh` 会自动等待数据库就绪并执行 `alembic upgrade head` 建好全部核心表（`books` / `legend_categories` / `annotations` / `links` / `entities` / `tts_cache` / `app_settings`）。

### 环境变量参考（可选，等价于网页「系统设置」）

> 所有 LLM / TTS 参数都可在网页 UI 中直接配置；若习惯用 `.env` 管理，也可参考 [.env.example](./.env.example)：

| 变量 | 可选值 / 说明 |
| :--- | :--- |
| `LLM_PROVIDER` | `mock`（默认）\| `gemini` \| `openai` \| `anthropic` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | 配置 Google AI Studio Key，默认 `gemini-4-hydrogen`（使用 `google-genai` Interactions API） |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | 兼容 OpenAI、DeepSeek、Ollama、vLLM 等接口 |
| `TTS_DEFAULT_ENGINE` | `edge`（默认 `en-US-AvaMultilingualNeural`）\| `gemini`（`gemini-3.8-flash-lite-tts`）\| `openai`（如本地 Kokoro-82M） |
| `PDF_ENGINE` | `pymupdf4llm`（默认快速提取 + 断词连字符/页眉页脚修复）\| `docling`（可选深度版面识别） |

### 4. 直接体验 Phase 0 静态原型（无需 Docker）

直接用浏览器打开 [prototype/index.html](./prototype/index.html)（或启动本地静态服务器 `python3 -m http.server 18080 --directory prototype`），即可体验四套护眼主题、小说/外刊双样例、SVG 曲线连线、沉浸/精读切换、模糊参考译文与 `Web Speech API` 美音点读。

### 5. 本地开发与测试

```bash
# 后端单元测试与管线测试
cd backend
.venv/bin/pytest -v

# 前端构建检查
cd frontend
npm run build
```

---

## 附录：排版模式与开源软件调研笔记

 用于讨论面向非英语母语者（ESL / EFL）学习英文文章、原版小说时，带有注释、讲解与交互反馈的**排版范式**与**开源软件参考**。

---

## 一、五种经典带注释 / 讲解的阅读排版模式

### 1. 行间微注式（Interlinear Gloss / Ruby / Word Wise）
- **形态**：利用 HTML `<ruby>` 标签或 Kindle Word Wise 样式，在超出词频阈值的难词上方直接标注极简英文近义词、中文释义或音标（字号缩小至正文的 45%–55%，行高拉大至 1.8–2.2）。
- **适用场景**：原版小说泛读、保持阅读心流（不打断眼球横向扫视）。
- **优点**：几乎零交互成本，无需跳转或弹窗即可顺畅读下去。
- **缺点**：空间极其有限，放不下长难句语法拆解、文化背景和词组辨析；过度标注容易造成视觉拥挤。

### 2. 塔夫特旁注式（Tufte Sidenotes / Margin Notes）
- **形态**：借鉴 Edward Tufte 的出版排版理念与古典评注版（如 *Norton Critical Editions*）。桌面端正文占左/中栏约 55%–60% 宽度，右侧留出 30%–35% 宽边栏，与触发词句**水平齐平**地放置词汇辨析、长难句切分、文化典故或写作赏析；窄屏/移动端响应式折叠为行内可展开卡片。
- **适用场景**：外刊精读、文学名著赏析、教材与深度学习笔记。
- **优点**：注释与原文空间相邻（Contextual Proximity），无需像传统脚注那样上下翻找，又不污染正文段落连贯性。
- **缺点**：需要较宽屏幕；若同一段注释密度过高，边栏容易发生垂直挤压错位（需防碰撞排版算法）。

### 3. 双栏对照 + 渐进式遮罩（Parallel Text / Tap-to-Reveal）
- **形态**：参考“洛布古典丛书（Loeb Classical Library）”的左右双页对照或段落级上下对照，并在母语译文侧加入**默认模糊 / 折叠遮罩**。
- **适用场景**：中初级阅读过渡、高难度文学作品对照校读。
- **优点**：段落级对齐明确；默认隐藏/模糊译文可防止视线自动滑向中文，强制大脑先完成英文解码，卡住时点击或悬停再显现（Tap-to-Reveal）。
- **缺点**：纯双语对照偏重“译意”，缺乏词句层面的语法和搭配讲解；整段对齐在长短句差异大时容易出现空白。

### 4. 词汇状态着色 + 侧边抽屉（LingQ / Lute 模式）
- **形态**：系统维护用户个人词库，将全文单词/词组按熟练度着色（如：未知浅蓝、学习中浅黄、已掌握无色）；点击任意单词或短语时，在右侧抽屉/浮层展示词典释义、AI 语境讲解、例句，并支持一键加入间隔重复记忆（SRS / Anki）。
- **适用场景**：以扩充词汇量和“可理解输入（Comprehensible Input）”为核心目标的长期大量阅读。
- **优点**：阅读与背词形成闭环，词频统计清晰，每读一本书都能直观量化生词率变化。
- **缺点**：刚上手生词多时满屏色块视觉压迫感较强，更偏工具化，文学阅读沉浸感较弱。

### 5. 分层渐进披露（Progressive Disclosure）
- **形态**：将注释信息拆解为多个层级，支持阅读器顶部或快捷键一键切换“精读深度”：
  - **L0 纯净原文**：无任何干扰，模拟母语者阅读体验。
  - **L1 轻词义提示**：仅高亮低频生词或习语，点击/悬停显示当句语境下的精确义项。
  - **L2 句子结构拆解**：展示主干/从句划分、指代关系、倒装/省略还原与句意梳理。
  - **L3 深度赏析与地道表达**：文化背景、作者修辞意图、可迁移写作句式或近义表达对比。
- **适用场景**：兼顾“先泛读猜意、再精读拆解、最后复盘输出”的多轮阅读法。
- **优点**：信息密度完全可控，同一份文本既可当小说读，也可当精读课本用。
- **缺点**：对数据格式（结构化多层注释 Schema）与注释生成管线要求较高。

---

## 二、值得参考或直接使用的开源软件

### 1. 外语阅读 + 生词追踪（LingQ 开源替代）
| 项目 | 技术栈 | 核心特点 |
| :--- | :--- | :--- |
| **`LuteOrg/lute-v3`** | Python / Flask | 目前口碑最高的开源 LingQ 替代（Learning Using Texts 现代重写版）。支持导入 EPUB 与文章、多词词组标记、词形归并（Parent Terms）、自定义本地/网页词典、图片联想及 Anki 导出。 |
| **`HugoFara/lwt`** | PHP / Docker | 经典 Learning with Texts（LWT）的活跃维护分支，Docker 一键部署，支持词典预填充并内置按难度分级的 Project Gutenberg 公版书推荐。 |
| **`Lingkuma`** | 浏览器扩展 / Web | 新兴开源语言阅读生态，可配合现代 Web EPUB 阅读器（如 Readest）实现词组着色、AI 句意拆解及 WebDAV / Docker 同步。 |

### 2. 现代开源电子书阅读器（双栏 / 批注 / 词典底座）
| 项目 | 技术栈 | 核心特点 |
| :--- | :--- | :--- |
| **`readest/readest`** | Next.js + Tauri v2 | 跨平台现代阅读器（Foliate 的现代重写）。原生支持 **Parallel Read（双书同步分栏对照）**、高亮批注、TTS 朗读与自定义词典（含 Yomitan 词典包），UI 交互极佳。 |
| **`johnfactotum/foliate`** | GTK / `foliate-js` | Linux/桌面端标杆开源阅读器，其底层 `foliate-js` 引擎被广泛用于各类自建 Web EPUB 阅读器，具备优秀的侧边批注、查词与翻页渲染能力。 |
| **`koreader/koreader`** | Lua / C | 墨水屏（Kindle / Kobo）与 Android 端神器，离线词典、生词本、自定义 CSS 排版与插件生态极为强大。 |
| **`DrLoki/GianoReader`** | Tauri 2 | 轻量级桌面外语文学阅读器，专为双语精读设计，支持滚动懒加载的左右同步翻译与个人读书笔记面板。 |

### 3. 批量生成带注释 / 双语电子书的工具
| 项目 | 技术栈 | 核心特点 |
| :--- | :--- | :--- |
| **`xxyzz/WordDumb`** | Python (Calibre 插件) | 利用 spaCy NLP 自动为 EPUB / Kindle 生成 **Word Wise**（行间难词微注）和 **X-Ray**（维基百科人物/地点背景百科），支持多语言释义。 |
| **`yihong0618/bilingual_book_maker`** | Python + LLM | 支持多种大模型（OpenAI / Claude / Gemini / 本地模型），将 EPUB / TXT / Markdown / PDF 转为段落对照双语书；具备 Session 模式以保持全书人名与术语译法一致。 |
| **`StarryGuli/bilingual-epub-toolkit`** | Python (CLI / TUI / Web) | 将同一本书的英文原版与中文译版两份 EPUB 合并，生成段落对齐、且**译文默认模糊、点击再显示**的独立双语 EPUB。 |
| **`oomol-lab/epub-translator`** | Python / TypeScript + LLM | 保留原书复杂排版的前提下，借助 LLM 输出双栏或逐段对照 EPUB。 |

### 4. 排版范本与网页批注基础设施
- **`edwardtufte/tufte-css`**：经典的 HTML/CSS 旁注排版开源模板，是实现“左正文 + 右讲解边栏 + 移动端折叠”的最简工程起点。
- **`hypothesis/h`**：开源的网页与 PDF 侧边批注、分组共读与讲解系统，适合用于构建外刊/长文章的社群共读与精读讲解。

---

## 三、待一起讨论的方向

1. **目标定位**：你是想直接挑选一套**现有工具**搭起来马上开始读，还是想参考这些设计**自己做一个阅读器 / 排版生成器 / 课程内容形态**？
2. **核心体裁**：侧重**长篇英文小说**（偏重沉浸心流、轻注释、人物关系、熟词僻义），还是**外刊/散文/考试文章**（偏重长难句切分、写作手法、精读讲解）？
3. **注释内容来源**：期望偏向**纯词典 + 词频分级**（确定性强、离线可用），还是结合 **LLM 生成语境化讲解**（能解释双关、文化背景与句法，但需要设计 Prompt 和校验机制）？
4. **阅读终端**：主要在 **PC 浏览器 / 桌面端**、**手机 / 平板**，还是 **Kindle / 墨水屏** 上阅读？
