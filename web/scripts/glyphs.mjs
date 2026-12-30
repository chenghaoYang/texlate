// 由 Phosphor Icons 生成 src/components/glyphs.ts。换图标或加图标时改 NAMES 后重跑：
//   npm pack @phosphor-icons/core && tar xzf phosphor-icons-core-*.tgz
//   node scripts/glyphs.mjs <解压出的 package 目录>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 本站图标名 → Phosphor 图标名 */
const NAMES = {
    // 导航
    today: "newspaper",
    atlas: "graph",
    ask: "chat-circle-text",
    charts: "ranking",
    library: "books",
    translate: "translate",
    settings: "gear-six",
    person: "user-circle",
    sidebar: "sidebar-simple",
    // 方向
    arrowUp: "arrow-up",
    arrowDown: "arrow-down",
    arrowLeft: "arrow-left",
    arrowRight: "arrow-right",
    chevronUp: "caret-up",
    chevronDown: "caret-down",
    chevronLeft: "caret-left",
    chevronRight: "caret-right",
    expand: "arrows-out-simple",
    shrink: "arrows-in-simple",
    external: "arrow-square-out",
    swap: "arrows-left-right",
    sync: "arrows-down-up",
    undo: "arrow-u-up-left",
    retry: "arrow-clockwise",
    history: "clock-counter-clockwise",
    // 动作
    search: "magnifying-glass",
    zoomIn: "magnifying-glass-plus",
    zoomOut: "magnifying-glass-minus",
    plus: "plus",
    minus: "minus",
    close: "x",
    check: "check",
    cancel: "stop-circle",
    power: "power",
    play: "play",
    pause: "pause",
    stop: "stop",
    edit: "pencil-simple",
    highlight: "highlighter",
    copy: "copy",
    link: "link",
    share: "export",
    download: "download-simple",
    upload: "upload-simple",
    trash: "trash",
    archive: "archive",
    pin: "push-pin",
    lasso: "lasso",
    drag: "dots-six-vertical",
    moreHorizontal: "dots-three",
    tune: "sliders-horizontal",
    filter: "funnel-simple",
    sort: "sort-ascending",
    grid: "squares-four",
    list: "list-bullets",
    rows: "rows",
    columns: "columns",
    layout: "layout",
    focus: "crosshair-simple",
    frame: "frame-corners",
    // 反馈
    bookmark: "bookmark-simple",
    bookmarks: "bookmarks",
    star: "star",
    heart: "heart",
    thumbUp: "thumbs-up",
    thumbDown: "thumbs-down",
    eye: "eye",
    eyeOff: "eye-slash",
    bell: "bell",
    info: "info",
    help: "question",
    warning: "warning",
    done: "check-circle",
    verified: "seal-check",
    circle: "circle",
    lock: "lock-simple",
    // 内容
    folder: "folder",
    folderOpen: "folder-open",
    folderPlus: "folder-plus",
    tag: "tag",
    file: "file-text",
    pdf: "file-pdf",
    paperclip: "paperclip",
    book: "book",
    bookOpen: "book-open",
    bookRefs: "book-open-text",
    note: "note",
    quote: "quotes",
    image: "image",
    table: "table",
    formula: "function",
    code: "code",
    calendar: "calendar-blank",
    clock: "clock",
    // 图表与结构
    chartLine: "chart-line",
    chartBar: "chart-bar",
    scatter: "chart-scatter",
    trend: "trend-up",
    gauge: "gauge",
    path: "path",
    tree: "tree-structure",
    stack: "stack",
    map: "map-trifold",
    compass: "compass",
    versus: "scales",
    cube: "cube",
    // 主题
    sparkle: "sparkle",
    slim: "star-four",
    idea: "lightbulb",
    fire: "fire",
    lightning: "lightning",
    flask: "flask",
    brain: "brain",
    chip: "cpu",
    agent: "robot",
    terminal: "terminal-window",
    package: "package",
    // 阅读与外观
    textSize: "text-aa",
    justify: "text-align-justify",
    glasses: "eyeglasses",
    language: "translate",
    palette: "palette",
    sun: "sun",
    moon: "moon",
    contrast: "circle-half",
    // 外部
    github: "github-logo",
    globe: "globe",
    command: "command",
    keyboard: "keyboard",
};

const root = process.argv[2];
if (!root)
    throw new Error(
        "用法: node scripts/glyphs.mjs <@phosphor-icons/core 目录>",
    );

const read = (weight, file) => {
    const suffix = weight === "regular" ? "" : `-${weight}`;
    const svg = readFileSync(
        join(root, "assets", weight, `${file}${suffix}.svg`),
        "utf8",
    );
    const paths = [...svg.matchAll(/<path d="([^"]+)"\/>/g)].map((m) => m[1]);
    const shapes = svg.match(/<(?!svg|\/svg|path)/g);
    if (!paths.length || shapes)
        throw new Error(`${file} (${weight}) 含非 path 图形`);
    return paths.join("");
};

const version = JSON.parse(
    readFileSync(join(root, "package.json"), "utf8"),
).version;
const lines = Object.entries(NAMES).map(([name, file]) => {
    const glyph = ["regular", "bold", "fill"].map((w) =>
        JSON.stringify(read(w, file)),
    );
    return `    ${name}: [\n${glyph.map((d) => `        ${d},\n`).join("")}    ],`;
});
writeFileSync(
    new URL("../src/components/glyphs.ts", import.meta.url),
    `// 由 scripts/glyphs.mjs 生成，勿手改。图形来自 Phosphor Icons ${version}（MIT，
// Copyright (c) 2023 Phosphor Icons），256 单位画布，依次为常规、粗线与实心三种字重。

export const GLYPHS = {
${lines.join("\n")}
} satisfies Record<string, readonly [string, string, string]>;
`,
);
console.log(`${lines.length} 个图标`);
