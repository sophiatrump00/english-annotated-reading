/* ==========================================================================
   Phase 0 静态原型的核心数据与交互逻辑
   - 双样例（小说 / 外刊）
   - 7 种下划线与高亮、SVG Bezier 连线（常驻淡化 ↔ 聚焦显示）、跨页方向胶囊
   - 沉浸 ↔ 精读切换、图例过滤、点击增删改 (localStorage 持久化)
   - Web Speech API (en-US) 四级朗读 + 词句/全文双语速独立记忆
   ========================================================================== */

const STORAGE_KEY = "ear_proto_state_v1";

const LEGEND_CATEGORIES = [
  { key: "vocab", label: "重点词汇", colorVar: "--c-vocab", defaultStyle: "underline", showInImmersive: true, showInIntensive: true },
  { key: "idiom", label: "地道搭配 / 习语", colorVar: "--c-idiom", defaultStyle: "dashed-underline", showInImmersive: true, showInIntensive: true },
  { key: "syntax", label: "长难句主干", colorVar: "--c-syntax", defaultStyle: "double-underline", showInImmersive: false, showInIntensive: true },
  { key: "nuance", label: "熟词僻义 / 语境微义", colorVar: "--c-nuance", defaultStyle: "dotted-underline", showInImmersive: true, showInIntensive: true },
  { key: "rhetoric", label: "修辞与意象", colorVar: "--c-rhetoric", defaultStyle: "squiggly", showInImmersive: false, showInIntensive: true },
  { key: "key_point", label: "核心论点 / 伏笔", colorVar: "--c-key", defaultStyle: "highlight", showInImmersive: false, showInIntensive: true },
  { key: "clause_box", label: "特殊结构 / 倒装省略", colorVar: "--c-box", defaultStyle: "box", showInImmersive: false, showInIntensive: true },
];

const INITIAL_SAMPLES = {
  novel: {
    id: "novel",
    badge: "小说模式",
    kicker: "LITERARY FICTION · CHAPTER 1–2",
    title: "The Keeper of Saltwind Point",
    byline: "By Elena Marsh · 2 Chapters · Narrative & Coreference Sample",
    chapters: [
      {
        index: 0,
        title: "Chapter 1: The Lantern's Keep",
        paragraphs: [
          {
            pid: "c01-p001",
            text: "On the headland where the Atlantic gnawed endlessly at grey basalt, the lighthouse of Saltwind Point stood like a bleached bone against the storm. Clara Vance climbed the spiral iron stairs with a tin of whale-oil matches tucked inside her wool coat, listening to the gale rattle the thick storm shutters. She had inherited the post after her uncle, Old Barnaby, lost the strength in his knees, though the harbour board had muttered that a young woman had no business tending a coastal beacon alone.",
          },
          {
            pid: "c01-p002",
            text: "They had offered her a clerk's desk in Bristol instead, comfortable and dry, yet Clara refused to trade the salt-bitten horizon for ledger ink. Every evening at dusk she trimmed the brass wick and struck the first flame, watching its amber beam sweep across the shoals known as the Devil's Teeth. To the fishermen returning through the fog, that steady arc was not merely light; it was a promise that someone remained awake while the sea forgot their names.",
          },
          {
            pid: "c01-p003",
            text: "Down in the stone kitchen, Arthur Penrose waited beside a driftwood fire, his wet oilskin dripping onto the flagstones. He had rowed across the cove before the tide turned, bringing salt pork, a bundle of London newspapers, and a letter sealed in dark green wax. \"The Trinity House inspector is due on Friday,\" he said, holding his raw knuckles near the embers. \"He intends to test the new clockwork lens, and he already doubts the station logbooks.\"",
          },
          {
            pid: "c01-p004",
            text: "Clara set her lantern on the oak table and studied the envelope without breaking its seal. She knew well enough who had whispered in the inspector's ear: the same port magistrates who coveted the headland's timber lease. Yet beneath her calm expression, a quiet dread took root, for the brass clockwork had begun to skip a beat whenever the north wind blew hardest.",
          },
        ],
      },
      {
        index: 1,
        title: "Chapter 2: The Skipped Beat (跨段/跨页呼应演示)",
        paragraphs: [
          {
            pid: "c02-p001",
            text: "When she returned to the lantern room, the ominous metallic click reached her ears before she even saw the mechanism. The revolving carriage hesitated for half a heartbeat, then lurched forward with a groan of strained gears. If the lens stalled during Friday's inspection, the magistrates would seize their pretext and shut the light down for good.",
          },
        ],
      },
    ],
    entities: [
      { name: "Clara Vance", type: "Character", summary: "新任灯塔看守人，接替年迈的叔叔 Old Barnaby，拒绝布里斯托文员职位。", firstPid: "c01-p001" },
      { name: "Old Barnaby", type: "Character", summary: "上一任老看守人，因双膝无力退休；十年前曾做过齿轮应急修理。", firstPid: "c01-p001" },
      { name: "Arthur Penrose", type: "Character", summary: "驾船横渡海湾送补给与消息的友人，带来星期五视察的密信。", firstPid: "c01-p003" },
      { name: "Devil's Teeth", type: "Location", summary: "灯塔外险峻暗礁群（魔鬼之齿），渔民夜归全靠灯塔光束指引。", firstPid: "c01-p002" },
    ],
    annotations: [
      {
        id: "n-ann-1",
        categoryKey: "rhetoric",
        style: "squiggly",
        chapterIndex: 0,
        pid: "c01-p001",
        exact: "gnawed endlessly at grey basalt",
        shortGloss: "拟人化动词：海浪“不断啃噬”玄武岩",
        note: "gnaw 本义是动物啃咬，这里把大西洋写活，突出海岬长期受风浪侵蚀的荒凉力量感。",
        sentenceZh: "在大西洋日复一日啃噬着灰色玄武岩的海岬上，盐风角灯塔宛如暴风雨中一根风化发白的骨骸般矗立着。",
        starred: true,
      },
      {
        id: "n-ann-2",
        categoryKey: "idiom",
        style: "dashed-underline",
        chapterIndex: 0,
        pid: "c01-p001",
        exact: "had no business tending",
        shortGloss: "惯用表达：根本没资格/轮不到去照管",
        note: "have no business doing sth. 表示“无权/不该做某事”，比 shouldn't 语气更带轻蔑与质疑。",
        sentenceZh: "尽管港务局的人私下嘀咕说一个年轻姑娘家不该独自照管海岸灯塔，她还是在叔叔老巴纳比膝盖使不上劲后接下了这个差事。",
        starred: false,
      },
      {
        id: "n-ann-3",
        categoryKey: "nuance",
        style: "dotted-underline",
        chapterIndex: 0,
        pid: "c01-p002",
        exact: "trade the salt-bitten horizon for ledger ink",
        shortGloss: "借代对比：用海风侵蚀的地平线换取账簿墨水",
        note: "trade A for B（用 A 换 B）。ledger ink 借代枯燥安稳的文员工作，与 salt-bitten horizon 形成诗意反差。",
        sentenceZh: "他们原本在布里斯托给她安排了一个舒适干燥的文员办公桌，可克拉拉宁死也不愿用海风啮咬的天际线去换取账簿里的墨水。",
        starred: true,
      },
      {
        id: "n-ann-4",
        categoryKey: "vocab",
        style: "underline",
        chapterIndex: 0,
        pid: "c01-p004",
        exact: "coveted",
        shortGloss: "v. 垂涎，觊觎（含贬义）",
        note: "比 want 更强烈，常用于权力、利益或他人财产的贪婪企图。",
        sentenceZh: "她心里再清楚不过是谁在督察耳边吹的风：正是那批觊觎海岬木材租约的港口治安官。",
        starred: false,
      },
      {
        id: "n-ann-5",
        categoryKey: "key_point",
        style: "highlight",
        chapterIndex: 0,
        pid: "c01-p004",
        exact: "skip a beat",
        shortGloss: "伏笔线索：黄铜发条在北风大作时会“漏跳一拍”",
        note: "第一章结尾埋下的关键隐患，在第二章直接呼应为即将停转的机械危机。",
        sentenceZh: "然而在她平静的神色之下，一丝隐隐的恐惧悄然滋生——因为每当北风刮得最猛烈时，那套黄铜发条总要漏跳一拍。",
        starred: true,
      },
      {
        id: "n-ann-6",
        categoryKey: "syntax",
        style: "double-underline",
        chapterIndex: 1,
        pid: "c02-p001",
        exact: "If the lens stalled during Friday's inspection, the magistrates would seize their pretext",
        shortGloss: "虚拟条件句：一旦周五视察时透镜卡死，治安官就会趁机发难",
        note: "past subjunctive (stalled ... would seize) 表达对周五可能发生的灾难性后果的紧迫担忧；pretext 指“借口、托词”。",
        sentenceZh: "如果透镜在周五视察期间卡壳停转，治安官们就会抓住现成的借口，永久关闭这座灯塔。",
        starred: false,
      },
    ],
    links: [
      {
        id: "n-lnk-1",
        linkType: "coreference",
        label: "代词指代：They → harbour board",
        colorVar: "--link-coref",
        lineStyle: "solid",
        fromPid: "c01-p001",
        fromExact: "the harbour board",
        toPid: "c01-p002",
        toExact: "They",
        note: "第二段句首代词 They 跨段回指第一段末尾的 the harbour board（港务委员会）。",
      },
      {
        id: "n-lnk-2",
        linkType: "coreference",
        label: "指代消解：its → amber beam",
        colorVar: "--link-coref",
        lineStyle: "dashed",
        fromPid: "c01-p002",
        fromExact: "its amber beam",
        toPid: "c01-p002",
        toExact: "that steady arc",
        note: "that steady arc 复指前句中横扫魔鬼礁群的琥珀色光束（its amber beam）。",
      },
      {
        id: "n-lnk-3",
        linkType: "foreshadow",
        label: "跨章伏笔呼应",
        colorVar: "--link-echo",
        lineStyle: "dashed",
        crossSection: true,
        fromPid: "c01-p004",
        fromExact: "skip a beat",
        toPid: "c02-p001",
        toExact: "hesitated for half a heartbeat",
        note: "跨章节/跨页呼应：第一章结尾的 skip a beat 在第二章化为具体的故障表现 hesitated for half a heartbeat。",
      },
    ],
  },

  article: {
    id: "article",
    badge: "外刊精读",
    kicker: "ESSAY · URBAN CLIMATE & ARCHITECTURE",
    title: "How Ancient Courtyard Cities Outsmart Modern Heatwaves",
    byline: "By Marcus Thorne · Long-Sentence & Logic Analysis Sample",
    chapters: [
      {
        index: 0,
        title: "Part I: Cooling Without Compressors",
        paragraphs: [
          {
            pid: "a01-p001",
            text: "Across southern Spain and North Africa, summers that once arrived as brisk seasonal trials now settle over cities like a suffocating woollen blanket. Yet step inside a fifteenth-century Andalusian courtyard house at three in the afternoon, when the asphalt boulevard outside shimmers at forty-two degrees Celsius, and the air feels inexplicably forgiving. No mechanical chiller hums behind the limewashed arches; instead, an architecture forged long before fossil fuels quietly negotiates with physics.",
          },
          {
            pid: "a01-p002",
            text: "The secret of these vernacular dwellings, which contemporary planners increasingly study as passive thermal batteries rather than picturesque relics, lies in how they orchestrate shade, mass, and nocturnal air. Thick rammed-earth walls absorb solar radiation sluggishly through the glare of noon, delaying heat transfer until midnight. Meanwhile, narrow street canyons cast mutual shadows across neighbouring facades, preventing the pavement from banking the blistering energy that turns modern glass-and-concrete avenues into nocturnal ovens.",
          },
          {
            pid: "a01-p003",
            text: "Every air-conditioning condenser bolted to an apartment ledge cools one living room only by dumping waste heat onto the street below, escalating the urban heat-island effect in a self-defeating spiral. What appears to be private comfort becomes a collective thermal tax levied on pedestrians, delivery couriers, and neighbours who cannot afford round-the-clock refrigeration.",
          },
        ],
      },
      {
        index: 1,
        title: "Part II: Borrowing Wisdom Without Nostalgia",
        paragraphs: [
          {
            pid: "a02-p001",
            text: "When urban infrastructure works with local climate rhythms instead of fighting them behind hermetically sealed facades, resilience ceases to depend solely on uninterrupted megawatts. Even during a grid brownout at the peak of an August heat dome, a street designed around shade, thermal inertia, and cross-ventilation remains habitable—proving that some of the sharpest climate technologies of the twenty-first century were drafted five hundred years ago.",
          },
        ],
      },
    ],
    entities: [
      { name: "vernacular dwellings", type: "Concept", summary: "本土传统民居建筑：因地制宜使用当地材料与被动式降温智慧。", firstPid: "a01-p002" },
      { name: "urban heat-island effect", type: "Concept", summary: "城市热岛效应：建筑吸热与空调排热叠加使城区气温显著高于郊区。", firstPid: "a01-p003" },
    ],
    annotations: [
      {
        id: "a-ann-1",
        categoryKey: "nuance",
        style: "dotted-underline",
        chapterIndex: 0,
        pid: "a01-p001",
        exact: "inexplicably forgiving",
        shortGloss: "熟词僻义：forgiving 形容气候“宜人、不苛刻”",
        note: "forgiving 常指人“宽容的”，在建筑/气候语境里可译作“温和友善、让人喘得过气来”。",
        sentenceZh: "然而只要在下午三点迈进一座十五世纪的安达卢西亚庭院住宅——此时门外柏油大道在四十二度高温下热浪翻涌——屋里的空气却出奇地温润宜人。",
        starred: true,
      },
      {
        id: "a-ann-2",
        categoryKey: "syntax",
        style: "double-underline",
        chapterIndex: 0,
        pid: "a01-p002",
        exact: "The secret of these vernacular dwellings, which contemporary planners increasingly study as passive thermal batteries rather than picturesque relics, lies in how they orchestrate shade, mass, and nocturnal air",
        shortGloss: "长难句主干：The secret ... lies in how they orchestrate ...",
        note: "主语 The secret 与谓语 lies in 被长达 16 词的非限制性定语从句隔开；阅读时先抓主干“秘诀在于它们如何编排阴影、蓄热体与夜间空气”。",
        sentenceZh: "这些如今被规划师当作“被动式热电池”而非风景古迹来研究的传统民居，其秘诀在于巧妙调配阴凉、墙体热容与夜间冷空气。",
        starred: true,
      },
      {
        id: "a-ann-3",
        categoryKey: "vocab",
        style: "underline",
        chapterIndex: 0,
        pid: "a01-p002",
        exact: "banking",
        shortGloss: "v. 积蓄、存储（此处指路面吸储热能）",
        note: "bank 除了“银行/河岸”，作及物动词常表示像存钱一样把能量、热量或资源积攒下来。",
        sentenceZh: "与此同时，狭窄的街巷在相邻立面间彼此投下阴影，避免路面蓄积酷烈热量，以免把现代玻璃混凝土街道变成彻夜不凉的烤炉。",
        starred: false,
      },
      {
        id: "a-ann-4",
        categoryKey: "rhetoric",
        style: "squiggly",
        chapterIndex: 0,
        pid: "a01-p003",
        exact: "a collective thermal tax levied on pedestrians",
        shortGloss: "经济学隐喻：向行人征收的“集体热税”",
        note: "将私人空调外机排出的废热比作转嫁给公共空间的税负（negative externality），用词精准犀利。",
        sentenceZh: "看似私享的清凉，实则变成了向行人、外卖骑手以及负担不起全天制冷的邻居强行征收的一笔集体“热税”。",
        starred: true,
      },
      {
        id: "a-ann-5",
        categoryKey: "clause_box",
        style: "box",
        chapterIndex: 1,
        pid: "a02-p001",
        exact: "hermetically sealed facades",
        shortGloss: "核心意象：完全密封的玻璃幕墙",
        note: "hermetically sealed 指“气密封闭的”，暗指现代写字楼完全切断自然通风、重度依赖电力。",
        sentenceZh: "当城市基础设施学会顺应地方气候节律，而不是躲在完全密封的幕墙后与之对抗时，城市的韧性便不再单纯依赖永不间断的兆瓦电力。",
        starred: false,
      },
    ],
    links: [
      {
        id: "a-lnk-1",
        linkType: "syntax_sv",
        label: "长距主谓连接：The secret ──▶ lies in",
        colorVar: "--link-syntax",
        lineStyle: "solid",
        fromPid: "a01-p002",
        fromExact: "The secret",
        toPid: "a01-p002",
        toExact: "lies in",
        note: "跨越定语从句连接真正的主语（The secret）与核心谓语动词（lies in）。",
      },
      {
        id: "a-lnk-2",
        linkType: "discourse",
        label: "因果闭环：dumping waste heat → collective thermal tax",
        colorVar: "--link-echo",
        lineStyle: "dashed",
        fromPid: "a01-p003",
        fromExact: "dumping waste heat",
        toPid: "a01-p003",
        toExact: "collective thermal tax",
        note: "上句具体的物理动作（向街道排废热）直接引出下句的抽象概念（集体热税）。",
      },
      {
        id: "a-lnk-3",
        linkType: "foreshadow",
        label: "跨节呼应：passive thermal batteries ↔ thermal inertia",
        colorVar: "--link-coref",
        lineStyle: "dashed",
        crossSection: true,
        fromPid: "a01-p002",
        fromExact: "passive thermal batteries",
        toPid: "a02-p001",
        toExact: "thermal inertia",
        note: "Part II 结语中的 thermal inertia（热惰性）跨节呼应 Part I 提出的 passive thermal batteries（被动热电池）。",
      },
    ],
  },
};

const SPEED_PRESETS = [0.75, 0.85, 1.0, 1.15, 1.25, 1.5];

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return {
    theme: "warm-paper",
    mode: "intensive",
    linkMode: "always-faint",
    sampleId: "novel",
    wordSpeed: 0.9,
    articleSpeed: 1.0,
    hiddenCategories: [],
    samples: structuredClone(INITIAL_SAMPLES),
  };
}

let state = loadState();
let selectedItem = null; // { kind: 'annotation'|'link', id }
let pendingLinkStart = null; // { pid, exact }
let pendingSelection = null; // { pid, exact }
let lastSpeedScope = "article"; // 'word' | 'article'
let ttsState = {
  active: false,
  loopSentence: false,
  speakingPid: null,
  queue: [],
  queueIdx: 0,
};

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}
}

function getCurrentSample() {
  return state.samples[state.sampleId];
}

function getCategoryMeta(key) {
  return LEGEND_CATEGORIES.find((c) => c.key === key) || LEGEND_CATEGORIES[0];
}

function isCategoryVisible(key) {
  if (state.hiddenCategories.includes(key)) return false;
  const meta = getCategoryMeta(key);
  return state.mode === "immersive" ? meta.showInImmersive : meta.showInIntensive;
}

/* ==========================================================================
   DOM 引用与初始化
   ========================================================================== */

const el = {
  html: document.documentElement,
  topbar: document.getElementById("topbar"),
  docBadge: document.getElementById("doc-badge"),
  btnMode: document.getElementById("btn-mode"),
  labelMode: document.getElementById("label-mode"),
  btnLinkMode: document.getElementById("btn-link-mode"),
  labelLinkMode: document.getElementById("label-link-mode"),
  btnTtsPlay: document.getElementById("btn-tts-play"),
  iconTtsPlay: document.getElementById("icon-tts-play"),
  btnSpeed: document.getElementById("btn-speed"),
  labelSpeed: document.getElementById("label-speed"),
  speedPopover: document.getElementById("speed-popover"),
  speedScopeLabel: document.getElementById("speed-scope-label"),
  speedSlider: document.getElementById("speed-slider"),
  speedSliderVal: document.getElementById("speed-slider-val"),
  btnDrawerMenu: document.getElementById("btn-drawer-menu"),
  legendPopover: document.getElementById("legend-popover"),
  legendList: document.getElementById("legend-list"),
  reviewCount: document.getElementById("review-count"),
  entityCount: document.getElementById("entity-count"),
  readerPaper: document.getElementById("reader-paper"),
  linkSvg: document.getElementById("link-svg"),
  articleKicker: document.getElementById("article-kicker"),
  articleTitle: document.getElementById("article-title"),
  articleByline: document.getElementById("article-byline"),
  articleBody: document.getElementById("article-body"),
  inspector: document.getElementById("inspector"),
  inspectorContent: document.getElementById("inspector-content"),
  drawerHandle: document.getElementById("drawer-handle"),
  selectionMenu: document.getElementById("selection-menu"),
  selSpeak: document.getElementById("sel-speak"),
  selAnnotate: document.getElementById("sel-annotate"),
  selLink: document.getElementById("sel-link"),
  linkBanner: document.getElementById("link-banner"),
  linkStartPreview: document.getElementById("link-start-preview"),
  btnCancelLink: document.getElementById("btn-cancel-link"),
  modalBackdrop: document.getElementById("modal-backdrop"),
  modalTitle: document.getElementById("modal-title"),
  modalBody: document.getElementById("modal-body"),
  btnCloseModal: document.getElementById("btn-close-modal"),
  btnOpenReview: document.getElementById("btn-open-review"),
  btnOpenXray: document.getElementById("btn-open-xray"),
  btnResetDemo: document.getElementById("btn-reset-demo"),
};

function applyRootAttributes() {
  el.html.setAttribute("data-theme", state.theme);
  el.html.setAttribute("data-mode", state.mode);
  el.html.setAttribute("data-link-mode", state.linkMode);

  el.labelMode.textContent = state.mode === "immersive" ? "沉浸" : "精读";
  el.btnMode.classList.toggle("active", state.mode === "intensive");

  el.labelLinkMode.textContent = state.linkMode === "always-faint" ? "连线淡显" : "连线聚焦";
  el.btnLinkMode.classList.toggle("active", state.linkMode === "always-faint");

  const activeSpeed = lastSpeedScope === "word" ? state.wordSpeed : state.articleSpeed;
  el.labelSpeed.textContent = `${Number(activeSpeed).toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}x`;
  el.speedScopeLabel.textContent = lastSpeedScope === "word" ? "点读词句语速（独立记忆）" : "全文连读语速（独立记忆）";
  el.speedSlider.value = String(activeSpeed);
  el.speedSliderVal.textContent = `${Number(activeSpeed).toFixed(2)}x`;

  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-theme-choice") === state.theme);
  });
  document.querySelectorAll("[data-sample]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-sample") === state.sampleId);
  });
}

/* ==========================================================================
   正文渲染与安全片段高亮（同一段落内多标注无重叠切分）
   ========================================================================== */

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function buildAnnotatedParagraphHTML(paragraph, visibleAnns, visibleLinks) {
  const text = paragraph.text;
  const spans = [];

  for (const ann of visibleAnns) {
    const idx = text.indexOf(ann.exact);
    if (idx !== -1) {
      spans.push({ start: idx, end: idx + ann.exact.length, kind: "ann", item: ann });
    }
  }

  for (const lnk of visibleLinks) {
    if (lnk.fromPid === paragraph.pid) {
      const idx = text.indexOf(lnk.fromExact);
      if (idx !== -1) spans.push({ start: idx, end: idx + lnk.fromExact.length, kind: "link-from", item: lnk });
    }
    if (lnk.toPid === paragraph.pid) {
      const idx = text.indexOf(lnk.toExact);
      if (idx !== -1) spans.push({ start: idx, end: idx + lnk.toExact.length, kind: "link-to", item: lnk });
    }
  }

  // Sort by start, longer annotations prioritized
  spans.sort((a, b) => a.start - b.start || (a.kind === "ann" ? -1 : 1));

  // Build non-overlapping segments for text, while wrapping link endpoints cleanly
  let cursor = 0;
  let html = "";
  const usedRanges = [];

  for (const sp of spans) {
    if (sp.start < cursor) continue;
    // avoid overlapping with already emitted span
    if (usedRanges.some((r) => !(sp.end <= r.start || sp.start >= r.end))) continue;
    usedRanges.push({ start: sp.start, end: sp.end });

    if (sp.start > cursor) {
      html += escapeHtml(text.slice(cursor, sp.start));
    }

    const slice = escapeHtml(text.slice(sp.start, sp.end));
    if (sp.kind === "ann") {
      const cat = getCategoryMeta(sp.item.categoryKey);
      const style = sp.item.style || cat.defaultStyle;
      const selectedCls = selectedItem?.kind === "annotation" && selectedItem.id === sp.item.id ? "is-selected" : "";
      html += `<span class="ann-span ann-style-${style} ${selectedCls}" style="--ann-color:var(${cat.colorVar})" data-ann-id="${sp.item.id}">${slice}</span>`;
    } else if (sp.kind === "link-from") {
      html += `<span class="link-endpoint" data-link-from="${sp.item.id}">${slice}</span>`;
    } else {
      html += `<span class="link-endpoint" data-link-to="${sp.item.id}">${slice}</span>`;
      if (sp.item.crossSection) {
        html += `<button type="button" class="cross-capsule" data-jump-link="${sp.item.id}" title="点击预览上文原句并跳转">↖ 见前文: "${escapeHtml(sp.item.fromExact)}"</button>`;
      }
    }
    cursor = sp.end;
  }

  if (cursor < text.length) {
    html += escapeHtml(text.slice(cursor));
  }
  return html;
}

function renderDocument() {
  const sample = getCurrentSample();
  el.docBadge.textContent = sample.badge;
  el.articleKicker.textContent = sample.kicker;
  el.articleTitle.textContent = sample.title;
  el.articleByline.textContent = sample.byline;

  const visibleAnns = sample.annotations.filter((a) => isCategoryVisible(a.categoryKey));
  const visibleLinks = state.mode === "immersive" ? [] : sample.links;

  let bodyHtml = "";
  for (const ch of sample.chapters) {
    bodyHtml += `<h2 class="chapter-heading">${escapeHtml(ch.title)}</h2>`;
    for (const para of ch.paragraphs) {
      const pAnns = visibleAnns.filter((a) => a.pid === para.pid);
      const pLinks = visibleLinks.filter((l) => l.fromPid === para.pid || l.toPid === para.pid);
      const speakingCls = ttsState.speakingPid === para.pid ? "tts-speaking" : "";
      bodyHtml += `<p class="para-block ${speakingCls}" data-pid="${para.pid}"><span class="para-pid">${para.pid}</span>${buildAnnotatedParagraphHTML(para, pAnns, pLinks)}</p>`;
    }
  }
  el.articleBody.innerHTML = bodyHtml;

  renderLegendPopover();
  requestAnimationFrame(renderSvgLinks);
}

/* ==========================================================================
   SVG 连线图层 (避让正文的弧线 + 常驻淡化 ↔ 聚焦显示)
   ========================================================================== */

function findEndpointElement(link, role) {
  const pid = role === "from" ? link.fromPid : link.toPid;
  const exact = role === "from" ? link.fromExact : link.toExact;
  const p = el.articleBody.querySelector(`[data-pid="${pid}"]`);
  if (!p) return null;
  const direct = p.querySelector(`[data-link-${role}="${link.id}"]`);
  if (direct) return direct;
  // Fallback if covered inside an annotation span
  const annCandidates = p.querySelectorAll(".ann-span");
  for (const cand of annCandidates) {
    if (cand.textContent.includes(exact) || exact.includes(cand.textContent)) return cand;
  }
  return p;
}

function renderSvgLinks() {
  const sample = getCurrentSample();
  const svg = el.linkSvg;
  svg.innerHTML = "";
  if (state.mode === "immersive") return;

  const paperRect = el.readerPaper.getBoundingClientRect();
  svg.setAttribute("viewBox", `0 0 ${paperRect.width} ${paperRect.height}`);

  // Arrowhead defs
  const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
  for (const [id, varName] of [["arr-coref", "--link-coref"], ["arr-syntax", "--link-syntax"], ["arr-echo", "--link-echo"]]) {
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    marker.setAttribute("id", id);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "7");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "6");
    marker.setAttribute("markerHeight", "6");
    marker.setAttribute("orient", "auto-start-reverse");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M 0 1.5 L 8 5 L 0 8.5 z");
    path.setAttribute("fill", `var(${varName})`);
    marker.appendChild(path);
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  for (const lnk of sample.links) {
    if (lnk.crossSection) continue; // Cross-page/section rendered as directional capsule
    const fromEl = findEndpointElement(lnk, "from");
    const toEl = findEndpointElement(lnk, "to");
    if (!fromEl || !toEl) continue;

    const r1 = fromEl.getBoundingClientRect();
    const r2 = toEl.getBoundingClientRect();
    const x1 = r1.left - paperRect.left + r1.width * 0.5;
    const y1 = r1.bottom - paperRect.top + 2;
    const x2 = r2.left - paperRect.left + r2.width * 0.5;
    const y2 = r2.top - paperRect.top - 2;

    const isSelected = selectedItem?.kind === "link" && selectedItem.id === lnk.id;
    const color = `var(${lnk.colorVar || "--link-coref"})`;
    const markerId = lnk.colorVar === "--link-syntax" ? "arr-syntax" : lnk.colorVar === "--link-echo" ? "arr-echo" : "arr-coref";

    // Smooth curve bowing slightly outward so it avoids cutting straight through words
    const dy = y2 - y1;
    const bow = Math.abs(dy) < 28 ? -26 : Math.min(48, Math.max(22, Math.abs(x2 - x1) * 0.25));
    const cx1 = x1 + (Math.abs(dy) < 28 ? 0 : bow);
    const cy1 = y1 + (Math.abs(dy) < 28 ? bow : dy * 0.35);
    const cx2 = x2 + (Math.abs(dy) < 28 ? 0 : bow);
    const cy2 = y2 - (Math.abs(dy) < 28 ? -bow : dy * 0.35);
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${cy1.toFixed(1)}, ${cx2.toFixed(1)} ${cy2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const showFullArc = state.linkMode === "always-faint" || isSelected;

    const arc = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arc.setAttribute("d", d);
    arc.setAttribute("fill", "none");
    arc.setAttribute("stroke", color);
    arc.setAttribute("stroke-width", isSelected ? "2.1" : "1.45");
    if (lnk.lineStyle === "dashed") arc.setAttribute("stroke-dasharray", "5 4");
    arc.setAttribute("marker-end", `url(#${markerId})`);
    arc.style.opacity = isSelected ? "0.95" : showFullArc ? "0.34" : "0";
    arc.style.transition = "opacity 160ms ease";

    // Wide invisible hit path for effortless click/hover
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.setAttribute("d", d);
    hit.setAttribute("fill", "none");
    hit.setAttribute("stroke", "transparent");
    hit.setAttribute("stroke-width", "14");
    hit.classList.add("link-hit");

    const dot1 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot1.setAttribute("cx", x1);
    dot1.setAttribute("cy", y1 - 3);
    dot1.setAttribute("r", isSelected ? "4.5" : "3.2");
    dot1.setAttribute("fill", color);
    dot1.style.opacity = isSelected ? "1" : "0.65";
    dot1.classList.add("link-dot-hit");

    const dot2 = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot2.setAttribute("cx", x2);
    dot2.setAttribute("cy", y2 + 3);
    dot2.setAttribute("r", isSelected ? "4.5" : "3.2");
    dot2.setAttribute("fill", color);
    dot2.style.opacity = isSelected ? "1" : "0.65";
    dot2.classList.add("link-dot-hit");

    const hoverIn = () => {
      arc.style.opacity = "0.9";
      dot1.style.opacity = "1";
      dot2.style.opacity = "1";
    };
    const hoverOut = () => {
      if (!isSelected) {
        arc.style.opacity = state.linkMode === "always-faint" ? "0.34" : "0";
        dot1.style.opacity = "0.65";
        dot2.style.opacity = "0.65";
      }
    };
    const onSelect = (ev) => {
      ev.stopPropagation();
      selectLink(lnk.id);
    };

    for (const target of [hit, dot1, dot2]) {
      target.addEventListener("mouseenter", hoverIn);
      target.addEventListener("mouseleave", hoverOut);
      target.addEventListener("click", onSelect);
    }

    g.appendChild(arc);
    g.appendChild(hit);
    g.appendChild(dot1);
    g.appendChild(dot2);
    svg.appendChild(g);
  }
}

/* ==========================================================================
   图例面板 / 详情与编辑面板（桌面侧栏 & 手机底抽屉）
   ========================================================================== */

function renderLegendPopover() {
  const sample = getCurrentSample();
  el.legendList.innerHTML = LEGEND_CATEGORIES.map((cat) => {
    const off = state.hiddenCategories.includes(cat.key);
    return `
      <div class="legend-item ${off ? "off" : ""}" data-toggle-cat="${cat.key}">
        <span class="legend-sample ann-style-${cat.defaultStyle}" style="--ann-color:var(${cat.colorVar})">${cat.label}</span>
        <span>${off ? "已隐藏" : "显示"}</span>
      </div>
    `;
  }).join("");

  const starredCount = sample.annotations.filter((a) => a.starred).length;
  el.reviewCount.textContent = String(starredCount);
  el.entityCount.textContent = String(sample.entities.length);
}

function getParagraphText(pid) {
  const sample = getCurrentSample();
  for (const ch of sample.chapters) {
    const found = ch.paragraphs.find((p) => p.pid === pid);
    if (found) return found.text;
  }
  return "";
}

function selectAnnotation(id) {
  selectedItem = { kind: "annotation", id };
  renderDocument();
  const sample = getCurrentSample();
  const ann = sample.annotations.find((a) => a.id === id);
  if (!ann) return;

  const styleOptions = ["underline", "dashed-underline", "double-underline", "dotted-underline", "squiggly", "highlight", "box"]
    .map((st) => `<option value="${st}" ${(ann.style || getCategoryMeta(ann.categoryKey).defaultStyle) === st ? "selected" : ""}>${st}</option>`)
    .join("");

  const catOptions = LEGEND_CATEGORIES.map(
    (c) => `<option value="${c.key}" ${ann.categoryKey === c.key ? "selected" : ""}>${c.label}</option>`
  ).join("");

  const sentence = findSentenceContaining(getParagraphText(ann.pid), ann.exact);

  el.inspectorContent.innerHTML = `
    <div class="card-header">
      <div class="card-exact">${escapeHtml(ann.exact)}</div>
      <div class="card-actions-top">
        <button class="icon-btn" id="ins-speak-word" type="button" title="美音点读词条">🔊</button>
        <button class="icon-btn ${ann.starred ? "starred" : ""}" id="ins-star" type="button" title="加入一分钟回顾清单">${ann.starred ? "★" : "☆"}</button>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label">图例分类 &amp; 线型</label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <select id="edit-cat" class="field-select">${catOptions}</select>
        <select id="edit-style" class="field-select">${styleOptions}</select>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label">简明释义 (Short Gloss)</label>
      <input id="edit-gloss" class="field-input" value="${escapeHtml(ann.shortGloss || "")}" />
    </div>

    <div class="field-group">
      <label class="field-label">语境解析与搭配笔记</label>
      <textarea id="edit-note" class="field-textarea">${escapeHtml(ann.note || "")}</textarea>
    </div>

    <div class="sentence-reveal-box">
      <div class="sentence-reveal-head">
        <span>所在句参考译文（点击显现）</span>
        <div style="display:flex;gap:4px;">
          <button class="icon-btn" id="ins-speak-sentence" type="button" title="朗读本句">🔊 读句</button>
          <button class="icon-btn ${ttsState.loopSentence ? "looping" : ""}" id="ins-loop-sentence" type="button" title="单句循环精听">🔁</button>
        </div>
      </div>
      <div id="blurred-zh" class="blurred-zh">${escapeHtml(ann.sentenceZh || "暂无参考译文，可在下方补充保存。")}</div>
    </div>

    <div class="field-group" style="margin-top:10px;">
      <label class="field-label">编辑参考译文</label>
      <input id="edit-zh" class="field-input" value="${escapeHtml(ann.sentenceZh || "")}" />
    </div>

    <div class="inspector-footer-actions">
      <button id="btn-delete-ann" class="btn-danger" type="button">删除注释</button>
      <button id="btn-save-ann" class="btn-primary" type="button">保存修改</button>
    </div>
  `;

  el.inspector.classList.add("mobile-open");

  document.getElementById("ins-speak-word").onclick = () => speakText(ann.exact, "word", ann.pid);
  document.getElementById("ins-speak-sentence").onclick = () => speakText(sentence, "word", ann.pid, false);
  document.getElementById("ins-loop-sentence").onclick = (e) => {
    ttsState.loopSentence = !ttsState.loopSentence;
    e.currentTarget.classList.toggle("looping", ttsState.loopSentence);
    if (ttsState.loopSentence) {
      speakText(sentence, "word", ann.pid, true);
    } else {
      stopAllSpeech();
    }
  };
  document.getElementById("ins-star").onclick = () => {
    ann.starred = !ann.starred;
    saveState();
    selectAnnotation(ann.id);
    renderLegendPopover();
  };
  document.getElementById("blurred-zh").onclick = (e) => {
    e.currentTarget.classList.toggle("revealed");
  };
  document.getElementById("btn-save-ann").onclick = () => {
    ann.categoryKey = document.getElementById("edit-cat").value;
    ann.style = document.getElementById("edit-style").value;
    ann.shortGloss = document.getElementById("edit-gloss").value.trim();
    ann.note = document.getElementById("edit-note").value.trim();
    ann.sentenceZh = document.getElementById("edit-zh").value.trim();
    saveState();
    renderDocument();
    selectAnnotation(ann.id);
  };
  document.getElementById("btn-delete-ann").onclick = () => {
    sample.annotations = sample.annotations.filter((a) => a.id !== ann.id);
    selectedItem = null;
    saveState();
    renderEmptyInspector();
    renderDocument();
  };
}

function selectLink(id) {
  selectedItem = { kind: "link", id };
  renderDocument();
  const sample = getCurrentSample();
  const lnk = sample.links.find((l) => l.id === id);
  if (!lnk) return;

  const fromText = getParagraphText(lnk.fromPid);

  el.inspectorContent.innerHTML = `
    <div class="card-header">
      <div class="card-exact">${escapeHtml(lnk.label)}</div>
      <div class="card-actions-top">
        <button class="icon-btn" id="lnk-jump-from" type="button" title="跳转到起点">↗ 起点</button>
      </div>
    </div>

    <div class="sentence-reveal-box" style="margin-top:0;margin-bottom:12px;">
      <div class="sentence-reveal-head"><span>起点上下文 (${lnk.fromPid})</span></div>
      <div style="font-size:12.5px;line-height:1.55;">“…${escapeHtml(findSentenceContaining(fromText, lnk.fromExact))}”</div>
      <div style="margin-top:6px;font-size:12px;color:var(--ink-muted);">终点 (${lnk.toPid})：<strong>${escapeHtml(lnk.toExact)}</strong></div>
    </div>

    <div class="field-group">
      <label class="field-label">连线标签与线型</label>
      <div style="display:grid;grid-template-columns:1fr 110px;gap:8px;">
        <input id="edit-lnk-label" class="field-input" value="${escapeHtml(lnk.label)}" />
        <select id="edit-lnk-style" class="field-select">
          <option value="solid" ${lnk.lineStyle === "solid" ? "selected" : ""}>实线 solid</option>
          <option value="dashed" ${lnk.lineStyle === "dashed" ? "selected" : ""}>虚线 dashed</option>
        </select>
      </div>
    </div>

    <div class="field-group">
      <label class="field-label">关联讲解</label>
      <textarea id="edit-lnk-note" class="field-textarea">${escapeHtml(lnk.note || "")}</textarea>
    </div>

    <div class="inspector-footer-actions">
      <button id="btn-delete-lnk" class="btn-danger" type="button">删除连线</button>
      <button id="btn-save-lnk" class="btn-primary" type="button">保存修改</button>
    </div>
  `;

  el.inspector.classList.add("mobile-open");

  document.getElementById("lnk-jump-from").onclick = () => jumpToParagraph(lnk.fromPid);
  document.getElementById("btn-save-lnk").onclick = () => {
    lnk.label = document.getElementById("edit-lnk-label").value.trim() || lnk.label;
    lnk.lineStyle = document.getElementById("edit-lnk-style").value;
    lnk.note = document.getElementById("edit-lnk-note").value.trim();
    saveState();
    renderDocument();
    selectLink(lnk.id);
  };
  document.getElementById("btn-delete-lnk").onclick = () => {
    sample.links = sample.links.filter((l) => l.id !== lnk.id);
    selectedItem = null;
    saveState();
    renderEmptyInspector();
    renderDocument();
  };
}

function renderEmptyInspector() {
  el.inspector.classList.remove("mobile-open");
  el.inspectorContent.innerHTML = `
    <div class="inspector-empty">
      <p class="empty-title">点击任意标注或连线</p>
      <p class="empty-desc">在此查看词义、长难句拆解、参考整句译文（默认模糊保护心流），或随时增删改与星标收藏。</p>
    </div>
  `;
}

function jumpToParagraph(pid) {
  const target = el.articleBody.querySelector(`[data-pid="${pid}"]`);
  if (!target) return;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.classList.add("tts-speaking");
  setTimeout(() => target.classList.remove("tts-speaking"), 1600);
}

/* ==========================================================================
   Web Speech API (en-US) 四级点读 + 双语速独立记忆
   ========================================================================== */

function findSentenceContaining(paragraphText, needle) {
  if (!paragraphText) return needle;
  const sentences = paragraphText.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) || [paragraphText];
  const hit = sentences.find((s) => s.includes(needle));
  return (hit || paragraphText).trim();
}

function stopAllSpeech() {
  ttsState.active = false;
  ttsState.loopSentence = false;
  ttsState.speakingPid = null;
  el.iconTtsPlay.textContent = "▶";
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  renderDocument();
}

function pickUsVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => v.lang === "en-US" && /Natural|Ava|Andrew|Aria|Jenny|Samantha|Google US/i.test(v.name)) ||
    voices.find((v) => v.lang.startsWith("en-US")) ||
    voices.find((v) => v.lang.startsWith("en")) ||
    null
  );
}

function speakText(text, scope = "word", pid = null, loop = false) {
  lastSpeedScope = scope;
  applyRootAttributes();
  if (!("speechSynthesis" in window)) return;

  window.speechSynthesis.cancel();
  ttsState.active = scope === "article";
  ttsState.loopSentence = loop;
  ttsState.speakingPid = pid;
  renderDocument();

  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = "en-US";
  const voice = pickUsVoice();
  if (voice) utt.voice = voice;
  utt.rate = scope === "word" ? state.wordSpeed : state.articleSpeed;

  utt.onend = () => {
    if (ttsState.loopSentence && loop) {
      speakText(text, scope, pid, true);
    } else if (scope === "article" && ttsState.active) {
      ttsState.queueIdx += 1;
      if (ttsState.queueIdx < ttsState.queue.length) {
        const next = ttsState.queue[ttsState.queueIdx];
        speakText(next.text, "article", next.pid, false);
      } else {
        stopAllSpeech();
      }
    } else {
      ttsState.speakingPid = null;
      renderDocument();
    }
  };

  window.speechSynthesis.speak(utt);
}

function toggleArticlePlayback() {
  if (ttsState.active) {
    stopAllSpeech();
    return;
  }
  const sample = getCurrentSample();
  ttsState.queue = sample.chapters.flatMap((c) => c.paragraphs);
  ttsState.queueIdx = 0;
  if (ttsState.queue.length === 0) return;
  el.iconTtsPlay.textContent = "⏸";
  const first = ttsState.queue[0];
  speakText(first.text, "article", first.pid, false);
}

/* ==========================================================================
   划词交互：朗读 / 新增注释 / 手动创建连线
   ========================================================================== */

function handleTextSelection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    el.selectionMenu.classList.add("hidden");
    return;
  }
  const exact = sel.toString().trim();
  if (!exact || exact.length > 260) {
    el.selectionMenu.classList.add("hidden");
    return;
  }

  let node = sel.anchorNode;
  while (node && node !== el.articleBody && !(node instanceof HTMLElement && node.dataset?.pid)) {
    node = node.parentNode;
  }
  if (!node || !node.dataset?.pid) {
    el.selectionMenu.classList.add("hidden");
    return;
  }

  const pid = node.dataset.pid;
  if (pendingLinkStart) {
    const sample = getCurrentSample();
    const newLink = {
      id: `lnk-${Date.now()}`,
      linkType: "user_link",
      label: `${pendingLinkStart.exact} ──▶ ${exact}`,
      colorVar: "--link-coref",
      lineStyle: "solid",
      fromPid: pendingLinkStart.pid,
      fromExact: pendingLinkStart.exact,
      toPid: pid,
      toExact: exact,
      note: "用户手动创建的语义/指代连线。",
    };
    sample.links.push(newLink);
    pendingLinkStart = null;
    el.linkBanner.classList.add("hidden");
    sel.removeAllRanges();
    saveState();
    selectLink(newLink.id);
    return;
  }

  pendingSelection = { pid, exact };
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  el.selectionMenu.style.left = `${Math.max(12, Math.min(window.innerWidth - 260, rect.left))}px`;
  el.selectionMenu.style.top = `${Math.max(54, rect.top - 44)}px`;
  el.selectionMenu.classList.remove("hidden");
}

/* ==========================================================================
   事件绑定
   ========================================================================== */

el.btnMode.addEventListener("click", () => {
  state.mode = state.mode === "immersive" ? "intensive" : "immersive";
  saveState();
  applyRootAttributes();
  renderDocument();
});

el.btnLinkMode.addEventListener("click", () => {
  state.linkMode = state.linkMode === "always-faint" ? "focus-only" : "always-faint";
  saveState();
  applyRootAttributes();
  renderSvgLinks();
});

el.btnTtsPlay.addEventListener("click", toggleArticlePlayback);

let pressTimer = null;
el.btnSpeed.addEventListener("pointerdown", () => {
  pressTimer = setTimeout(() => {
    pressTimer = null;
    el.speedPopover.classList.toggle("hidden");
  }, 420);
});

el.btnSpeed.addEventListener("pointerup", () => {
  if (pressTimer) {
    clearTimeout(pressTimer);
    pressTimer = null;
    const current = lastSpeedScope === "word" ? state.wordSpeed : state.articleSpeed;
    const idx = SPEED_PRESETS.findIndex((p) => Math.abs(p - current) < 0.04);
    const next = SPEED_PRESETS[(idx + 1) % SPEED_PRESETS.length];
    if (lastSpeedScope === "word") state.wordSpeed = next;
    else state.articleSpeed = next;
    saveState();
    applyRootAttributes();
  }
});

el.btnSpeed.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  el.speedPopover.classList.toggle("hidden");
});

el.speedSlider.addEventListener("input", (e) => {
  const val = parseFloat(e.target.value);
  if (lastSpeedScope === "word") state.wordSpeed = val;
  else state.articleSpeed = val;
  saveState();
  applyRootAttributes();
});

el.btnDrawerMenu.addEventListener("click", (e) => {
  e.stopPropagation();
  const open = el.legendPopover.classList.toggle("hidden");
  el.btnDrawerMenu.setAttribute("aria-expanded", String(!open));
});

document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.theme = btn.getAttribute("data-theme-choice");
    saveState();
    applyRootAttributes();
  });
});

document.querySelectorAll("[data-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    stopAllSpeech();
    state.sampleId = btn.getAttribute("data-sample");
    selectedItem = null;
    saveState();
    applyRootAttributes();
    renderEmptyInspector();
    renderDocument();
  });
});

el.legendList.addEventListener("click", (e) => {
  const item = e.target.closest("[data-toggle-cat]");
  if (!item) return;
  const key = item.getAttribute("data-toggle-cat");
  if (state.hiddenCategories.includes(key)) {
    state.hiddenCategories = state.hiddenCategories.filter((k) => k !== key);
  } else {
    state.hiddenCategories.push(key);
  }
  saveState();
  renderDocument();
});

el.articleBody.addEventListener("click", (e) => {
  const jumpBtn = e.target.closest("[data-jump-link]");
  if (jumpBtn) {
    e.stopPropagation();
    selectLink(jumpBtn.getAttribute("data-jump-link"));
    return;
  }
  const annEl = e.target.closest("[data-ann-id]");
  if (annEl) {
    e.stopPropagation();
    selectAnnotation(annEl.getAttribute("data-ann-id"));
    return;
  }
  const lnkEl = e.target.closest("[data-link-from], [data-link-to]");
  if (lnkEl) {
    e.stopPropagation();
    const id = lnkEl.getAttribute("data-link-from") || lnkEl.getAttribute("data-link-to");
    selectLink(id);
  }
});

el.articleBody.addEventListener("mouseup", () => setTimeout(handleTextSelection, 10));
el.articleBody.addEventListener("touchend", () => setTimeout(handleTextSelection, 10));

el.selSpeak.addEventListener("click", () => {
  if (!pendingSelection) return;
  speakText(pendingSelection.exact, "word", pendingSelection.pid, false);
  el.selectionMenu.classList.add("hidden");
});

el.selAnnotate.addEventListener("click", () => {
  if (!pendingSelection) return;
  const sample = getCurrentSample();
  const newAnn = {
    id: `ann-${Date.now()}`,
    categoryKey: "vocab",
    style: "underline",
    chapterIndex: 0,
    pid: pendingSelection.pid,
    exact: pendingSelection.exact,
    shortGloss: "新增精读释义（可右侧编辑）",
    note: "",
    sentenceZh: "",
    starred: false,
  };
  sample.annotations.push(newAnn);
  el.selectionMenu.classList.add("hidden");
  window.getSelection()?.removeAllRanges();
  saveState();
  selectAnnotation(newAnn.id);
});

el.selLink.addEventListener("click", () => {
  if (!pendingSelection) return;
  pendingLinkStart = { ...pendingSelection };
  el.linkStartPreview.textContent = `"${pendingLinkStart.exact}"`;
  el.linkBanner.classList.remove("hidden");
  el.selectionMenu.classList.add("hidden");
  window.getSelection()?.removeAllRanges();
});

el.btnCancelLink.addEventListener("click", () => {
  pendingLinkStart = null;
  el.linkBanner.classList.add("hidden");
});

el.drawerHandle.addEventListener("click", () => {
  el.inspector.classList.toggle("mobile-open");
});

el.btnOpenReview.addEventListener("click", () => {
  const sample = getCurrentSample();
  const starred = sample.annotations.filter((a) => a.starred);
  el.modalTitle.textContent = `☆ 本篇一分钟回顾清单 (${starred.length})`;
  el.modalBody.innerHTML = starred.length
    ? starred
        .map(
          (a) => `
      <div class="review-card" data-review-ann="${a.id}" data-review-pid="${a.pid}">
        <div class="review-card-top">
          <span>${escapeHtml(a.exact)}</span>
          <span style="font-size:11.5px;color:var(--ink-muted);">${a.pid}</span>
        </div>
        <div class="review-card-sub">${escapeHtml(a.shortGloss || a.note || "")}</div>
      </div>`
        )
        .join("")
    : `<p class="empty-desc">尚未收藏条目。点击任意注释右上角的 ☆ 即可加入本篇一分钟回顾清单。</p>`;
  el.legendPopover.classList.add("hidden");
  el.modalBackdrop.classList.remove("hidden");
});

el.btnOpenXray.addEventListener("click", () => {
  const sample = getCurrentSample();
  el.modalTitle.textContent = `✦ 实体 / 人物速查卡 (${sample.entities.length})`;
  el.modalBody.innerHTML = sample.entities
    .map(
      (ent) => `
    <div class="review-card" data-review-pid="${ent.firstPid}">
      <div class="review-card-top">
        <span>${escapeHtml(ent.name)}</span>
        <span style="font-size:11.5px;color:var(--ink-muted);">${escapeHtml(ent.type)} · ${ent.firstPid}</span>
      </div>
      <div class="review-card-sub">${escapeHtml(ent.summary)}</div>
    </div>`
    )
    .join("");
  el.legendPopover.classList.add("hidden");
  el.modalBackdrop.classList.remove("hidden");
});

el.modalBody.addEventListener("click", (e) => {
  const card = e.target.closest("[data-review-pid]");
  if (!card) return;
  const pid = card.getAttribute("data-review-pid");
  const annId = card.getAttribute("data-review-ann");
  el.modalBackdrop.classList.add("hidden");
  jumpToParagraph(pid);
  if (annId) selectAnnotation(annId);
});

el.btnCloseModal.addEventListener("click", () => el.modalBackdrop.classList.add("hidden"));
el.modalBackdrop.addEventListener("click", (e) => {
  if (e.target === el.modalBackdrop) el.modalBackdrop.classList.add("hidden");
});

el.btnResetDemo.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  state = {
    theme: "warm-paper",
    mode: "intensive",
    linkMode: "always-faint",
    sampleId: "novel",
    wordSpeed: 0.9,
    articleSpeed: 1.0,
    hiddenCategories: [],
    samples: structuredClone(INITIAL_SAMPLES),
  };
  selectedItem = null;
  saveState();
  applyRootAttributes();
  renderEmptyInspector();
  renderDocument();
  el.legendPopover.classList.add("hidden");
});

document.addEventListener("click", (e) => {
  if (!e.target.closest("#legend-popover") && !e.target.closest("#btn-drawer-menu")) {
    el.legendPopover.classList.add("hidden");
    el.btnDrawerMenu.setAttribute("aria-expanded", "false");
  }
  if (!e.target.closest("#speed-popover") && !e.target.closest("#btn-speed")) {
    el.speedPopover.classList.add("hidden");
  }
});

// 向下滚动自动淡隐顶栏，向上滚动恢复
let lastScrollY = window.scrollY;
window.addEventListener(
  "scroll",
  () => {
    const cur = window.scrollY;
    if (cur > 80 && cur > lastScrollY + 8) {
      el.topbar.classList.add("topbar-faded");
    } else if (cur < lastScrollY - 8 || cur <= 40) {
      el.topbar.classList.remove("topbar-faded");
    }
    lastScrollY = cur;
  },
  { passive: true }
);

window.addEventListener("resize", () => requestAnimationFrame(renderSvgLinks));

// 启动渲染
applyRootAttributes();
renderDocument();
