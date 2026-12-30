// @vitest-environment jsdom
// 真实分量的图上写哪些字、写在哪里：岛名归自己的岛、离点远一点，放大到哪一步都不乱。
// 避让的规则本身见 atlasLabels.test.ts。
import { readFileSync } from "node:fs";
import { createRoot } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import type { Atlas } from "../api/client";
import { createCamera } from "../explore/atlas/camera";
import { overlaps, type Rect } from "../explore/atlas/cells";
import type { Paper } from "../explore/atlas/chart";
import { landNear, type Coast } from "../explore/atlas/coast";
import { createDrafts, dotReach } from "../explore/atlas/drafts";
import { letter } from "../explore/atlas/lettering";
import { CLOSEST, dotScale } from "../explore/atlas/levels";
import { createModel, type Choice } from "../explore/atlas/model";
import { compose } from "../explore/atlas/scene";
import { coastFor, type Survey } from "../explore/atlas/survey";
import { citation } from "../explore/atlas/timeline";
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

interface Setting {
    /** 窗口宽，缺省 1440；高总是 900 */
    width?: number;
    /** 右侧信息栏占去多宽 */
    panel?: number;
    /** 选中了什么；选中岛或空白时镜头照着岛摆，别的时候看的是全图 */
    choice?: Choice;
    /** 在搜什么 */
    query?: string;
    /** 播放到哪个月 */
    month?: number;
    /** 按引用排列；缺省按相似 */
    cited?: boolean;
}

/** shown 是放大到某个比例时写着的字，像素坐标 */
function mapOf(
    it: Atlas | Survey,
    {
        width = 1440,
        panel = 0,
        choice,
        query = "",
        month,
        cited = false,
    }: Setting = {},
) {
    const survey = "chart" in it ? it : surveyOf(it);
    const { chart } = survey;
    const inset = [64, 24 + panel, 146, 24] as const;
    const layout = cited
        ? citation(chart, {
              w: width - inset[1] - inset[3],
              h: 900 - inset[0] - inset[2],
          })
        : survey.home;
    const camera = createCamera();
    const closest = CLOSEST / layout.near;
    camera.fit({ width, height: 900, inset }, layout.box, closest);
    const isles =
        choice?.kind === "isle"
            ? [choice.isle]
            : choice?.kind === "gap"
              ? choice.gap.isles
              : undefined;
    if (isles) {
        const [xs, ys] = [layout.x, layout.y].map((at) =>
            isles.flatMap(({ papers }) => papers.map(({ index }) => at[index])),
        );
        const more = layout.reach * 0.9;
        const area = [
            Math.min(...xs) - more,
            Math.min(...ys) - more,
            Math.max(...xs) + more,
            Math.max(...ys) + more,
        ] as const;
        camera.fly(camera.framing(area), true);
    } else camera.fly(camera.home(), true);
    const host = document.createElement("div");
    document.body.append(host);
    const model = createRoot(() => createModel(() => chart));
    model.setChoice(choice);
    model.setQuery(query);
    model.setClock(month);
    const { bridges } = survey;
    const coast = coastFor(survey, model.present());
    const { scene, ...picture } = compose(chart, model, bridges, coast);
    const view = {
        ...picture,
        layout,
        present: model.present(),
        alpha: scene.alpha,
    };
    const base = camera.base();
    const drafts = createDrafts(survey, createWording(host));
    const { list, slots, veiled } = finish(letter(drafts, view, camera));
    const hidden = new Set(
        veiled.flatMap(({ paper, from, to }) =>
            from <= base && to > base ? paper : [],
        ),
    );
    return {
        chart,
        layout,
        coast,
        list,
        base,
        matches: model.matches() ?? [],
        present: model.present(),
        /** 画出来的航线 */
        bridges: picture.bridges,
        /** 镜头停在哪个比例，看得见哪里 */
        scale: camera.scale(),
        seen: camera.seen(),
        /** 全图上露着的论文，没有被岛名藏起来 */
        bare: chart.papers.filter(({ index }) => !hidden.has(index)),
        /** 这篇的点离一块字的边有多远，左右与上下，像素；压着时都小于零 */
        apart(
            paper: Paper,
            { x, y, w, h }: Rect,
            scale: number,
        ): [number, number] {
            const r = dotReach(paper, dotScale(layout.near * base));
            const { index: i } = paper;
            return [
                Math.abs(layout.x[i] * scale - x - w / 2) - w / 2 - r,
                Math.abs(layout.y[i] * scale - y - h / 2) - h / 2 - r,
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

/** 写着的岛名都压着自己的岛或贴着自己的岸，不碰别的岛 */
function claimed(
    coast: Coast,
    boxes: readonly (Rect & { id: string })[],
    scale: number,
) {
    /** 这块地方四边各放宽 more 像素，踩到哪几座岛 */
    const under = ({ x, y, w, h }: Rect, more: number) => {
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
    for (const { id, ...box } of boxes) {
        if (!id.startsWith("isle:")) continue;
        const own = Number(id.slice(5));
        expect(under(box, 10), id).toContain(own);
        // 行高比字高，四边各有两像素是空的
        expect([[], [own]], id).toContainEqual(under(box, -2));
    }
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
        for (const scale of scales) claimed(coast, shown(scale), scale);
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

it.each([18, 57, 80])(
    "%i 篇时打开信息栏，全图缩小了，岛名挪一挪，仍然一个点也不藏；写着的名字都找得到点",
    (count) => {
        const survey = surveyOf(count);
        mapOf(survey);
        const { chart, base, shown, bare } = mapOf(survey, { panel: 340 });
        expect(bare).toHaveLength(chart.papers.length);
        for (const { id } of shown(base))
            if (id.startsWith("paper:"))
                expect(bare).toContain(chart.papers[Number(id.slice(6))]);
    },
);

it("全图上挤得只写得下几个名字时，写的是自己的论文", () => {
    const { chart, base, shown } = mapOf(atlasOf(300));
    const named = new Set(shown(base).map(({ id }) => id));
    const kinds = chart.papers.flatMap(({ index, kind }) =>
        named.has(`paper:${index}`) ? kind : [],
    );
    expect(kinds.length).toBeGreaterThan(chart.isles.length);
    const own = kinds.filter((kind) => kind === "library");
    expect(own.length / kinds.length).toBeGreaterThan(0.8);
});

describe.each([57, 300])("%i 篇从头播放", (count) => {
    const survey = surveyOf(count);
    const months = [
        ...new Set(survey.chart.papers.flatMap(({ month }) => month ?? [])),
    ].sort((a, b) => a - b);
    const frames = months.map((month) => mapOf(survey, { month }));

    it("岛还没长大时，岛名也写在自己的岛上或岸边，不会落到别的岛上", () => {
        for (const { coast, base, shown } of frames)
            for (const scale of [base, base * 1.5])
                claimed(coast, shown(scale), scale);
    });

    it("岛名不跟着岛的大小来回挪：回到自己全图时的位置就不再动，多半只挪一次", () => {
        const placesOf = ({ list }: ReturnType<typeof mapOf>) =>
            new Map(list.map(({ id, place }) => [id, place]));
        const seen = frames.map(placesOf);
        const full = mapOf(survey);
        const whole = placesOf(full);
        /** 错开不到一行字的不算，看着像没有动 */
        const jumped = (from: string, to: string) => {
            const [a, b] = [from, to].map((at) => at.split(",").map(Number));
            return Math.hypot(a[0] - b[0], a[1] - b[1]) * full.base > 30;
        };
        const moves = survey.chart.isles.map(({ index }) => {
            const places = [...seen, whole].flatMap(
                (at) => at.get(`isle:${index}`) ?? [],
            );
            expect(places.at(-1)).toBe(whole.get(`isle:${index}`));
            return places.filter((at, i) => i && jumped(places[i - 1], at))
                .length;
        });
        expect(Math.max(...moves)).toBeLessThanOrEqual(2);
        expect(moves.filter((n) => n > 1).length).toBeLessThan(
            moves.length / 5,
        );
    });

    it("岸还没有露出来的空白先不画航线，画出来的两头都挨着自己的岸", () => {
        const counts = frames.map(({ bridges, coast }) => {
            for (const { gap, path } of bridges)
                for (const [i, end] of [path[0], path.at(-1)!].entries())
                    expect(landNear(coast, gap.isles[i].index, end, 0.06)).toBe(
                        true,
                    );
            return bridges.length;
        });
        expect(survey.bridges.length).toBeGreaterThan(0);
        expect(counts[0]).toBe(0);
        expect(mapOf(survey).bridges).toHaveLength(survey.bridges.length);
    });
});

it("信息栏打开后全图缩小，岛名也不互相压着；摆得下的留在原处，关上以后全部回到原来的位置", () => {
    const survey = surveyOf(
        renamed(1500, (_, i) => `后训练、蒸馏与强化学习之${i} · 机器学习工程`),
    );
    const opened = (panel: number) => {
        const { list, base, shown } = mapOf(survey, { panel });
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

it("选中一处空白，两边的岛名都写在看得见的地方，原来写在岸外的也收进来", () => {
    const survey = surveyOf(
        renamed(300, (_, i) => `后训练、蒸馏与强化学习之${i} · 机器学习工程`),
    );
    expect(survey.bridges.length).toBeGreaterThan(0);
    for (const { gap } of survey.bridges) {
        const { shown, scale, seen } = mapOf(survey, {
            choice: { kind: "gap", gap },
            panel: 340,
        });
        const [left, top, right, bottom] = seen.map((side) => side * scale);
        for (const { index } of gap.isles) {
            const id = `isle:${index}`;
            const box = shown(scale).find((one) => one.id === id)!;
            expect(box, id).toBeDefined();
            expect(Math.min(box.x - left, box.y - top), id).toBeGreaterThan(-1);
            expect(
                Math.min(right - box.x - box.w, bottom - box.y - box.h),
                id,
            ).toBeGreaterThan(-1);
        }
    }
});

it("选中挨着的几篇，多半写得出称呼，底衬也不叠在一起", () => {
    const survey = surveyOf(80);
    const { x, y } = survey.home;
    const { papers } = survey.chart;
    let [asked, told] = [0, 0];
    for (const { index: i, short } of papers.filter((_, i) => i % 8 === 0)) {
        const far = ({ index }: Paper) =>
            Math.hypot(x[index] - x[i], y[index] - y[i]);
        const named = [...papers].sort((a, b) => far(a) - far(b)).slice(0, 4);
        const ids = named.map(({ index }) => `paper:${index}`);
        const { shown, base } = mapOf(survey, {
            choice: { kind: "papers", papers: named },
            panel: 340,
        });
        // 底衬左右各宽出 9 像素，上下各 5 像素，见 atlas.css
        const plates = shown(base)
            .filter(({ id }) => ids.includes(id))
            .map(({ x, y, w, h }) => ({
                x: x - 9,
                y: y - 5,
                w: w + 18,
                h: h + 10,
            }));
        for (const [i, one] of plates.entries())
            for (const other of plates.slice(i + 1))
                expect(overlaps(one, other), short).toBe(false);
        asked += named.length;
        told += plates.length;
    }
    expect(told / asked).toBeGreaterThan(0.6);
});
it("打开时选中着论文、没有画航线，岛名也给它们留出地方，取消选中以后不用挪", () => {
    const places = (choice?: Choice) =>
        mapOf(atlasOf(57), { choice })
            .list.filter(({ id }) => id.startsWith("isle:"))
            .map(({ id, x, y, forms }) => `${id} ${x} ${y} ${forms[0].spots}`);
    const { papers } = surveyOf(57).chart;
    const beside = places({ kind: "papers", papers: [papers[0]] });
    expect(beside.length).toBeGreaterThan(0);
    expect(places()).toEqual(expect.arrayContaining(beside));
});

it("搜索时，命中的方向都写着岛名，命中的论文写在剩下的地方", () => {
    const { chart, base, shown, matches } = mapOf(atlasOf(300), {
        query: "模型",
    });
    const ids = shown(base).map(({ id }) => id);
    const isles = new Set(matches.map(({ isle }) => `isle:${isle}`));
    expect(isles.size).toBeGreaterThan(3);
    expect(isles.size).toBeLessThan(chart.isles.length);
    expect(ids.filter((id) => id.startsWith("isle:")).sort()).toEqual(
        [...isles].sort(),
    );
    expect(ids.filter((id) => id.startsWith("paper:")).length).toBeGreaterThan(
        5,
    );
});

describe.each([720, 1440])("窗口宽 %i 时", (width) => {
    /** 各岛在全图上写着的字：名字一行一行连起来，下面是小字 */
    const written = (atlas: Atlas) => {
        const { chart, list, base, shown } = mapOf(atlas, { width });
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

it("按引用排列时，题目写在自己那一行里，不会看成被引得更多或更少", () => {
    const { chart, layout, base, shown } = mapOf(atlasOf(300), { cited: true });
    const names = shown(base).filter(({ id }) => id.startsWith("paper:"));
    expect(names.length).toBeGreaterThan(20);
    const astray = names.filter(({ id, y, h }) => {
        const paper = chart.papers[Number(id.slice(6))];
        const row = layout.rows!.find(({ papers }) => papers.includes(paper))!;
        return Math.abs((y + h / 2) / base - row.y) > row.height / 2;
    });
    expect(astray.map(({ id }) => id)).toEqual([]);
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
