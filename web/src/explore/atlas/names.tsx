// 地图上的字：排好（lettering.ts）以后交给页面元素逐帧跟随（tags.tsx），以及指针停在哪里
// 时盖在最上层的说明。字用页面元素而不画进画布，中文排版交给系统。
// 换排列、筛选或选中时一次算好，之后逐帧只比较比例、移动位置。

import type { Rect } from "./cells";
import { headOf, type Paper } from "./chart";
import type { Point } from "./curve";
import {
    around,
    createDrafts,
    gapSign,
    SIDES,
    wiresOf,
    type NamesView,
} from "./drafts";
import type { Layout } from "./lenses";
import { letter } from "./lettering";
import { TITLES } from "./levels";
import { clamp } from "./motion";
import type { Stage } from "./stage";
import { s } from "./strings";
import type { Survey } from "./survey";
import { createTags, type Item, type Target } from "./tags";
import type { Veiled } from "./veil";
import { createWording, type Body } from "./wording";

export interface Names {
    /**
     * 换排列、筛选或焦点时重新安排一遍，由之后的 follow 动手；不该再写的马上收起。
     * gutter 是行首有多宽，没有分行时为 0
     */
    write(view: NamesView, gutter: number): void;
    /** 指针停在什么上：题目或介绍盖在最上层，不挤开别人。
        land 表示停在陆地上而不是岛名上，这时只补没有写出来的岛名 */
    point(target: Target | undefined, land?: boolean): void;
    /**
     * 跟着镜头走；room 是没有被浮层挡住的区域。away 为真时论文还在路上，先安排着，一个字
     * 也不写。返回真时还没有安排完，要再来一帧
     */
    follow(room: Rect, away: boolean): boolean;
    /** 指针落在哪个标签上 */
    at(x: number, y: number): Target | undefined;
    /** 换了字体或色板 */
    restyle(): void;
    dispose(): void;
}

/** 一帧里最多花这么久安排，毫秒。上千篇时分好几帧排完，画面不停顿 */
const SHARE = 6;
/** 筛选连续变化时，排完一遍至少歇这么久再排，毫秒 */
const BEAT = 120;
const NONE: Veiled[] = [];
/** 介绍一座岛的小卡片最宽多少 */
const CARD = 250;
/** 线离字这么近就要断开，线上也隔这么远取一点；像素 */
const NEAR = 12;
/** 行首上下两个名字至少隔这么远，字才不叠在一起；像素 */
const GLYPH = 12;

const same = (a: Target, b: Target | undefined): boolean =>
    !!b &&
    (("paper" in a && "paper" in b && a.paper === b.paper) ||
        ("isle" in a && "isle" in b && a.isle === b.isle) ||
        ("gap" in a && "gap" in b && a.gap === b.gap));

export function createNames(
    host: HTMLElement,
    stage: Stage,
    survey: Survey,
): Names {
    const { chart } = survey;
    const wording = createWording(host);
    const drafts = createDrafts(survey, wording);
    const tags = createTags(host, () => stage.wake());
    let items: Item[] = [];
    /** 岛名底下的点，岛名写出来时才藏 */
    let veiled = NONE;
    let pointed: Target | undefined;
    let onLand = false;
    /** 已经安排好的那一份 */
    let view: NamesView | undefined;
    /** 等着安排的，和正在安排的 */
    let waiting: [NamesView, number] | undefined;
    let work: Generator<void> | undefined;
    /** 从这一刻起才可以再安排一遍 */
    let rested = 0;
    /** 画着的线经过哪些地方，世界坐标；放大以后取得更密 */
    let wires: Point[] = [];
    /** wires 是照哪个比例取的 */
    let traced = 0;
    /** 没有被浮层挡住的区域；行首在它左边 */
    let area: Rect = { x: 0, y: 0, w: 0, h: 0 };

    const dotOf = (index: number) => () => {
        const { x, y } = stage.spot(chart.papers[index]);
        return [x, y] as const;
    };

    /**
     * 行首：大方向的名字写在名下第一行上面，各行的名字跟着这一行看得见的部分上下走。
     * 放大到每一行都写得下时，再折行、写篇数；有的写有的不写，看着像两种东西。
     */
    const rowItems = (
        { rows = [], heads = [] }: Layout,
        present: ReadonlySet<Paper>,
        gutter: number,
    ): Item[] => {
        const list = rows.flatMap((row, i) => {
            const count = row.papers.filter((it) => present.has(it)).length;
            return count ? [{ ...row, i, count }] : [];
        });
        const pinned = (
            body: Body,
            id: string,
            y: () => number,
            more: Partial<Item> = {},
        ): Item => ({
            ...body,
            id,
            key: id,
            side: "start",
            dx: 0,
            dy: -body.h / 2,
            from: 0,
            to: Infinity,
            pinned: true,
            anchor: () => [area.x - gutter, y()],
            ...more,
        });
        const written = list.map(({ isle, cited, count }) => {
            const name = isle ? isle.label : s.citedRow(...cited!);
            return {
                // 重名而上面又没有写着大方向时，跟在名字后面，写得宽一点
                brief:
                    isle?.twin && !heads.length
                        ? wording.compose(
                              "row",
                              `${name} · ${isle.field}`,
                              gutter + 12,
                              1,
                          )
                        : wording.compose("row", name, gutter - 12, 1),
                full: wording.compose(
                    "row",
                    name,
                    gutter - 12,
                    2,
                    isle
                        ? [isle.twin ? isle.field : "", s.count(count)]
                        : [s.countPapers(count)],
                ),
            };
        });
        const roomy = Math.max(
            ...list.map(({ height }, k) => (written[k].full.h + 4) / height),
        );
        /** 行挤得比字还矮时，先写论文多的几行，其余的放大到不挨着再写 */
        const legible = list.map(({ y, papers: { length } }, k) => {
            const ahead = list.filter(
                ({ papers }, j) =>
                    papers.length > length ||
                    (papers.length === length && j < k),
            );
            return GLYPH / Math.min(...ahead.map((row) => Math.abs(row.y - y)));
        });
        return [
            ...heads.flatMap(({ name, y }) => {
                if (!list.some(({ isle }) => isle!.field === name)) return [];
                const body = wording.compose("field", name, gutter + 12, 1);
                return pinned(
                    body,
                    `field:${name}`,
                    () => stage.project(0, y)[1] - body.h / 2 - 1,
                );
            }),
            ...list.flatMap(({ isle, i, y, height }, k) => {
                const middle = (h: number) => () => {
                    const [, top] = stage.project(0, y - height / 2);
                    const [, bottom] = stage.project(0, y + height / 2);
                    const seen =
                        (Math.max(top, area.y) +
                            Math.min(bottom, area.y + area.h)) /
                        2;
                    return top + h > bottom
                        ? (top + bottom) / 2
                        : clamp(seen, top + h / 2, bottom - h / 2);
                };
                const { brief, full } = written[k];
                const target = isle && { isle };
                return [
                    pinned(brief, `row:${i}:brief`, middle(brief.h), {
                        key: `row:${i}`,
                        from: legible[k],
                        to: roomy,
                        target,
                    }),
                    pinned(full, `row:${i}`, middle(full.h), {
                        from: roomy,
                        target,
                    }),
                ];
            }),
        ];
    };

    // ---------- 指针停在哪里 ----------

    const over = (
        target: Target,
        body: Body,
        [x, y]: Point,
        [dx, dy]: Point,
        side: Item["side"] = "start",
    ): Item => ({
        ...body,
        id: "hover",
        key: "hover",
        side,
        dx,
        dy,
        from: 0,
        to: Infinity,
        target,
        anchor: () => [x, y],
    });
    /** 这样东西的名字此刻写在哪里 */
    const written = (target: Target) => {
        const scale = stage.camera.scale();
        const item = items.find(
            (item) =>
                scale >= item.from &&
                scale < item.to &&
                same(target, item.target),
        );
        if (!item) return undefined;
        const [x, y] = item.anchor();
        return { item, x: x + item.dx, y: y + item.dy };
    };
    /** 整块放在区域里 */
    const within = (
        { w, h }: Body,
        x: number,
        y: number,
        room: Rect,
    ): Point => [
        clamp(x, room.x, Math.max(room.x, room.x + room.w - w)),
        clamp(y, room.y, Math.max(room.y, room.y + room.h - h)),
    ];

    const overPaper = (paper: Paper, room: Rect): Item | undefined => {
        if (!view?.present.has(paper)) return undefined;
        const shown = written({ paper })?.item;
        if (shown?.look === "tile" || shown?.look === "paper-on")
            return undefined;
        const [head, under] = headOf(paper);
        const body = wording.compose("paper-on", head, 220, 3, [
            under,
            view.only?.get(paper) ?? "",
        ]);
        const spots = around(body, paper.r);
        const at = dotOf(paper.index);
        const [x, y] = at();
        const fits = ([dx, dy]: Point) =>
            x + dx > room.x &&
            x + dx + body.w < room.x + room.w &&
            y + dy > room.y &&
            y + dy + body.h < room.y + room.h;
        // 已经写着短题的，留在原来那一侧
        const side = shown ? SIDES.indexOf(shown.side) : 0;
        const spot = fits(spots[side])
            ? side
            : Math.max(0, spots.findIndex(fits));
        return {
            ...over({ paper }, body, [x, y], spots[spot], SIDES[spot]),
            own: paper.index,
            anchor: at,
        };
    };
    /** 岛名原地展开成介绍：属于哪个大方向，有些什么 */
    const overIsle = (target: Target, room: Rect): Item | undefined => {
        if (!("isle" in target) || !view) return undefined;
        const { isle } = target;
        const name = written(target);
        const { layout, present } = view;
        // 名字已经写着，或者近得在看单篇了，经过陆地时不必再说
        if (onLand && (name || stage.camera.scale() * layout.near > TITLES))
            return undefined;
        const count = isle.papers.filter((paper) => present.has(paper)).length;
        const body = wording.compose("card", isle.label, CARD, 2, [
            [isle.field, s.count(count)].filter(Boolean).join(" · "),
            isle.summary,
        ]);
        const middle = (at: Float32Array) =>
            isle.papers.reduce((sum, { index }) => sum + at[index], 0) /
            isle.papers.length;
        const [x, y] = name
            ? [name.x + name.item.w / 2, name.y - 11]
            : stage.project(middle(layout.x), middle(layout.y));
        return over(
            target,
            body,
            within(body, x - body.w / 2, y, room),
            [0, 0],
        );
    };
    const overGap = (target: Target, room: Rect): Item | undefined => {
        if (!("gap" in target)) return undefined;
        const bridge = view?.bridges.find(({ gap }) => gap === target.gap);
        if (!bridge) return undefined;
        const [a, b] = target.gap.isles;
        const body = gapSign(wording, bridge, [s.gapBetween(a.call, b.call)]);
        const at = stage.project(...bridge.middle);
        const [x, y] = within(body, at[0] - 13, at[1] - body.h / 2, room);
        return over(target, body, [x, y], [0, 0]);
    };
    const hovering = (room: Rect): Item | undefined => {
        if (!pointed || !view) return undefined;
        return "paper" in pointed
            ? overPaper(pointed.paper, room)
            : (overIsle(pointed, room) ?? overGap(pointed, room));
    };

    /** 哪些字压着线 */
    const crossed = (texts: Rect[]): Rect[] => {
        const scale = stage.camera.scale();
        if (view && Math.abs(Math.log(scale / traced)) > 0.35) {
            traced = scale;
            wires = wiresOf(view, NEAR / scale);
        }
        const under = wires.map(([x, y]) => stage.project(x, y));
        return texts.filter(({ x, y, w, h }) =>
            under.some(
                ([px, py]) =>
                    px > x - NEAR &&
                    px < x + w + NEAR &&
                    py > y - NEAR &&
                    py < y + h + NEAR,
            ),
        );
    };

    // ---------- 安排 ----------

    function* arrange(next: NamesView, gutter: number): Generator<void> {
        const { list, slots, ...rest } = yield* letter(
            drafts,
            next,
            stage.camera,
        );
        view = next;
        traced = 0;
        veiled = rest.veiled;
        items = list.flatMap(({ own, x, y, place = "", ...one }, i) =>
            slots[i].map(({ form, spot, from, to }): Item => {
                const [dx, dy] = one.forms[form].spots[spot];
                return {
                    ...one.bodies[form],
                    id: `${one.id}:${form}:${spot}:${place}`,
                    key: one.id,
                    side: one.sides?.[spot] ?? "middle",
                    dx,
                    dy,
                    from,
                    to,
                    own,
                    target: one.target,
                    faint: one.faint,
                    anchor:
                        own === undefined
                            ? () => stage.project(x, y)
                            : dotOf(own),
                };
            }),
        );
        items.push(...rowItems(next.layout, next.present, gutter));
    }
    /** 又有了新的要安排：换了排列的全部收起，筛掉的论文收起名字，其余的先留着 */
    const keep = () => {
        if (!waiting) return;
        const [{ layout, present }] = waiting;
        const same = view?.layout === layout;
        items = items.filter(
            ({ own }) =>
                same && (own === undefined || present.has(chart.papers[own])),
        );
        if (!same) veiled = NONE;
    };
    /** 接着安排一会儿；还没有排完时为真 */
    const proceed = (): boolean => {
        const start = performance.now();
        if (!work && waiting && start >= rested) {
            work = arrange(...waiting);
            waiting = undefined;
        }
        while (work && performance.now() - start < SHARE)
            if (work.next().done) {
                work = undefined;
                rested = performance.now() + BEAT;
                keep();
            }
        return !!(work ?? waiting);
    };

    return {
        write(next, gutter) {
            waiting = [next, gutter];
            keep();
        },
        point(target, land = false) {
            pointed = target;
            onLand = land;
        },
        follow(room, away) {
            area = room;
            const more = proceed();
            stage.veil(away ? NONE : veiled);
            const extra = away ? undefined : hovering(room);
            const bare = tags.follow(
                away
                    ? []
                    : extra
                      ? [
                            ...items.filter(
                                ({ target }) => !same(extra.target!, target),
                            ),
                            extra,
                        ]
                      : items,
                stage.camera.scale(),
                room,
            );
            stage.part(crossed(bare));
            return more;
        },
        at: tags.at,
        restyle: wording.forget,
        dispose: tags.dispose,
    };
}
