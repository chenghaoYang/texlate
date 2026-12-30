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
import { colorOf, contrast } from "./_color";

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

const ratioOf = (a: string, b: string) => contrast(colorOf(a), colorOf(b));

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
        ratioOf(v["--ink-2"]!, panel),
        `${label} ink-2 on panel`,
    ).toBeGreaterThanOrEqual(4.8);
    expect(
        ratioOf(v["--ink-2"]!, paper),
        `${label} ink-2 on paper`,
    ).toBeGreaterThanOrEqual(4.8);
    expect(
        ratioOf(v["--ink-3"]!, panel),
        `${label} ink-3 on panel`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
        ratioOf(v["--ink-3"]!, paper),
        `${label} ink-3 on paper`,
    ).toBeGreaterThanOrEqual(4.5);
    for (const key of ["--cinnabar", "--cinnabar-deep", "--pine"] as const) {
        expect(
            ratioOf(v[key]!, panel),
            `${label} ${key} on panel`,
        ).toBeGreaterThanOrEqual(4.5);
    }
    expect(
        ratioOf(v["--on-accent"]!, v["--cinnabar"]!),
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
                        ratioOf(vars[key]!, vars["--on-accent"]!),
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
                            ratioOf(vars[key]!, vars[surface]!),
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
describe("界面和阅读纸色相互独立", () => {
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
                        ratioOf(p.style[key], p.style["--page-bg-color"]),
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

    it("论文上的标记、选区和查找结果都取纸面的颜色，不取界面的", () => {
        const usages = read("src/styles/usages.css");
        const panes = read("src/styles/panes.css");
        const inspect = read("src/styles/inspect.css");
        const selsys = read("src/styles/selsys.css");
        const pdfjs = read("src/styles/pdfjs.css");
        const sa = read("src/styles/sentalign.css");

        expect(usages).toMatch(
            /\.usage-card\s*\{[^}]*background:\s*var\(--panel\)/,
        );
        expect(usages).toMatch(
            /\.cite-ref\s*\{[^}]*color:\s*var\(--page-accent\)/,
        );
        expect(panes).toMatch(
            /\.chunk-badge\s*\{[^}]*color:\s*var\(--page-warn\)/,
        );
        expect(panes.match(/\.katex-error\s*\{/g)).toHaveLength(1);
        expect(panes).toContain("var(--page-sel-bg)");
        expect(inspect).not.toContain("var(--cinnabar");
        expect(inspect).toContain("var(--page-accent)");
        expect(selsys).toMatch(/\.sb\.cur\s*\{[^}]*var\(--page-accent\)/);
        expect(selsys).toMatch(/\.sb\.sel\s*\{[^}]*var\(--page-warn\)/);
        expect(pdfjs).toContain("var(--page-sel-bg)");
        expect(pdfjs).toContain("--highlight-bg-color:");
        expect(pdfjs).toContain("--highlight-selected-bg-color:");
        expect(sa).toContain("--sa-accent: var(--page-accent);");
        expect(sa).toContain("--sa-peer: var(--page-warn);");
    });
});
