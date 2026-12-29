// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { PAPER_THEMES, PALETTE_IDS, PAPER_THEME_IDS } from "../theme/catalog";
import { readerPalette, currentPdfTheme } from "../theme/palette";
import {
    applyInterfaceTheme,
    interfaceScheme,
    watchAppearance,
    uiPalette,
    uiTheme,
    paperTheme,
} from "../theme/preferences";
import { TYPE_KEY } from "../typography/settings";

beforeAll(() => {
    const style = document.createElement("style");
    style.textContent = ["base", "collections"]
        .map((name) =>
            readFileSync(
                resolve(process.cwd(), `src/styles/${name}.css`),
                "utf8",
            ),
        )
        .join("\n");
    document.head.append(style);
    return () => style.remove();
});

function parseHex(hex: string): [number, number, number] {
    const raw = hex.trim().replace(/^#/, "");
    const full =
        raw.length === 3
            ? raw[0]! + raw[0]! + raw[1]! + raw[1]! + raw[2]! + raw[2]!
            : raw;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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

type Triple = [number, number, number];
const times = (rows: Triple[], [a, b, c]: Triple) =>
    rows.map(([x, y, z]) => x * a + y * b + z * c) as Triple;

/** 照 `oklch(from 强调色 max(l, 0.7) min(c, 0.16) h)` 这种写法算出实际的颜色 */
function relativeColor(formula: string, accent: string): string {
    const linear = parseHex(accent).map((v) =>
        v / 255 <= 0.04045
            ? v / 255 / 12.92
            : ((v / 255 + 0.055) / 1.055) ** 2.4,
    ) as Triple;
    const cones = times(
        [
            [0.4122214708, 0.5363325363, 0.0514459929],
            [0.2119034982, 0.6806995451, 0.1073969566],
            [0.0883024619, 0.2817188376, 0.6299787005],
        ],
        linear,
    ).map(Math.cbrt) as Triple;
    const [l, a, b] = times(
        [
            [0.2104542553, 0.793617785, -0.0040720468],
            [1.9779984951, -2.428592205, 0.4505937099],
            [0.0259040371, 0.7827717662, -0.808675766],
        ],
        cones,
    );
    const limit = (channel: string, value: number) => {
        const [, bound, by] =
            formula.match(`(min|max)\\(${channel}, ([\\d.]+)\\)`) ?? [];
        if (!bound) return value;
        return Math[bound as "min" | "max"](value, Number(by));
    };
    const chroma = Math.hypot(a, b);
    const scaled = chroma && limit("c", chroma) / chroma;
    const back = times(
        [
            [1, 0.3963377774, 0.2158037573],
            [1, -0.1055613458, -0.0638541728],
            [1, -0.0894841775, -1.291485548],
        ],
        [limit("l", l), a * scaled, b * scaled],
    ).map((v) => v ** 3) as Triple;
    const rgb = times(
        [
            [4.0767416621, -3.3077115913, 0.2309699292],
            [-1.2684380046, 2.6097574011, -0.3413193965],
            [-0.0041960863, -0.7034186147, 1.707614701],
        ],
        back,
    );
    const hex = rgb.map((v) => {
        const kept = Math.min(Math.max(v, 0), 1);
        const s =
            kept <= 0.0031308
                ? kept * 12.92
                : 1.055 * kept ** (1 / 2.4) - 0.055;
        return Math.round(s * 255)
            .toString(16)
            .padStart(2, "0");
    });
    return `#${hex.join("")}`;
}

function parseCssVars(block: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
        out[m[1]!] = m[2]!.trim();
    }
    return out;
}

function readBaseCssTokens() {
    const css = readFileSync(
        resolve(process.cwd(), "src/styles/base.css"),
        "utf8",
    );
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const darkBlock =
        css.match(/html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/)?.[1] ?? "";
    const light = parseCssVars(rootBlock);
    const dark = { ...light, ...parseCssVars(darkBlock) };
    return { light, dark };
}

function expectWcagAA(label: string, v: Record<string, string>) {
    const panel = v["--panel"]!;
    const paper = v["--paper"]!;
    expect(
        contrastRatio(v["--ink-2"]!, panel),
        `${label} ink-2 on panel`,
    ).toBeGreaterThanOrEqual(4.8);
    expect(
        contrastRatio(v["--ink-2"]!, paper),
        `${label} ink-2 on paper`,
    ).toBeGreaterThanOrEqual(4.8);
    expect(
        contrastRatio(v["--ink-3"]!, panel),
        `${label} ink-3 on panel`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
        contrastRatio(v["--ink-3"]!, paper),
        `${label} ink-3 on paper`,
    ).toBeGreaterThanOrEqual(4.5);
    for (const key of ["--cinnabar", "--cinnabar-deep", "--pine"] as const) {
        expect(
            contrastRatio(v[key]!, panel),
            `${label} ${key} on panel`,
        ).toBeGreaterThanOrEqual(4.5);
    }
    expect(
        contrastRatio(v["--on-accent"]!, v["--cinnabar"]!),
        `${label} on-accent on cinnabar`,
    ).toBeGreaterThanOrEqual(4.5);
}

afterEach(() => {
    paperTheme.set("auto");
    uiTheme.set("auto");
    uiPalette.set("classic");
    localStorage.clear();
    document.documentElement.removeAttribute("style");
    delete document.documentElement.dataset.palette;
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.pageTheme;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe("成套界面配色", () => {
    const css = readFileSync(
        resolve(process.cwd(), "src/styles/collections.css"),
        "utf8",
    );
    for (const id of PALETTE_IDS) {
        if (id === "classic") continue;
        for (const scheme of ["light", "dark"] as const) {
            it(`${id} ${scheme} 正文、状态、按钮和预览均有明确颜色`, () => {
                const selector = `[data-palette="${id}"][data-theme="${scheme}"]`;
                const source = css.split(selector)[1]?.split("}")[0] ?? "";
                const vars = parseCssVars(source);
                expectWcagAA(id, vars);
                for (const key of [
                    "--cinnabar",
                    "--cinnabar-deep",
                    "--danger",
                ]) {
                    expect(
                        contrastRatio(vars[key]!, vars["--on-accent"]!),
                    ).toBeGreaterThanOrEqual(4.5);
                }
                for (const key of [
                    "--ink",
                    "--danger",
                    "--ochre-deep",
                    "--pine",
                ]) {
                    for (const surface of ["--paper", "--panel"]) {
                        expect(
                            contrastRatio(vars[key]!, vars[surface]!),
                        ).toBeGreaterThanOrEqual(4.5);
                    }
                }
                uiPalette.set(id);
                uiTheme.set(scheme);
                paperTheme.set("sepia");
                applyInterfaceTheme(document.documentElement);
                expect(document.documentElement.dataset.palette).toBe(id);
                expect(currentPdfTheme()).toBe(PAPER_THEMES.sepia);
                paperTheme.set("auto");
                expect(currentPdfTheme()).toEqual({
                    background: vars["--paper"],
                    foreground: vars["--ink"],
                });
            });
        }
    }
});
/** 每种界面配色的强调色：素白写在 tokens.css，其余用色板自己的交互色 */
function accents(): string[] {
    const sheet = (name: string) =>
        readFileSync(resolve(process.cwd(), `src/styles/${name}.css`), "utf8");
    const own = [
        ...sheet("tokens").matchAll(/--accent-text: (#[0-9a-f]+);/g),
        ...(sheet("base") + sheet("collections")).matchAll(
            /--cinnabar: (#[0-9a-f]+);/g,
        ),
    ];
    return own.map((match) => match[1]!);
}

describe("界面和阅读纸色相互独立", () => {
    it("不论界面是哪种配色和深浅，链接在每种纸上都看得清", () => {
        expect(accents().length).toBeGreaterThanOrEqual(PALETTE_IDS.length * 2);
        expect(relativeColor("oklch(from x l c h)", "#0067d9")).toBe("#0067d9");
        for (const [id, paper] of Object.entries(PAPER_THEMES)) {
            const { style } = readerPalette(paper);
            for (const accent of accents())
                expect(
                    contrastRatio(
                        relativeColor(style["--page-accent"], accent),
                        paper.background,
                    ),
                    `${id} 上的 ${accent}`,
                ).toBeGreaterThanOrEqual(4.5);
        }
    });
    it("固定界面保持基准对比度", () => {
        const { light, dark } = readBaseCssTokens();
        expectWcagAA("light", light);
        expectWcagAA("dark", dark);
    });
    for (const scheme of ["light", "dark"] as const) {
        it(`${scheme} 界面切换所有纸色不影响根节点或原生控件`, () => {
            uiTheme.set(scheme);
            const root = document.documentElement;
            applyInterfaceTheme(root);
            const css = root.style.cssText;
            for (const choice of PAPER_THEME_IDS) {
                paperTheme.set(choice);
                const p = readerPalette(currentPdfTheme());
                expect(root.dataset.theme).toBe(scheme);
                expect(root.style.colorScheme).toBe(scheme);
                expect(root.style.cssText).toBe(css);
                expect(root.dataset.pageTheme).toBeUndefined();
                expect(
                    Object.keys(p.style).every(
                        (k) => k.startsWith("--page-") || k === "--gutter",
                    ),
                ).toBe(true);
                for (const key of [
                    "--page-fg",
                    "--page-fg-2",
                    "--page-fg-3",
                    "--page-danger",
                ] as const)
                    expect(
                        contrastRatio(p.style[key], p.style["--page-bg-color"]),
                        choice + key,
                    ).toBeGreaterThanOrEqual(4.5);
                if (choice === "auto") expect(p.scheme).toBe(scheme);
                if (choice === "none") expect(currentPdfTheme()).toBeNull();
            }
        });
    }
    it("跨标签同步纸色，浅色与深色外观各记一种", () => {
        const dispose = watchAppearance();
        const elsewhere = (key: string, value: string) => {
            localStorage.setItem(key, value);
            window.dispatchEvent(new StorageEvent("storage", { key }));
        };
        try {
            uiTheme.set("light");
            elsewhere(
                TYPE_KEY,
                JSON.stringify({
                    preset: "paper",
                    changes: { paper: { light: "onedark", dark: "mocha" } },
                }),
            );
            expect(currentPdfTheme()).toBe(PAPER_THEMES.onedark);
            expect(interfaceScheme()).toBe("light");
            elsewhere("texlate-ui-theme", "dark");
            expect(interfaceScheme()).toBe("dark");
            expect(currentPdfTheme()).toBe(PAPER_THEMES.mocha);
        } finally {
            dispose();
        }
    });
    it("只在跟随系统时响应系统变化，固定纸色独立保留", async () => {
        vi.resetModules();
        const media = Object.assign(new EventTarget(), { matches: true });
        vi.stubGlobal("matchMedia", () => media);
        const pref = await import("../theme/preferences");
        const palette = await import("../theme/palette");
        const catalog = await import("../theme/catalog");
        const dispose = pref.watchAppearance();
        try {
            expect(pref.interfaceScheme()).toBe("dark");
            pref.applyInterfaceTheme(document.documentElement);
            expect(palette.currentPdfTheme()).toMatchObject({
                background: "#1c1c1e",
            });
            media.matches = false;
            media.dispatchEvent(new Event("change"));
            expect(pref.interfaceScheme()).toBe("light");
            pref.applyInterfaceTheme(document.documentElement);
            expect(palette.currentPdfTheme()).toBe(catalog.PAPER_THEMES.ivory);
            pref.uiTheme.set("light");
            pref.paperTheme.set("sepia");
            media.matches = true;
            media.dispatchEvent(new Event("change"));
            expect(pref.interfaceScheme()).toBe("light");
            expect(palette.currentPdfTheme()).toBe(catalog.PAPER_THEMES.sepia);
        } finally {
            dispose();
        }
    });
});

describe("Wave 3A: CSS 与静态资源卫生契约", () => {
    const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

    it("sentalign.css 与 inspect.css 暗底覆写切到 data-page-theme", () => {
        const sa = read("src/styles/sentalign.css");
        const insp = read("src/styles/inspect.css");
        expect(sa).toContain('[data-page-theme="dark"]');
        expect(sa).not.toContain('[data-theme="dark"]');
        expect(insp).toContain('[data-page-theme="dark"]');
        expect(insp).not.toContain('[data-theme="dark"]');
    });

    it("网页版论文与 alphaXiv 导读共用一套零权重的正文排版，颜色都取纸面的", () => {
        const panes = read("src/styles/panes.css");
        expect(panes).toContain(":where(.pane-html-body, .rd-overview-body)");
        expect(panes).toContain("var(--page-line)");
        expect(panes).toContain("var(--page-chip)");
        expect(panes).toContain("var(--page-danger)");
    });

    it("index.html favicon 配色同步为 #b23a1f", () => {
        const html = read("index.html");
        expect(html).toContain("%23b23a1f");
        expect(html).not.toContain("%23a63d2f");
    });
});
