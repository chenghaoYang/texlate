// 地图上的字：岛名、关键词、论文题目、小卡片与各种标记。
// 字用页面元素而不画进画布，中文排版交给系统。每个字在哪段比例里显示，换排列、
// 筛选或选中时一次算好（labels.ts）；之后逐帧只比较比例、移动位置。

import { render } from "solid-js/web";
import PaperFace from "../../paper/PaperFace";
import { along, type Bridge, type Point } from "./bridges";
import type { Rect } from "./cells";
import {
    byStanding,
    type Chart,
    type Gap,
    type Isle,
    type Paper,
} from "./chart";
import { plan, type Form, type Label } from "./labels";
import type { Layout } from "./lenses";
import { CARDS, CLOSEST, TITLES, WORDS } from "./levels";
import { seats } from "./seats";
import { bendOf, type Stage } from "./stage";
import { s } from "./strings";
import { breakLines, forgetWidths } from "./text";

export type Target = { paper: Paper } | { isle: Isle } | { gap: Gap };

export interface NamesView {
    layout: Layout;
    present: ReadonlySet<Paper>;
    /** 选中的论文一定有名字 */
    chosen: readonly Paper[];
    /** 有焦点时只标这些论文，值是写在题目下的一句话 */
    only?: ReadonlyMap<Paper, string>;
    /** 与当前焦点有关的岛；缺省为全部 */
    isles?: ReadonlySet<Isle>;
    bridges: readonly Bridge[];
    /** 写在弧线中点的说明 */
    captions: readonly { from: Paper; to: Paper; text: string }[];
}

export interface Names {
    /** 换排列、筛选或焦点时重新安排一遍 */
    write(view: NamesView): void;
    /** 指针悬停的论文：名字盖在最上层，不挤开别人 */
    point(paper: Paper | undefined): void;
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

type Look =
    | "place-l"
    | "place-m"
    | "lane"
    | "word"
    | "paper"
    | "paper-on"
    | "caption"
    | "tile"
    | "gap";
type Side = "start" | "end" | "middle";

interface Body {
    look: Look;
    lines: string[];
    note: string[];
    w: number;
    h: number;
    tile?: Paper;
}

interface Draft extends Label {
    id: string;
    /** 与 forms 一一对应 */
    bodies: Body[];
    sides?: Side[];
    target?: Target;
    /** 标签跟着哪一点走，画布像素 */
    anchor(): Point;
}

/** 某种写法在某一处，以及它在哪段比例里显示 */
interface Item extends Body {
    id: string;
    side: Side;
    dx: number;
    dy: number;
    from: number;
    to: number;
    own?: number;
    target?: Target;
    anchor(): Point;
}

interface Live {
    item: Item;
    el: HTMLElement;
    x: number;
    y: number;
    stamp: string;
    leaving?: ReturnType<typeof setTimeout>;
    dispose?: () => void;
}

/** 退场动画的时长，与 atlas.css 一致 */
const FADE = 120;
const TILE = { w: 214, h: 66, face: 38 };
const NOTE_LINE = 15;
/** 已经显示的标签多留一点余地，停在临界处不会来回闪 */
const SLACK = 0.97;
/** 题目依次试点的右、左、下、上 */
const SIDES: Side[] = ["start", "end", "middle", "middle"];

export function createNames(
    host: HTMLElement,
    stage: Stage,
    chart: Chart,
): Names {
    const live = new Map<string, Live>();
    let items: Item[] = [];
    let pointed: Paper | undefined;
    let view: NamesView | undefined;
    let styles = new Map<string, { font: string; line: number }>();
    /** 岛名的位置只随排列与窗口变，选中或筛选时不挪动 */
    let homes: { of: Layout; base: number; at: Point[] } | undefined;
    /** 航道名贴着可见区域的左边 */
    let edge = 0;

    const styleOf = (look: string) => {
        let style = styles.get(look);
        if (!style) {
            const probe = document.createElement("span");
            probe.className = `atlas-tag is-${look}`;
            host.append(probe);
            const css = getComputedStyle(probe);
            style = {
                font: css.font || `${css.fontSize || "12px"} sans-serif`,
                line: parseFloat(css.lineHeight) || 16,
            };
            probe.remove();
            styles.set(look, style);
        }
        return style;
    };

    /** 排好字，算出标签有多大 */
    const compose = (
        look: Look,
        text: string,
        room: number,
        rows: number,
        extra = "",
    ): Body => {
        const { font, line } = styleOf(look);
        const block = breakLines(text, font, room, rows);
        const note = extra
            ? breakLines(extra, styleOf("note").font, room, 2)
            : undefined;
        return {
            look,
            lines: block.lines,
            note: note?.lines ?? [],
            w: Math.max(block.width, note?.width ?? 0) + 2,
            h:
                block.lines.length * line +
                (note ? note.lines.length * NOTE_LINE : 0),
        };
    };
    const centred = ({ w, h }: Body, dy = 0): Point => [-w / 2, -h / 2 + dy];
    /** 点的右、左、下、上；有底衬的写法要给底衬和选中环多让一点 */
    const around = ({ look, w, h }: Body, r: number): Point[] => {
        const more = look === "paper-on" ? 11 : 0;
        return [
            [r + 6 + more, -h / 2],
            [-r - 6 - more - w, -h / 2],
            [-w / 2, r + 3 + more],
            [-w / 2, -r - 3 - more - h],
        ];
    };
    const formOf = (body: Body, spots: Point[], from = 0): Form => ({
        w: body.w,
        h: body.h,
        spots,
        from,
    });
    const placeAt = (layout: Layout, { index }: Paper) => ({
        x: layout.x[index],
        y: layout.y[index],
    });
    const dotOf = (paper: Paper) => (): Point => {
        const { x, y } = stage.spot(paper);
        return [x, y];
    };

    const noted = (
        layout: Layout,
        paper: Paper,
        look: "paper" | "paper-on",
        note: string,
        must = false,
    ): Draft => {
        const body = compose(look, paper.title, 190, 2, note);
        return {
            ...placeAt(layout, paper),
            id: `paper:${paper.index}`,
            own: paper.index,
            bodies: [body],
            forms: [formOf(body, around(body, paper.r))],
            sides: SIDES,
            must,
            target: { paper },
            anchor: dotOf(paper),
        };
    };
    /** 从短名、全名到小卡片 */
    const titled = (layout: Layout, paper: Paper, first: number): Draft => {
        const short = compose("paper", paper.short, 132, 2);
        const full = compose("paper", paper.title, 176, 2);
        const card: Body = {
            look: "tile",
            lines: breakLines(
                paper.title,
                styleOf("paper").font,
                TILE.w - TILE.face - 28,
                2,
            ).lines,
            note: [byLine(paper)],
            w: TILE.w,
            h: TILE.h,
            tile: paper,
        };
        const beside = (body: Body, from: number) =>
            formOf(body, around(body, paper.r), from);
        // 封面正好盖住点
        const half = TILE.face / 2 + 8;
        const cardForm = formOf(
            card,
            [
                [-half, -TILE.h / 2],
                [half - TILE.w, -TILE.h / 2],
            ],
            CARDS / layout.near,
        );
        const fullFrom = Math.max(first, TITLES / layout.near);
        const same = short.lines.join() === full.lines.join();
        return {
            ...placeAt(layout, paper),
            id: `paper:${paper.index}`,
            own: paper.index,
            bodies: same ? [full, card] : [short, full, card],
            forms: same
                ? [beside(full, first), cardForm]
                : [beside(short, first), beside(full, fullFrom), cardForm],
            sides: SIDES,
            target: { paper },
            anchor: dotOf(paper),
        };
    };

    const placeNames = (
        { layout, isles, only }: NamesView,
        here: Paper[][],
        base: number,
    ): Draft[] => {
        const most = Math.max(
            ...chart.isles.map(({ papers }) => papers.length),
        );
        const bodies = chart.isles.map((isle, i) =>
            compose(
                Math.sqrt(isle.papers.length / most) > 0.8
                    ? "place-l"
                    : "place-m",
                isle.name,
                210,
                2,
                s.count(here[i].length),
            ),
        );
        // 信息栏开合只让全图缩放一点，名字留在原处
        if (homes?.of !== layout || Math.abs(Math.log(base / homes.base)) > 0.3)
            homes = {
                of: layout,
                base,
                at: seats(chart.isles, chart.papers, layout, bodies, base),
            };
        const { at } = homes;
        return chart.isles.flatMap((isle, i): Draft[] => {
            const related = !isles || isles.has(isle);
            if (!here[i].length || (only && !related)) return [];
            const [x, y] = at[i];
            return [
                {
                    x,
                    y,
                    // 看单篇时退场，改在左上角写「你在这里」
                    to: Math.max(TITLES / layout.near, base * 1.7),
                    id: `isle:${i}${related ? "" : ":faint"}`,
                    bodies: [bodies[i]],
                    forms: [formOf(bodies[i], [centred(bodies[i])])],
                    must: !only,
                    target: { isle },
                    anchor: () => stage.project(x, y),
                },
            ];
        });
    };

    const wordsOf = (layout: Layout, isle: Isle, here: Paper[]): Draft[] =>
        isle.keywords.flatMap((word): Draft[] => {
            const own = here.filter((paper) => paper.keywords.includes(word));
            if (own.length < 2) return [];
            const x =
                own.reduce((sum, p) => sum + layout.x[p.index], 0) / own.length;
            const y =
                own.reduce((sum, p) => sum + layout.y[p.index], 0) / own.length;
            const body = compose("word", word, 160, 1);
            return [
                {
                    x,
                    y,
                    to: TITLES / layout.near,
                    id: `word:${isle.index}:${word}`,
                    bodies: [body],
                    forms: [
                        formOf(
                            body,
                            [0, -20, 20, -38, 38].map((dy) =>
                                centred(body, dy),
                            ),
                            WORDS / layout.near,
                        ),
                    ],
                    anchor: () => stage.project(x, y),
                },
            ];
        });

    const gapOf = ({ gap, middle }: Bridge, layout: Layout): Draft => {
        const mark: Body = { look: "gap", lines: [], note: [], w: 26, h: 26 };
        const text = compose("gap", gap.title, 170, 2);
        const full = { ...text, w: text.w + 42, h: Math.max(26, text.h + 10) };
        return {
            x: middle[0],
            y: middle[1],
            id: `gap:${gap.id}`,
            bodies: [mark, full],
            forms: [
                formOf(mark, [centred(mark)]),
                // 问号留在桥中央，题目向右展开
                formOf(full, [[-13, -full.h / 2]], WORDS / layout.near),
            ],
            must: true,
            target: { gap },
            anchor: () => stage.project(...middle),
        };
    };

    const captionOf = (
        { from, to, text }: NamesView["captions"][number],
        layout: Layout,
    ): Draft => {
        const a = placeAt(layout, from);
        const b = placeAt(layout, to);
        const [x, y] = along([a.x, a.y], [b.x, b.y], bendOf(a.x, b.x), 0.5);
        const words = compose("caption", text, 170, 2);
        const body = { ...words, w: words.w + 16, h: words.h + 8 };
        return {
            x,
            y,
            id: `caption:${from.index}>${to.index}`,
            bodies: [body],
            forms: [
                formOf(
                    body,
                    [0, -30, 30, -56, 56].map((dy) => centred(body, dy)),
                ),
            ],
            must: true,
            anchor: () => stage.project(x, y),
        };
    };

    /** 按先后列出所有该写的字：先到的先占位置 */
    const draft = (now: NamesView, base: number): Draft[] => {
        const { layout, present, chosen, only, isles, captions } = now;
        const here = chart.isles.map((isle) =>
            isle.papers.filter((paper) => present.has(paper)),
        );
        const list = [
            ...now.bridges.map((bridge) => gapOf(bridge, layout)),
            // 圈中一大片时，名字也要互相让开
            ...chosen.map((paper) =>
                noted(layout, paper, "paper-on", "", chosen.length < 3),
            ),
            ...captions.map((caption) => captionOf(caption, layout)),
        ];
        const names =
            layout.lens === "meaning" ? placeNames(now, here, base) : [];
        if (only) {
            for (const [paper, note] of only)
                if (present.has(paper) && !chosen.includes(paper))
                    list.push(noted(layout, paper, "paper", note));
            return [...list, ...names];
        }
        const wanted = chart.isles.filter((isle) => !isles || isles.has(isle));
        const rest = new Set(
            wanted.flatMap((isle) => here[isle.index]).sort(byStanding),
        );
        for (const paper of chosen) rest.delete(paper);
        // 每座岛一两篇代表作，全图时就有短题；引用排列里看的就是谁最高
        const leading =
            layout.lens === "citation"
                ? [...rest].sort((a, b) => b.cited - a.cited).slice(0, 14)
                : wanted.flatMap((isle) => here[isle.index].slice(0, 2));
        list.push(...names);
        for (const paper of leading)
            if (rest.delete(paper)) list.push(titled(layout, paper, 0));
        if (layout.lens === "meaning")
            for (const isle of wanted)
                list.push(...wordsOf(layout, isle, here[isle.index]));
        for (const paper of rest)
            list.push(titled(layout, paper, WORDS / layout.near));
        return list;
    };

    const laneItems = ({ layout, present }: NamesView): Item[] =>
        (layout.lanes ?? []).flatMap(({ isle, y, height }) => {
            if (!isle.papers.some((paper) => present.has(paper))) return [];
            const top = y - height * 0.47;
            return [
                {
                    ...compose("lane", isle.name, 220, 1),
                    id: `lane:${isle.index}`,
                    side: "start" as const,
                    dx: 10,
                    dy: 0,
                    from: 0,
                    to: Infinity,
                    target: { isle },
                    anchor: () => [edge, stage.project(0, top)[1]] as const,
                },
            ];
        });

    const hovering = (room: Rect): Item | undefined => {
        const paper = pointed;
        if (!paper || !view?.present.has(paper)) return undefined;
        const shown = [...live.values()].find(
            ({ item, leaving }) =>
                item.own === paper.index && !leaving && item.id !== "hover",
        )?.item;
        if (shown?.look === "tile" || shown?.look === "paper-on")
            return undefined;
        const note = view.only?.get(paper) ?? "";
        const body = compose("paper-on", paper.title, 220, 3, note);
        const spots = around(body, paper.r);
        const { x, y } = stage.spot(paper);
        const fits = ([dx, dy]: Point) =>
            x + dx > room.x &&
            x + dx + body.w < room.x + room.w &&
            y + dy > room.y &&
            y + dy + body.h < room.y + room.h;
        const same = shown ? SIDES.indexOf(shown.side) : 0;
        const spot = fits(spots[same])
            ? same
            : Math.max(0, spots.findIndex(fits));
        return {
            ...body,
            id: "hover",
            own: paper.index,
            side: SIDES[spot],
            dx: spots[spot][0],
            dy: spots[spot][1],
            from: 0,
            to: Infinity,
            target: { paper },
            anchor: dotOf(paper),
        };
    };

    const write = (one: Live) => {
        const { item, el } = one;
        const stamp = `${item.look}|${item.lines.join("\n")}|${item.note.join("\n")}`;
        if (one.stamp === stamp) return;
        one.stamp = stamp;
        one.dispose?.();
        one.dispose = undefined;
        el.className = `atlas-tag is-${item.look}`;
        el.replaceChildren();
        const text = document.createElement("span");
        for (const [tag, lines] of [
            ["b", item.lines],
            ["small", item.note],
        ] as const)
            for (const line of lines) {
                const row = document.createElement(tag);
                row.textContent = line;
                text.append(row);
            }
        if (item.tile) {
            const face = document.createElement("span");
            face.className = "atlas-tile-face";
            const { card } = item.tile;
            one.dispose = render(() => <PaperFace paper={card} />, face);
            el.append(face);
        }
        if (item.look === "gap") {
            const mark = document.createElement("i");
            mark.textContent = "?";
            el.append(mark);
        }
        if (item.look === "tile" || item.look === "gap") {
            el.style.width = `${item.w}px`;
            el.style.height = `${item.h}px`;
        }
        if (item.lines.length) el.append(text);
    };
    const move = (one: Live, [ax, ay]: Point) => {
        const x = Math.round((ax + one.item.dx) * 2) / 2;
        const y = Math.round((ay + one.item.dy) * 2) / 2;
        if (x === one.x && y === one.y) return;
        one.x = x;
        one.y = y;
        one.el.style.transform = `translate(${x}px, ${y}px)`;
    };
    const leave = (id: string, one: Live) => {
        move(one, one.item.anchor());
        if (one.leaving) return;
        one.el.dataset.gone = "";
        one.leaving = setTimeout(() => {
            one.dispose?.();
            one.el.remove();
            live.delete(id);
        }, FADE);
    };
    const show = (item: Item, at: Point) => {
        let one = live.get(item.id);
        if (!one) {
            const el = document.createElement("div");
            one = { item, el, x: NaN, y: NaN, stamp: "" };
            live.set(item.id, one);
        }
        clearTimeout(one.leaving);
        one.leaving = undefined;
        delete one.el.dataset.gone;
        one.item = item;
        write(one);
        one.el.dataset.side = item.side;
        one.el.classList.toggle("is-faint", item.id.includes(":faint"));
        move(one, at);
        // 先写好内容与位置再放进页面，进场动画从正确的地方开始
        if (!one.el.isConnected) host.append(one.el);
    };

    return {
        write(next) {
            view = next;
            const base = stage.camera.base();
            const lit = next.only
                ? new Set([...next.only.keys(), ...next.chosen])
                : next.present;
            const drafts = draft(next, base);
            const slots = plan(
                drafts,
                [...lit].map((paper) => ({
                    ...placeAt(next.layout, paper),
                    r: paper.r + 1,
                    own: paper.index,
                })),
                base,
                CLOSEST / next.layout.near,
            );
            items = drafts.flatMap((one, i) =>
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
                        own: one.own,
                        target: one.target,
                        anchor: one.anchor,
                    };
                }),
            );
            items.push(...laneItems(next));
        },
        point(paper) {
            pointed = paper;
        },
        follow(room) {
            edge = room.x;
            const scale = stage.camera.scale();
            const seen = new Set<string>();
            const over = hovering(room);
            for (const item of over ? [...items, over] : items) {
                if (over && item !== over && item.own === over.own) continue;
                const old = live.get(item.id);
                const slack = old && !old.leaving ? SLACK : 1;
                if (scale < item.from * slack || scale >= item.to / slack)
                    continue;
                const at = item.anchor();
                const x = at[0] + item.dx;
                const y = at[1] + item.dy;
                if (
                    x + item.w < room.x ||
                    y + item.h < room.y ||
                    x > room.x + room.w ||
                    y > room.y + room.h
                )
                    continue;
                show(item, at);
                seen.add(item.id);
            }
            for (const [id, one] of live) if (!seen.has(id)) leave(id, one);
        },
        hush() {
            items = [];
            live.forEach((one, id) => leave(id, one));
        },
        at(x, y) {
            let hit: Target | undefined;
            for (const { item, x: left, y: top, leaving } of live.values())
                if (
                    item.target &&
                    !leaving &&
                    x >= left - 2 &&
                    x <= left + item.w + 2 &&
                    y >= top - 2 &&
                    y <= top + item.h + 2
                )
                    hit = item.target;
            return hit;
        },
        restyle() {
            styles = new Map();
            homes = undefined;
            forgetWidths();
        },
        dispose() {
            for (const one of live.values()) {
                clearTimeout(one.leaving);
                one.dispose?.();
                one.el.remove();
            }
            live.clear();
        },
    };
}

/** 小卡片的第二行：年份与被引 */
const byLine = ({ month, cited }: Paper): string =>
    [
        month === undefined ? "" : s.year(Math.floor(month / 12)),
        s.citedLine(cited),
    ]
        .filter(Boolean)
        .join(" · ");
