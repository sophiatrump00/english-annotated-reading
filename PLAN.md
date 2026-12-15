# 英语沉浸与精读一体化系统：完整技术规划（PLAN v2.0）

本文档定义面向非英语母语者（ESL / EFL）的英文阅读与精读系统完整落地方案，核心架构为：**「Docker 一体化部署」+「PostgreSQL 持久化」+「基于 `foliate-js` 引擎的极简高颜值 Web / PWA 阅读器」**。

---

## 1. 项目愿景与一体化工作流

### 1.1 为什么选择 Docker 一体化 + PostgreSQL + Web/PWA？
1. **彻底告别“魔改客户端多端打包”和“纯 JSON 文件同步冲突”**：
   - 无需自己编译分发 iOS / Android / 桌面端安装包，电脑、平板、手机打开浏览器即用（支持 PWA 一键添加到主屏幕当 App）；
   - 所有设备直连同一个 **PostgreSQL** 数据库，行级事务读写，电脑划完线手机秒同步，跨书检索与统计毫秒级响应；
   - `docker compose up -d` 一键启动（可自带 PostgreSQL 容器，也可通过 `DATABASE_URL` 直连你已有的 PostgreSQL，天然适配 Dockge 管理）。
2. **预生成 + 人工精修（Human-in-the-loop）**：
   - 网页端直接上传 `TXT / Markdown / PDF / EPUB` 或粘贴外刊 `URL` → 后台一次性转成规范 EPUB3 并调用 LLM 预生成注释与连线 → 本地锚点校验后写入 PostgreSQL；
   - 阅读过程中随时对任意注释或连线**新增、修改、删除、收藏**，全部实时落库；JSON 仅作为大模型吐数据的中间格式与可选导入/导出备份格式。
3. **干净、好看、极简克制**：
   - 保留开源电子书引擎 **`foliate-js`** 顶级的分页排版与 SVG 叠加层能力，外层由我们自己打造极简界面；
   - 提供**暖纸 / 森林 / 海洋 / 深海暗夜**四套高颜值主题、**沉浸模式 ↔ 精读模式**一键切换，以及**极简美式发音朗读**（共享后端音频缓存）。

### 1.2 端到端闭环工作流
1. **网页投喂素材**：在手机或电脑网页直接上传文件或贴入英文文章 URL，选择「小说模式」或「外刊精读模式」。
2. **后台转换与入库**：FastAPI 管线完成格式清洗、规范 EPUB3 编译、LLM 预生成与锚点自校验，将书籍元数据、图例、注释、连线与人物卡写入 PostgreSQL。
3. **沉浸阅读与精读拆解**：打开即读；阅读器首次开章将文本锚点编译为 EPUB CFI 并回写缓存到 PostgreSQL，保证各终端任意字体缩放、横竖屏切换零错位。
4. **随时精修与复习**：点击任意下划线或连接线即可修改讲解、换色/换线型、删除或手动拉新线，点击 `☆` 加入本篇一分钟回顾清单，点 `🔊` 听美式发音与调速。

---

## 2. 整体系统架构与目录规划

### 2.1 系统架构与数据流

```mermaid
flowchart LR
    Input["输入源 (TXT / MD / PDF / URL / EPUB)"] --> FastAPI["FastAPI 后端 (格式转换 + LLM 预生成 + 锚点校验)"]
    FastAPI --> PG["PostgreSQL 数据库 (books / legend / annotations / links / entities / tts_cache)"]
    FastAPI --> Vol["持久化文件卷 (规范 EPUB3 / 美式 TTS 音频缓存)"]
    PG <--> Web["极简 Web / PWA 前端 (foliate-js + SVG Overlayer + 4套主题)"]
    Vol <--> Web
    Web --> UX["沉浸/精读切换 · 图例过滤 · 连线双开关 · 实时增删改 · 美音点读"]
```

### 2.2 项目目录规划（`/Projects/english-annotated-reading/`）

```text
english-annotated-reading/
├── README.md                    # 排版范式与开源工具调研笔记
├── PLAN.md                      # 本文档：v2.0 完整架构与实施规划
├── docker-compose.yml           # 一键编排（一体化应用 + PostgreSQL，适配 Dockge）
├── Dockerfile                   # 多阶段构建（Node 构建前端静态资源 + Python FastAPI 运行）
├── .env.example                 # DATABASE_URL / LLM API Key / TTS 引擎配置模板
├── samples/                     # 测试样例素材（英文小说章节、外刊 URL/TXT/PDF）
├── prototype/                   # Phase 0: 静态 Web 手感与四套主题视觉原型
│   ├── index.html               # 桌面旁注 + 手机底部抽屉 + 小说/外刊双样例
│   ├── styles.css               # 暖纸 / 林间晨雾 / 静谧海岸 / 深海暗夜主题变量
│   └── app.js                   # 双模式切换、图例过滤、SVG 连线、增删改、美音朗读
├── backend/                     # Phase 1 & 2: FastAPI + PostgreSQL + 转换与 TTS 服务
│   ├── pyproject.toml
│   ├── alembic/                 # PostgreSQL 数据库表结构迁移
│   ├── app/
│   │   ├── main.py              # FastAPI 入口 & 托管前端静态文件
│   │   ├── models.py            # SQLAlchemy 2.0 表模型（6 张核心表）
│   │   ├── routers/             # books / study_pack / annotations / links / tts API
│   │   ├── pipeline/            # 多格式摄取、规范 EPUB3 编译、LLM 预生成、锚点校验
│   │   └── tts/                 # Edge-TTS / Gemini 3.8 TTS 代理与本地音频缓存
└── frontend/                    # Phase 3 & 4: Vite + React + TypeScript + foliate-js
    ├── package.json
    ├── public/manifest.json     # PWA 主屏安装与当前阅读缓存支持
    └── src/
        ├── themes/              # 四套主题定义与专属低饱和莫兰迪标注色板
        ├── engine/              # foliate-js 封装、overlayer 扩展、LinkOverlay、Anchor->CFI
        ├── store/               # Zustand 阅读状态（模式、连线开关、双语速、主题）
        └── components/          # 极简顶栏（4控件）、图例面板、编辑侧栏/底抽屉、回顾清单
```

---

## 3. PostgreSQL 数据库设计（核心 6 张表）

JSON 仅保留用于**外部 LLM 结构化输出**与**导入/导出备份接口**；系统运行时全部由 PostgreSQL 事务驱动：

| 表名 | 核心字段设计 | 用途说明 |
| :--- | :--- | :--- |
| **`books`** | `id (UUID PK)`, `title`, `author`, `source_type`, `generation_mode (novel\|article)`, `epub_path`, `content_fingerprint`, `reading_progress (JSONB)`, `preferences (JSONB: theme/mode/linkMode/wordSpeed/articleSpeed)`, `status`, `created_at` | 存储书目/文章、EPUB 文件路径、阅读位置与单书独立偏好记忆 |
| **`legend_categories`** | `id`, `book_id (NULL=全局默认)`, `category_key`, `label`, `description`, `color`, `style (highlight\|underline\|dashed-underline\|double-underline\|dotted-underline\|squiggly\|box)`, `show_in_immersive (bool)`, `show_in_intensive (bool)`, `visible (bool)`, `sort_order` | 颜色、下划线线型与含义说明配置，支持全局模板与单书自定义覆盖 |
| **`annotations`** | `id`, `book_id (FK)`, `category_key`, `chapter_index`, `paragraph_id`, `exact`, `prefix`, `suffix`, `cfi`, `short_gloss`, `note`, `sentence_zh`, `starred (bool)`, `origin (external\|user)`, `state (active\|edited\|deleted)`, `updated_at` | 精读注释主表；`cfi` 支持首次开章编译后回写缓存；`starred` 支撑一分钟回顾清单；含 `(book_id, chapter_index)` 索引与跨书检索索引 |
| **`links`** | `id`, `book_id (FK)`, `link_type`, `label`, `color`, `line_style (solid\|dashed)`, `from_chapter`, `from_pid`, `from_exact`, `from_prefix`, `from_suffix`, `from_cfi`, `to_chapter`, `to_pid`, `to_exact`, `to_prefix`, `to_suffix`, `to_cfi`, `note`, `origin`, `state`, `updated_at` | 存储代词指代、长距主谓、逻辑呼应与伏笔连接线的起止锚点与双端 CFI |
| **`entities`** | `id`, `book_id (FK)`, `name`, `entity_type`, `summary`, `first_paragraph_id` | 小说人物、地点、专有名词速查卡（类 X-Ray） |
| **`tts_cache`** | `cache_key (PK: sha256(engine+voice+text))`, `engine`, `voice`, `audio_path`, `word_timings (JSONB)`, `duration_ms`, `created_at` | **全端共享的美式语音缓存**：电脑点读过的词句，手机端秒播且不重复消耗额度 |

### 导入导出与智能合并策略
- **导出**：随时可按单书或全库导出标准 `.ann.json` 备份包（或跨书导出收藏回顾清单 Markdown）。
- **重导合并不覆盖**：若对同一本书重新用新 Prompt 跑了一次外部预生成并导入，后端按 `(chapter_index, paragraph_id, exact, category_key)` 匹配——凡是 `origin = 'user'` 或 `state IN ('edited', 'deleted')` 的记录**绝对保留**，仅追加用户未修改过的新增条目。

---

## 4. 后端管线与服务端美式 TTS（`backend/`）

### 4.1 多格式摄取与规范 EPUB3 编译（`backend/app/pipeline/`）

| 输入格式 | 核心处理方案 | 清洗与排版保障 |
| :--- | :--- | :--- |
| **网页 `URL`** | `trafilatura` | 自动去除导航栏、广告、弹窗与推荐阅读；保留正文标题层级、引文与插图并本地化。 |
| **`PDF`** | **双引擎策略**：<br>1. `pymupdf4llm`（默认快）<br>2. `docling`（可选深度） | 原生电子 PDF 秒级提取结构化 Markdown；复杂多栏、表格或扫描件切换 `docling`（版面识别 + OCR）。后处理正则自动修复**跨行断词连字符**（`impor-\ntant` → `important`）并剔除重复页眉页脚。 |
| **`TXT / Markdown`** | `charset-normalizer` + 正则分章 | 自动识别编码，智能切分 `Chapter` / `Part` / `#` 章节标题，规整段落空行。 |
| **已有 `EPUB`** | `ebooklib` + `BeautifulSoup` | 提取各章原文做分析；**完整保留原书排版与图片资源**，仅在解析层利用文本上下文锚点定位。 |

- **规范 EPUB3 编译**：非 EPUB 来源统一经由中间结构编译为规范 EPUB3（含标准目录与基线排版 CSS），并为每个正文段落写入稳定标识 **`data-pid="c01-p001"`**，保障锚点命中率。

### 4.2 一次性预生成与本地锚点自校验
- **可插拔 LLM 适配**：支持 Gemini、OpenAI 兼容接口、Claude 或本地模型（Ollama / vLLM），按书配置 `novel`（克制短注 + 人物卡 + 指代线）或 `article`（长难句主干 + 逻辑连线 + 地道搭配 + 模糊整句参考译文）两套模板。
- **章节滑窗摘要**：长篇小说逐章处理时自动携带上一章 `entities` 摘要，保证人物译名和设定解释前后统一。
- **本地锚点自校验器**：LLM 返回的每条 `exact + prefix + suffix` 必须经过本地原文校验；轻微空白差异自动纠偏，幻觉条目直接剔除，再批量事务写入 PostgreSQL。

### 4.3 后端统一美式 TTS 与缓存（`backend/app/tts/`）
由后端统一代理、转换并落盘缓存到 `tts_cache`，彻底避免浏览器 CORS 与多端重复耗费额度：
1. **默认免费主力：Edge-TTS 美式神经音色**（如 `en-US-AvaMultilingualNeural`、`en-US-AndrewMultilingualNeural`），联网免费、自然度高，且原生返回**逐词时间轴（`word_timings`）**用于播放高亮跟随。
2. **可选高表现力美音：Gemini 3.8 TTS（`gemini-3.8-flash-lite-tts` / `gemini-3.8-flash-tts`）**——利用 Google AI Studio **Free Tier 免费额度**专门用于**点读单词、短语、精读难句及短篇外刊**（对话与重音表现力极强），命中 `tts_cache` 后永久复用。
3. **断网兜底与本地扩展**：前端检测离线或服务端不可用时自动降级为浏览器原生 **Web Speech API（`en-US`）**；后端预留 OpenAI 兼容接口，可按需挂接本地开源 `Kokoro-82M` 美音服务。

---

## 5. 极简高颜值阅读器设计（`frontend/`，基于 `foliate-js`）

### 5.1 四套自然美学主题（含森林 & 海洋系列）

每套主题均遵循**低对比度眩光、宽松行高（`1.95–2.1`）、配套莫兰迪低饱和标注色板**原则，确保同时开启多种下划线与连线依然高级柔和：

| 主题名称 | 背景色 / 表面色 | 正文墨色 | 气质与标注配色倾向 |
| :--- | :--- | :--- | :--- |
| **暖纸（Warm Paper）** | `#FAF8F3` 温润象牙纸 / `#F2EFE6` 卡片底 | `#2B2926` 暖炭黑 | 经典纸质书手感；搭配雾蓝、鼠尾草绿、柔琥珀、干枯玫瑰 |
| **林间晨雾（Forest Mist）** | `#F1F6F2` 浅松霜绿 / `#E5EFE7` 卡片底 | `#1E2E24` 深松针绿 | 清新护眼、适合长时间小说/外刊阅读；搭配苔藓绿、湖石青、暖橡木棕、浅蕨紫 |
| **静谧海岸（Ocean Calm）** | `#F0F6FA` 雾海浅蓝 / `#E4EEF5` 卡片底 | `#1A2B3C` 深靛青 | 通透冷静、适合理性外刊精读；搭配海盐蓝、浅青瓷、柔珊瑚、暖沙金 |
| **深海暗夜（Midnight Ocean）** | `#0F1B26` 深海渊蓝 / `#162635` 卡片底 | `#DCE7F0` 柔雾月白 | 夜间极度护眼不刺眼；搭配荧光降饱和的月光青、柔海蓝、浅琥珀、雾紫 |

### 5.2 `foliate-js` SVG Overlayer 渲染引擎扩展
1. **多种克制下划线**：在 `overlayer.js` 原生 `highlight` / `underline` / `squiggly` 基础上，扩展 **虚线下划线（`dashed-underline`）、双下划线（`double-underline`）、圆点下划线（`dotted-underline`）、虚线框（`box`）**；在沉浸模式下支持降低饱和度与线宽，尽量不打断心流。
2. **SVG 连接线图层（`LinkOverlay`）**：
   - 基于起止双端 CFI 计算 `Range.getClientRects()` 坐标，在同一页内绘制避让文本的**平滑贝塞尔弧线 + 方向箭头**；
   - **连线双模式小开关**：
     - **`always-faint`（常驻淡化）**：精读模式下当前页连线以低透明度常驻显示，点击或悬停某条线/端点时高亮并展示解释；
     - **`focus-only`（聚焦显示）**：默认只在关联词尾画一个极小的锚点标记，点击或悬停时才动态拉出完整连线。
   - **跨页降级**：当两端不在同一页（如手机竖屏）时，在可见端旁渲染小巧方向胶囊（`↖ 见上页: "expedition"`），点击先预览原句上下文，支持一键跳转。
3. **Anchor → CFI 懒编译与缓存**：首次打开某章时将 `data-pid` + `prefix/exact/suffix` 精准编译为 EPUB CFI 并异步回写 PostgreSQL；后续开书与缩放重排直接走原生 CFI 渲染。

### 5.3 极简克制交互（做减法）
- **极简顶栏（仅 4 个微控件）**：`沉浸 ↔ 精读`、`连线开关`、`🔊 朗读 + 语速胶囊`、`图例 & 主题`；往下滚动阅读时顶栏自动淡隐，把 90%+ 视野还给文字。
- **四级美音朗读 × 简洁语速调节**：
  - 注释卡片标题旁直接带 `🔊` 点读词条；划选任意词/短语浮出菜单首位即 `🔊 朗读`；长难句卡片带 `🔊 读本句` 与 `🔁 单句循环`；顶栏一键 `▶ / ⏸` 全文连读（播放跟随用极淡底纹，不与下划线打架）。
  - 语速胶囊点击循环切换 `0.75x / 0.85x / 1.0x / 1.15x / 1.25x / 1.5x`（长按可拖滑块 `0.5x–2.0x`），**分别记忆**「点读词句语速」与「全文连读语速」。
- **阅读期增 / 删 / 改 + 3 个零负担舒适细节**：
  - 点击已有下划线/高亮/连线，桌面端在右侧常驻精读边栏、手机端从底部弹出抽屉，直接改译注、换图例颜色/线型、或删除（实时 PATCH PostgreSQL）；
  - 拖选新文本可一键新建注释，或点「设为连线起点 → 再选终点成线」；
  - 卡片底部带一行**默认模糊、点击显现的参考整句译文**，右上角带 `☆` 一键归入**「本篇一分钟回顾清单」**；
  - **明确不做**：全词花屏染色、重型间隔重复背词面板、社交打卡干扰。

---

## 6. 分阶段实施路线图（Phase 0 ~ Phase 4）

> **本机环境确认**：`Python 3.15.2`、`Node v22.23.4`、`Git`、`Docker` 已就绪。

### Phase 0：静态 Web 手感与四套主题视觉原型（1–2 天）
- **产出**：`prototype/` 独立单页应用（无需启动 Docker，直接在浏览器打开实测）。
- **验证内容**：
  1. 实测 **暖纸 / 林间晨雾 / 静谧海岸 / 深海暗夜** 四套主题的配色质感与宽行距呼吸感；
  2. 验证小说样例与外刊样例下的 **沉浸 ↔ 精读切换**、**图例过滤**、**5 种下划线**、**SVG 曲线连接线（常驻淡化 ↔ 聚焦开关）**、**点击增删改**、**模糊参考译文**与 **`☆` 回顾清单**；
  3. 集成浏览器 **Web Speech API（`en-US`）** 验证词/短语/句/全文点读与双语速胶囊；
  4. 同时在桌面宽屏与手机窄屏下确认排版与交互顺手度。

### Phase 1：Docker + PostgreSQL 骨架与多格式转换管线（2–3 天）
- **产出**：`backend/` FastAPI + SQLAlchemy 2.0 + Alembic 迁移（6 张核心表）+ `docker-compose.yml`（支持内置 PG 或外连已有 PG）+ 多格式转规范 EPUB3 接口。
- **验收标准**：网页上传 `TXT / MD / PDF / EPUB` 或提交 `URL`，成功清洗、生成带 `data-pid` 的规范 EPUB3 并入库 `books`。

### Phase 2：LLM 预生成、锚点校验与后端美式 TTS 缓存（2 天）
- **产出**：`generator.py`（小说/外刊双模板）、`anchor_verifier.py`、Edge-TTS + 可选 Gemini 3.8 TTS 代理与 `tts_cache` 落盘服务。
- **验收标准**：一键将上传素材预生成注释/连线并经 ≥ 99% 锚点校验后写入 PostgreSQL；美音词句点读命中后端缓存秒播。

### Phase 3：正式前端 `foliate-js` 引擎与 SVG Overlayer（3–4 天）
- **产出**：`frontend/`（Vite + React + TS + `foliate-js`），实现四套主题样式注入、`overlayer.js` 多线型 + `LinkOverlay` 弧线与跨页胶囊、Anchor→CFI 编译回写、以及与 PostgreSQL 的实时增删改 API 对接。
- **验收标准**：在桌面和手机浏览器打开 EPUB 任意缩放字体与横竖屏，下划线与 SVG 连线零偏移；点击修改/删线/新建连线刷新页面后仍持久化同步。

### Phase 4：一体化 Docker 镜像、PWA 离线与全端验收（2–3 天）
- **产出**：多阶段一体化 `Dockerfile` + 完善 `docker-compose.yml`（适配 Dockge）、PWA 主屏安装与当前阅读书离线缓存、跨书搜索与 `.ann.json` 导入导出备份。
- **验收标准**：单命令 `docker compose up -d` 拉起服务，电脑浏览器 + 手机/平板浏览器实测全链路流畅闭环。
