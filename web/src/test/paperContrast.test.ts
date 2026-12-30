// @vitest-environment jsdom
// 精读页、原文旁边的精读栏和工具栏都印在纸上：不论界面是哪套配色、哪种深浅，配哪一种纸，
// 上面的字和图都看得清。颜色照样式表里写的算，字至少 4.5:1，图形至少 3:1。

import { describe, expect, it } from "vitest";
import { HUES } from "../blocks/Lines";
import { PALETTE_IDS, PAPER_THEME_IDS, PAPER_THEMES } from "../theme/catalog";
import { readerPalette } from "../theme/palette";
import { apart, colorOf, contrast, over } from "./_color";
import { fill, inherit, sheet, type Declared } from "./_sheet";

const base = sheet("styles/base.css");
const collections = sheet("styles/collections.css");
const tokens = sheet("styles/tokens.css");
const reader = sheet("styles/reader.css");
const sentences = sheet("styles/sentalign.css");
const toolbar = sheet("reader/chrome/toolbar.css");
const ui = sheet("styles/ui.css");
const blocks = sheet("blocks/blocks.css");
const charts = sheet("blocks/charts.css");
const insight = sheet("insight/insight.css");

const SCHEMES = ["light", "dark"] as const;
type Scheme = (typeof SCHEMES)[number];
type Palette = (typeof PALETTE_IDS)[number];

/** 自带深浅的一块换上哪一组颜色 */
const shades = (scheme: Scheme): Declared => {
    const selector = `[data-theme="${scheme}"]`;
    return { ...tokens(selector), ...charts(selector) };
};

/** 界面这套配色下的全部变量 */
function interfaceOf(palette: Palette, scheme: Scheme): Declared {
    const own =
        palette === "classic"
            ? scheme === "dark"
                ? base('html[data-theme="dark"]')
                : {}
            : collections(
                  `[data-palette="${palette}"][data-theme="${scheme}"]`,
              );
    return inherit({
        ...base(":root"),
        ...tokens(":root"),
        ...shades(scheme),
        ...own,
        ...(palette === "studio"
            ? {}
            : tokens(':root:not([data-palette="studio"])')),
    });
}

/** 选了这种纸时用的颜色 */
const paperOf = (root: Declared, choice: (typeof PAPER_THEME_IDS)[number]) =>
    readerPalette(
        choice === "none"
            ? null
            : choice === "auto"
              ? { background: root["--paper"], foreground: root["--ink"] }
              : PAPER_THEMES[choice],
    );

/** 纸上的内容块能取到的变量，`root` 是界面的 */
function onPaper(
    palette: Palette,
    root: Declared,
    scheme: Scheme,
    paper: ReturnType<typeof paperOf>,
): Declared {
    const page = inherit(
        {
            ...tokens(".on-paper"),
            ...(paper.scheme === scheme ? {} : shades(paper.scheme)),
            ...reader(".on-paper"),
        },
        inherit(paper.style, root),
    );
    return inherit(
        {
            ...blocks(".block"),
            ...charts(".bk-heatmap"),
            ...(palette === "studio"
                ? {}
                : charts(':root:not([data-palette="studio"]) .bk-heatmap')),
        },
        page,
    );
}

const EVERY = PALETTE_IDS.flatMap((palette) =>
    SCHEMES.flatMap((scheme) => {
        const root = interfaceOf(palette, scheme);
        return PAPER_THEME_IDS.map((choice) => {
            const paper = paperOf(root, choice);
            return {
                name: `${palette} ${scheme} 配 ${choice}`,
                root,
                /** 纸是深是浅，与界面不一定相同 */
                paper: paper.scheme,
                scope: onPaper(palette, root, scheme, paper),
            };
        });
    }),
);

/** 照一条规则写的字色和底色看，底色是透明的就叠在纸上 */
function seen(rule: Declared, scope: Declared): number {
    const own = inherit(rule, scope);
    const paint = (value: string) => colorOf(fill(value, own)!);
    const paper = paint("var(--ground)");
    const under = rule.background ? over(paint(rule.background), paper) : paper;
    return contrast(over(paint(rule.color), under), under);
}

/** 每一种组合里最看不清的几处；都看得清就是空的 */
function faint(
    rules: Record<string, Declared>,
    least: number,
    papers = EVERY,
): string[] {
    return papers.flatMap(({ name, scope }) =>
        Object.entries(rules).flatMap(([what, rule]) => {
            const ratio = seen(rule, scope);
            return ratio < least
                ? [`${name}：${what} ${ratio.toFixed(2)}`]
                : [];
        }),
    );
}

const color = (value: string): Declared => ({ color: value });
/** 折线图里几条线各用一种色相 */
const hued = (value: string) =>
    Object.fromEntries(
        HUES.map((hue) => [
            `色相 ${hue} 的线`,
            { ...tokens(".hued"), "--hue": `${hue}`, color: value },
        ]),
    );

describe("印在纸上的精读", () => {
    it("字在每种纸上都读得清，写在标签、按钮和表格的底色上也一样", () => {
        const cell = charts(".bk-cell");
        const minus = charts(".bk-cell.minus");
        expect(
            faint(
                {
                    正文: color("var(--ink)"),
                    次要的字: color("var(--ink-2)"),
                    注解: color("var(--ink-3)"),
                    链接: color("var(--accent-text)"),
                    段落旁的提醒: color("var(--page-warn)"),
                    警示: color("var(--danger)"),
                    出处标签: blocks(".bk-cite"),
                    正在看的出处: blocks(
                        ".bk-cite:is([aria-current], [data-lit])",
                    ),
                    小按钮: ui(".ui-pill"),
                    突出的一行: blocks(".bk-table tr.lead > *"),
                    流程图里的一步: charts(".bk-node"),
                    流程图里的模型: charts(
                        ':is(.bk-node, .bk-legend i)[data-kind="model"]',
                    ),
                    热图最浅的一格: { ...cell, "--depth": "0" },
                    热图最深的一格: { ...cell, "--depth": "1" },
                    热图里最负的一格: { ...cell, ...minus, "--depth": "1" },
                    指着的一项: insight(".insight-about button"),
                    提问框里的提示: insight(
                        ".insight-ask textarea::placeholder",
                    ),
                    工具栏里的字: {
                        ...toolbar(".rd-bar.on-paper"),
                        color: "var(--ink-2)",
                        background: "var(--glass)",
                    },
                    ...hued("var(--theme-ink)"),
                },
                4.5,
            ),
        ).toEqual([]);
    });

    it("选中的字和亮起来的句子加了底色，字还读得清", () => {
        const page = { color: "var(--ink)" };
        const selected = { ...page, background: "var(--page-sel-bg)" };
        expect(faint({ 选中的字: selected }, 4.5)).toEqual([]);
        for (const scheme of SCHEMES) {
            const own = {
                ...sentences(":root"),
                ...sentences(`[data-page-theme="${scheme}"]`),
            };
            const lit = (color: string, amount: string): Declared => ({
                ...page,
                background: `color-mix(in srgb, ${own[color]} ${own[amount]}, transparent)`,
            });
            expect(
                faint(
                    {
                        指着的一句: lit("--sa-accent", "--sa-hot-a"),
                        另一侧对应的: lit("--sa-peer", "--sa-peer-a"),
                        跳到的一句: lit("--sa-accent", "--sa-active-a"),
                        刚跳到时: lit("--sa-accent", "--sa-flash-a"),
                    },
                    4.5,
                    EVERY.filter(({ paper }) => paper === scheme),
                ),
            ).toEqual([]);
        }
    });

    it("另一侧对应的句子换一种颜色，不与强调色或正文混成一种", () => {
        const alike = EVERY.flatMap(({ name, scope }) => {
            const [peer, accent, ink] = ["warn", "accent", "fg"].map((key) =>
                colorOf(fill(`var(--page-${key})`, scope)!),
            );
            const near = [accent, ink].map((one) => apart(peer, one).normal);
            return Math.min(...near) < 4.5 ? [name] : [];
        });
        expect(alike).toEqual([]);
    });

    it("安静的条、线和浅底不求醒目，可也不会和纸混在一起", () => {
        expect(faint({ 不突出的一项: color("var(--mark)") }, 1.5)).toEqual([]);
        expect(faint({ 图里的浅底: color("var(--wash)") }, 1.1)).toEqual([]);
    });

    it("强调色还是界面的那一种颜色，只随纸变亮变深", () => {
        const hue = (scope: Declared) =>
            colorOf(fill("oklch(from var(--accent) 0.6 0.1 h)", scope)!);
        const strayed = EVERY.filter(({ root, scope }) => {
            const [own, paper] = [hue(root), hue(scope)];
            return own.some((v, i) => Math.abs(v - paper[i]) > 0.06);
        });
        expect(strayed.map(({ name }) => name)).toEqual([]);
    });

    it("折线的颜色两两分得开，红绿色弱的人看也分得开", () => {
        const close = EVERY.flatMap(({ name, scope }) => {
            const lines = HUES.map((hue) =>
                colorOf(
                    fill(
                        "var(--theme)",
                        inherit(
                            { ...tokens(".hued"), "--hue": `${hue}` },
                            scope,
                        ),
                    )!,
                ),
            );
            return lines.flatMap((a, i) =>
                lines.slice(i + 1).flatMap((b, j) => {
                    const { normal, weak } = apart(a, b);
                    return normal < 15 || weak < 8
                        ? [
                              `${name}：${HUES[i]} 与 ${HUES[i + 1 + j]} ${normal.toFixed(1)} / ${weak.toFixed(1)}`,
                          ]
                        : [];
                }),
            );
        });
        expect(close).toEqual([]);
    });

    it("图形在每种纸上都看得清", () => {
        expect(
            faint(
                {
                    突出的一项: color("var(--accent)"),
                    坐标轴与虚线: color("var(--mark-strong)"),
                    送出键: insight(".insight-send"),
                    还不能送出: insight(".insight-send:disabled"),
                    ...hued("var(--theme)"),
                },
                3,
            ),
        ).toEqual([]);
    });
});
