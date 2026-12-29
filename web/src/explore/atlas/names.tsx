// 地图上的字：安排该写什么（drafts.ts）、各在哪段比例里显示（labels.ts），再交给页面元素
// 逐帧跟随（tags.tsx）。字用页面元素而不画进画布，中文排版交给系统。
// 换排列、筛选或选中时一次算好，之后逐帧只比较比例、移动位置。

import type { Rect } from "./cells";
import type { Chart, Paper } from "./chart";
import type { Point } from "./curve";
import {
    around,
    BEADS,
    createDrafts,
    gapSign,
    SIDES,
    wiresOf,
    type NamesView,
} from "./drafts";
import { plan, type Dot } from "./labels";
import type { Layout } from "./lenses";
import { CLOSEST, TITLES } from "./levels";
import { clamp } from "./motion";
import { veil } from "./seats";
import type { Stage } from "./stage";
import { s } from "./strings";
import { createTags, type Item, type Target } from "./tags";
import { createWording, type Body } from "./wording";

export interface Names {
    /** 换排列、筛选或焦点时重新安排一遍；gutter 是行首有多宽，没有分行时为 0 */
    write(view: NamesView, gutter: number): void;
    /** 指针停在什么上：题目或介绍盖在最上层，不挤开别人。
        land 表示停在陆地上而不是岛名上，这时只补没有写出来的岛名 */
    point(target: Target | undefined, land?: boolean): void;
    /** 跟着镜头走；room 是没有被浮层挡住的区域 */
    follow(room: Rect): void;
    /** 全部退场，换排列时用 */
    hush(): void;
    /** 指针落在哪个标签上 */
    at(x: number, y: number): Target | undefined;
    /** 换了字体或色板 */
    restyle(): void;
    dispose(): void;
}

/** 介绍一座岛的小卡片最宽多少 */
const CARD = 250;
/** 线离字这么近就要断开，线上也隔这么远取一点；像素 */
const NEAR = 12;

const same = (a: Target, b: Target | undefined): boolean =>
    !!b &&
    (("paper" in a && "paper" in b && a.paper === b.paper) ||
        ("isle" in a && "isle" in b && a.isle === b.isle) ||
        ("gap" in a && "gap" in b && a.gap === b.gap));

export function createNames(
    host: HTMLElement,
    stage: Stage,
    chart: Chart,
): Names {
    const wording = createWording(host);
    const drafts = createDrafts(chart, wording);
    const tags = createTags(host);
    let items: Item[] = [];
    let pointed: Target | undefined;
    let onLand = false;
    let view: NamesView | undefined;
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

    /** 各行的名字：写在行首，跟着这一行看得见的部分上下走 */
    const rowItems = (
        { rows = [] }: Layout,
        present: ReadonlySet<Paper>,
        gutter: number,
        base: number,
    ): Item[] =>
        rows.flatMap(({ isle, cited, papers, y, height }, i) => {
            const count = papers.filter((paper) => present.has(paper)).length;
            if (!count) return [];
            // 行矮的时候先省掉篇数，再省掉第二行
            const tall = height * base;
            const name = isle ? isle.label : s.citedRow(...cited!);
            const body = wording.compose(
                "row",
                name,
                gutter - 12,
                tall < 56 ? 1 : 2,
                tall < 36
                    ? []
                    : isle
                      ? [isle.twin ? isle.field : "", s.count(count)]
                      : [s.countPapers(count)],
            );
            return [
                {
                    ...body,
                    id: `row:${i}`,
                    side: "start",
                    dx: 0,
                    dy: -body.h / 2,
                    from: 0,
                    to: Infinity,
                    target: isle && { isle },
                    pinned: true,
                    anchor: () => {
                        const [, top] = stage.project(0, y - height / 2);
                        const [, bottom] = stage.project(0, y + height / 2);
                        const seen =
                            (Math.max(top, area.y) +
                                Math.min(bottom, area.y + area.h)) /
                            2;
                        const [low, high] = [
                            top + body.h / 2,
                            bottom - body.h / 2,
                        ];
                        return [
                            area.x - gutter,
                            low > high
                                ? (top + bottom) / 2
                                : clamp(seen, low, high),
                        ];
                    },
                },
            ];
        });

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
        const body = wording.compose("paper-on", paper.title, 220, 3, [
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

    return {
        write(next, gutter) {
            view = next;
            traced = 0;
            const { layout } = next;
            const base = stage.camera.base();
            const frame = stage.camera.frame();
            const seen = stage.camera.seen();
            const list = drafts.list(next, base, frame, seen);
            const slots = plan(
                list,
                [
                    ...[...next.present].map((paper): Dot => {
                        const faint = next.alpha[paper.index] < 1;
                        return {
                            x: layout.x[paper.index],
                            y: layout.y[paper.index],
                            r: paper.r + 1,
                            own: paper.index,
                            // 退后的点能让才让
                            soft: !!next.only && faint,
                            faint,
                        };
                    }),
                    ...wiresOf(next, BEADS).map(([x, y]) => ({
                        x,
                        y,
                        r: 1,
                        soft: true,
                    })),
                ],
                base,
                CLOSEST / layout.near,
                next.framed ? seen : frame,
                next.isles || next.named.length
                    ? base * stage.camera.goal().k
                    : undefined,
            );
            stage.veil(
                veil(
                    list.flatMap(({ id, x, y, bodies: [{ w, h }] }, i) =>
                        id.startsWith("isle:")
                            ? slots[i].map(({ from, to }) => ({
                                  x,
                                  y,
                                  w,
                                  h,
                                  from: from <= base ? 0 : from,
                                  to,
                              }))
                            : [],
                    ),
                    chart.papers,
                    layout,
                ),
            );
            items = list.flatMap(({ own, x, y, ...one }, i) =>
                slots[i].map(({ form, spot, from, to }): Item => {
                    const [dx, dy] = one.forms[form].spots[spot];
                    return {
                        ...one.bodies[form],
                        id: `${one.id}:${form}:${spot}`,
                        side: one.sides?.[spot] ?? "middle",
                        dx,
                        dy,
                        // 缩到比全图还小时会弹回来，这期间照旧显示
                        from: from <= base ? 0 : from,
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
            items.push(...rowItems(layout, next.present, gutter, base));
        },
        point(target, land = false) {
            pointed = target;
            onLand = land;
        },
        follow(room) {
            area = room;
            const extra = hovering(room);
            const bare = tags.follow(
                extra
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
        },
        hush() {
            items = [];
            stage.veil(undefined);
            tags.follow([], 1, { x: 0, y: 0, w: 0, h: 0 });
        },
        at: tags.at,
        restyle() {
            wording.forget();
            drafts.forget();
        },
        dispose: tags.dispose,
    };
}
