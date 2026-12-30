import { interfacePaper, paperTheme } from "./preferences";
import {
    PAPER_THEMES,
    type PaperThemeChoice,
    type PaperSlot,
    type PdfPageTheme,
} from "./catalog";

const ORIGINAL: PdfPageTheme = { background: "#ffffff", foreground: "#1a1a1a" };

function parseHex(hex: string): [number, number, number] {
    const raw = hex.trim().replace(/^#/, "");
    const full =
        raw.length === 3
            ? raw[0]! + raw[0]! + raw[1]! + raw[1]! + raw[2]! + raw[2]!
            : raw;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: [number, number, number]): string {
    return (
        "#" +
        rgb
            .map((v) =>
                Math.round(Math.max(0, Math.min(255, v)))
                    .toString(16)
                    .padStart(2, "0"),
            )
            .join("")
    );
}

function mixHex(a: string, b: string, pct: number): string {
    const ra = parseHex(a);
    const rb = parseHex(b);
    const t = pct / 100;
    return toHex([
        ra[0] * t + rb[0] * (1 - t),
        ra[1] * t + rb[1] * (1 - t),
        ra[2] * t + rb[2] * (1 - t),
    ]);
}

function relLum(hex: string): number {
    const [r, g, b] = parseHex(hex);
    const lin = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: string, b: string): number {
    const l1 = relLum(a);
    const l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** 混色后若在纸面上低于 `ratio`，逐步向 fg 拉近直至达标 */
function mixForContrast(
    fg: string,
    bg: string,
    startPct: number,
    ratio: number,
) {
    for (let pct = startPct; pct < 100; pct++) {
        const c = mixHex(fg, bg, pct);
        if (contrastRatio(c, bg) >= ratio) return c;
    }
    return fg;
}

export function currentPdfTheme(): PaperSlot | null {
    return resolvePaper(paperTheme.get());
}

/** 预览与 PDF 渲染共用同一个解析规则，原色不启用图元改色。 */
export function resolvePaper(choice: PaperThemeChoice): PaperSlot | null {
    if (choice === "none") return null;
    if (choice === "auto") return interfacePaper();
    return PAPER_THEMES[choice];
}

/**
 * 直接写在纸上时至少要有的对比度。次要的字和链接也会写在标签、按钮的灰底上，灰底压低对比，
 * 在那里仍要有 4.5:1，这里就得多留一些；深纸上的灰底更亮，链接留得更多。
 * `fill` 是图形和色块，3:1 就看得清。
 */
const LEAST = {
    light: { second: 5.8, third: 4.5, link: 5.8, fill: 3.8 },
    dark: { second: 5.8, third: 4.5, link: 7, fill: 3.4 },
};

/**
 * 界面的强调色搬到纸上：色相不变，亮度按纸来定，深纸上够亮，浅纸上够深。界面外观与纸的深浅
 * 可以不一样，不能照搬。`ratio` 倍对比的那种灰有多亮，彩色也就至少要那么亮或那么深。
 */
function accentOn(bg: string, dark: boolean) {
    const paper = relLum(bg) + 0.05;
    const light = (ratio: number) => {
        const gray = Math.cbrt((dark ? paper * ratio : paper / ratio) - 0.05);
        return `${dark ? "max" : "min"}(l, ${gray.toFixed(3)})`;
    };
    return (name: string, ratio: number, chroma = "c") =>
        `oklch(from var(${name}) ${light(ratio)} ${chroma} h)`;
}

export function readerPalette(theme: PaperSlot | null) {
    const { background: bg, foreground: fg } = theme ?? ORIGINAL;
    const dark = relLum(bg) < 0.5;
    const scheme: keyof typeof LEAST = dark ? "dark" : "light";
    const least = LEAST[scheme];
    const accent = accentOn(bg, dark);
    // 亮而艳的字显示不出来，会偏色，深纸上收一点彩度
    const chroma = dark ? "min(c, 0.16)" : "c";
    return {
        scheme,
        style: {
            "--page-bg-color": bg,
            "--page-fg": fg,
            "--page-fg-2": mixForContrast(fg, bg, dark ? 70 : 66, least.second),
            "--page-fg-3": mixForContrast(fg, bg, dark ? 57 : 56, least.third),
            "--page-line": mixHex(bg, fg, dark ? 82 : 88),
            "--page-chip": mixHex(bg, fg, dark ? 90 : 94),
            "--page-accent": accent("--accent-text", least.link, chroma),
            "--page-accent-fill": accent("--accent", least.fill),
            // 与强调色并排出现的第二种颜色：另一侧对应的句子、需要留意的段落
            "--page-warn": accent("--ochre", least.link, chroma),
            // 再浓一些，墨色偏灰的深纸上，选中的字就不清楚了
            "--page-sel-bg": `color-mix(in srgb, var(--page-accent) ${dark ? 16 : 22}%, transparent)`,
            "--page-danger": dark ? "#f08c73" : "#9e2a16",
            "--gutter": theme
                ? (theme.gutter ?? mixHex(bg, "#000000", 92))
                : "var(--native-gutter)",
        },
    };
}
