// @vitest-environment jsdom
// 真实分量的图上写哪些字、写在哪里：岛名归自己的岛、离点远一点，放大到哪一步都不乱。
// 避让的规则本身见 atlasLabels.test.ts。
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Atlas } from "../api/client";
import { createCamera } from "../explore/atlas/camera";
import { overlaps, type Rect } from "../explore/atlas/cells";
import type { Paper } from "../explore/atlas/chart";
import {
    BEADS,
    createDrafts,
    dotReach,
    wiresOf,
    type NamesView,
} from "../explore/atlas/drafts";
import { plan } from "../explore/atlas/labels";
import { CLOSEST, dotScale } from "../explore/atlas/levels";
import type { Survey } from "../explore/atlas/survey";
import { veil } from "../explore/atlas/veil";
import { createWording } from "../explore/atlas/wording";
import { atlasOf, finish, sketch, surveyOf } from "./_atlas";

// 测试环境没有画布，也解不开样式表里的变量：字宽按字数估，字号照样式表查
const [sheet, tokens] = [
    "src/explore/atlas/atlas.css",
    "src/styles/tokens.css",
].map((path) => readFileSync(path, "utf8"));
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const small = element.localName === "small";
    const look = (small ? element.parentElement! : element).className
        .split(" ")
        .at(-1)!;
    const size = (selector: string) =>
        sheet
            .split(`${selector} {`)[1]
            ?.match(/^[^}]*font: \d+ var\((--text-[\w-]+)\)/)?.[1];
    const token = small
        ? (size(`.${look} small`) ?? size(".atlas-tag small"))
        : size(`.atlas-tag.${look}`);
    const [, font, line] = tokens.match(
        new RegExp(`${token}: ([\\d.]+px)/([\\d.]+px)`),
    )!;
    return { font, lineHeight: line } as CSSStyleDeclaration;
});

/**
 * 窗口高 900，缺省宽 1440，看的是全图；panel 是右侧信息栏占去多宽。shown 是放大到某个比例
 * 时写着的字，像素坐标
 */
function mapOf(
    it: Atlas | Survey,
    over: Partial<NamesView> = {},
    width = 1440,
    panel = 0,
) {
    const survey = "chart" in it ? it : surveyOf(it);
    const { chart, home, coast, bridges } = survey;
    const camera = createCamera();
    const closest = CLOSEST / home.near;
    camera.fit(
        { width, height: 900, inset: [64, 24 + panel, 146, 24] },
        home.box,
        closest,
    );
    const host = document.createElement("div");
    document.body.append(host);
    const view: NamesView = {
        layout: home,
        present: new Set(chart.papers),
        alpha: new Float32Array(chart.papers.length).fill(1),
        named: [],
        framed: false,
        bridges,
        arcs: [],
        ...over,
    };
    const base = camera.base();
    const drafts = createDrafts(survey, createWording(host));
    const list = finish(drafts.list(view, base, camera.frame(), camera.seen()));
    const shrink = dotScale(home.near * base);
    const dots = [
        ...chart.papers.map((paper) => ({
            x: home.x[paper.index],
            y: home.y[paper.index],
            r: dotReach(paper, shrink),
            own: paper.index,
        })),
        ...wiresOf(view, BEADS).map(([x, y]) => ({ x, y, r: 1, soft: true })),
    ];
    const slots = finish(plan(list, dots, base, closest, camera.frame()));
    const veiled = new Set(
        veil(list, slots, dots).flatMap(({ paper, from, to }) =>
            from <= base && to > base ? paper : [],
        ),
    );
    return {
        chart,
        coast,
        list,
        base,
        /** 全图上露着的论文，没有被岛名藏起来 */
        bare: chart.papers.filter(({ index }) => !veiled.has(index)),
        /** 这篇的点离一块字的边有多远，左右与上下，像素；压着时都小于零 */
        apart(
            { index }: Paper,
            { x, y, w, h }: Rect,
            scale: number,
        ): [number, number] {
            const dot = dots[index];
            return [
                Math.abs(dot.x * scale - x - w / 2) - w / 2 - dot.r,
                Math.abs(dot.y * scale - y - h / 2) - h / 2 - dot.r,
            ];
        },
        /** 从全图到最近，隔几档看一次 */
        scales: [0, 0.2, 0.4, 0.6, 0.8, 0.99].map(
            (t) => base * (closest / base) ** t,
        ),
        shown: (scale: number) =>
            list.flatMap(({ id, x, y, forms }, i) => {
                const slot = slots[i].find(
                    ({ from, to }) => scale >= from && scale < to,
                );
                if (!slot) return [];
                const { w, h, spots } = forms[slot.form];
                const [dx, dy] = spots[slot.spot];
                return [{ id, x: x * scale + dx, y: y * scale + dy, w, h }];
            }),
    };
}

/** 同一份样例，岛换个名字 */
function renamed(
    count: number,
    name: (old: string, i: number) => string,
): Atlas {
    const atlas = atlasOf(count);
    return {
        ...atlas,
        clusters: atlas.clusters.map((cluster, i) => ({
            ...cluster,
            name: name(cluster.name, i),
        })),
    };
}

describe.each([5, 18, 57, 80, 300])("%i 篇", (count) => {
    const { chart, coast, base, scales, shown, bare, apart } = mapOf(
        atlasOf(count),
    );

    it("不论放大多少，字与字都不重叠", () => {
        for (const scale of scales) {
            const boxes = shown(scale);
            for (const [i, one] of boxes.entries())
                for (const other of boxes.slice(i + 1))
                    expect(
                        overlaps(one, other),
                        `放大 ${(scale / base).toFixed(1)} 倍时 ${one.id} 与 ${other.id}`,
                    ).toBe(false);
        }
    });

    it("放大时名字只会多不会少", () => {
        let before: string[] = [];
        for (const scale of scales) {
            const now = shown(scale)
                .map(({ id }) => id)
                .filter((id) => id.startsWith("paper:"));
            expect(now).toEqual(expect.arrayContaining(before));
            before = now;
        }
        expect(before).toHaveLength(chart.papers.length);
    });

    it("全图上，岛名四周空出 8 像素，挨着的点不会像是字的一部分", () => {
        for (const { id, ...box } of shown(base)) {
            if (!id.startsWith("isle:")) continue;
            const gaps = bare.map((paper) =>
                Math.max(...apart(paper, box, base)),
            );
            // 算到 7：取整差的那一点不算
            expect(Math.min(...gaps), id).toBeGreaterThanOrEqual(7);
        }
    });

    it("题目离别的点比离自己的点远，一眼看得出是谁的", () => {
        for (const scale of scales)
            for (const { id, ...box } of shown(scale)) {
                const own = chart.papers[Number(id.slice(6))];
                // 小卡片盖住自己的点，不用看远近
                if (!id.startsWith("paper:") || box.h > 60) continue;
                const far = ([across, down]: [number, number]) =>
                    Math.max(across, down);
                const others = chart.papers.filter((paper) => paper !== own);
                expect(
                    Math.min(...others.map((p) => far(apart(p, box, scale)))),
                    own.short,
                ).toBeGreaterThan(far(apart(own, box, scale)) + 1.9);
            }
    });

    it("岛名压着自己的岛或贴着自己的岸，不碰别的岛；放大以后也不离岸", () => {
        /** 这块地方四边各放宽 more 像素，踩到哪几座岛 */
        const under = ({ x, y, w, h }: Rect, more: number, scale: number) => {
            const seen = new Set<number>();
            for (let i = 0; i <= 20; i++)
                for (let j = 0; j <= 10; j++)
                    seen.add(
                        coast.at(
                            (x - more + ((w + more * 2) * i) / 20) / scale,
                            (y - more + ((h + more * 2) * j) / 10) / scale,
                        ),
                    );
            seen.delete(-1);
            return [...seen];
        };
        for (const scale of scales)
            for (const { id, ...box } of shown(scale)) {
                if (!id.startsWith("isle:")) continue;
                const own = Number(id.slice(5));
                expect(under(box, 10, scale), id).toContain(own);
                // 行高比字高，四边各有两像素是空的
                expect([[], [own]], id).toContainEqual(under(box, -2, scale));
            }
    });
});

it.each([5, 18, 57, 80])(
    "%i 篇时，全图上写着每座岛的名字，每座岛都有叫得出名字的论文，一个点也不藏",
    (count) => {
        const { chart, base, shown, bare } = mapOf(atlasOf(count));
        const named = new Set(shown(base).map(({ id }) => id));
        for (const { index, name, papers } of chart.isles) {
            expect(named, name).toContain(`isle:${index}`);
            expect(
                papers.some((paper) => named.has(`paper:${paper.index}`)),
                name,
            ).toBe(true);
        }
        expect(bare).toHaveLength(chart.papers.length);
    },
);

it("信息栏打开后全图缩小，岛名也不互相压着；摆得下的留在原处，关上以后全部回到原来的位置", () => {
    const survey = surveyOf(
        renamed(1500, (_, i) => `后训练、蒸馏与强化学习之${i} · 机器学习工程`),
    );
    const opened = (panel: number) => {
        const { list, base, shown } = mapOf(survey, {}, 1440, panel);
        const names = list.filter(({ id }) => id.startsWith("isle:"));
        return {
            places: names.map(
                ({ x, y, forms }) => `${x} ${y} ${forms[0].spots}`,
            ),
            boxes: shown(base).filter(({ id }) => id.startsWith("isle:")),
        };
    };
    const { places } = opened(0);
    const beside = opened(340);
    for (const [i, one] of beside.boxes.entries())
        for (const other of beside.boxes.slice(i + 1))
            expect(overlaps(one, other), `${one.id} 与 ${other.id}`).toBe(
                false,
            );
    const kept = beside.places.filter((place) => places.includes(place));
    expect(kept.length).toBeGreaterThan(places.length / 3);
    expect(opened(0).places).toEqual(places);
});

it("打开时选中着论文、没有画航线，岛名也给它们留出地方，取消选中以后不用挪", () => {
    const places = (over: Partial<NamesView>) =>
        mapOf(atlasOf(57), over)
            .list.filter(({ id }) => id.startsWith("isle:"))
            .map(({ x, y, forms }) => [x, y, forms[0].spots]);
    expect(places({ bridges: [] })).toEqual(places({}));
});

describe.each([720, 1440])("窗口宽 %i 时", (width) => {
    /** 各岛在全图上写着的字：名字一行一行连起来，下面是小字 */
    const written = (atlas: Atlas) => {
        const { chart, list, base, shown } = mapOf(atlas, {}, width);
        const here = new Set(shown(base).map(({ id }) => id));
        return chart.isles.map(({ index, label }) => {
            const id = `isle:${index}`;
            const body = list.find((draft) => draft.id === id)?.bodies[0];
            return {
                label,
                text: here.has(id) ? body?.lines.join("") : undefined,
                note: body?.note.join("") ?? "",
            };
        });
    };
    it("再长的岛名也写全，折成几行就是，不以省略号收尾", () => {
        const long =
            "面向长上下文与多轮工具调用的高效推理、显存管理与注意力机制";
        const atlas = renamed(18, (old, i) => (i ? old : long));
        for (const { label, text } of written(atlas)) expect(text).toBe(label);
    });

    it("几座岛同名时写明各属哪个大方向；写不下的只写篇数，名字不能少", () => {
        const names = written(
            renamed(
                300,
                (_, i) => `后训练、蒸馏与强化学习之${i} · 机器学习工程`,
            ),
        );
        expect(names.map(({ text }) => text)).toEqual(
            names.map(() => "机器学习工程"),
        );
        expect(names.some(({ note }) => note.includes("强化学习"))).toBe(true);
    });
});

it("三百篇的图放大两倍，一半论文已经写出名字，不会只见点不见字", () => {
    const { base, shown } = mapOf(atlasOf(300));
    const named = shown(base * 2).filter(({ id }) => id.startsWith("paper:"));
    expect(named.length).toBeGreaterThan(150);
});

it("岛名已经说过的词，不再当关键词写一遍", () => {
    const keywords = ["多模态", "视频"];
    const { list } = mapOf(
        sketch({
            papers: {
                一: { keywords, cluster: "多模态" },
                二: { keywords, cluster: "多模态" },
                三: { keywords, cluster: "多模态" },
            },
            clusters: { 多模态: { keywords } },
        }),
    );
    const words = list.filter(({ id }) => id.startsWith("word:"));
    expect(words.map(({ bodies }) => bodies[0].lines)).toEqual([["视频"]]);
});
