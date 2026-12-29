// @vitest-environment jsdom
// 真实分量的图上写哪些字、写在哪里：岛名归自己的岛，被引用越多的越先有名字，
// 放大到哪一步都不乱。避让的规则本身见 atlasLabels.test.ts。
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Atlas } from "../api/client";
import { bridgesOf } from "../explore/atlas/bridges";
import { createCamera } from "../explore/atlas/camera";
import { overlaps, type Rect } from "../explore/atlas/cells";
import {
    BEADS,
    createDrafts,
    dotReach,
    wiresOf,
    type NamesView,
} from "../explore/atlas/drafts";
import { plan } from "../explore/atlas/labels";
import { CLOSEST, dotScale } from "../explore/atlas/levels";
import { survey } from "../explore/atlas/survey";
import { createWording } from "../explore/atlas/wording";
import { atlasOf, sketch } from "./_atlas";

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

/** 1440 × 900 的窗口里的全图；shown 是放大到某个比例时写着的字，像素坐标 */
function mapOf(atlas: Atlas) {
    const { chart, home, coast } = survey(atlas, true);
    const camera = createCamera();
    const closest = CLOSEST / home.near;
    camera.fit(
        { width: 1440, height: 900, inset: [64, 24, 146, 24] },
        home.box,
        closest,
    );
    const host = document.createElement("div");
    document.body.append(host);
    const view: NamesView = {
        layout: home,
        coast,
        present: new Set(chart.papers),
        alpha: new Float32Array(chart.papers.length).fill(1),
        named: [],
        framed: false,
        bridges: bridgesOf(chart, home, coast),
        arcs: [],
    };
    const base = camera.base();
    const list = createDrafts(chart, createWording(host)).list(
        view,
        base,
        camera.frame(),
        camera.seen(),
    );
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
    const slots = plan(list, dots, base, closest, camera.frame());
    return {
        chart,
        home,
        coast,
        list,
        base,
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

describe.each([5, 18, 57, 80, 300])("%i 篇", (count) => {
    const { chart, coast, base, scales, shown } = mapOf(atlasOf(count));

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
    "%i 篇时，每座岛被引用最多的一篇在全图上就有名字",
    (count) => {
        const { chart, base, shown } = mapOf(atlasOf(count));
        const named = shown(base).map(({ id }) => id);
        for (const isle of chart.isles) {
            const [top] = [...isle.papers].sort((a, b) => b.cited - a.cited);
            expect(named, `${isle.name}：${top.short}`).toContain(
                `paper:${top.index}`,
            );
        }
    },
);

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
