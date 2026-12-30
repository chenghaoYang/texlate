// 地图上该写哪些字：岛名、关键词、论文题目、小卡片、空白的问号与关系说明，按先后排好。
// 纯计算，不碰画布；每个字在哪段比例里摆得下由 labels.ts 决定。

import type { Bridge } from "./bridges";
import type { Coast } from "./coast";
import { byStanding, headOf, type Isle, type Paper } from "./chart";
import { along, onArc, type Point } from "./curve";
import type { Form, Label } from "./labels";
import type { Box, Layout } from "./lenses";
import { CARDS, dotScale, NAMES, TITLES, WORDS } from "./levels";
import { clamp } from "./motion";
import { AIR, seats, type Seat } from "./seats";
import { s } from "./strings";
import type { Survey } from "./survey";
import type { Side, Target } from "./tags";
import type { Body, Look, Wording } from "./wording";

export interface NamesView {
    layout: Layout;
    present: ReadonlySet<Paper>;
    /** 每篇论文的点有多不透明；小于 1 的已经退后 */
    alpha: Float32Array;
    /** 名字一定要写出来的几篇 */
    named: readonly Paper[];
    /** 有焦点时只标这些论文，值是写在题目下的一句话 */
    only?: ReadonlyMap<Paper, string>;
    /** 正看着一两篇：先写它们和邻里的题目，岛名让开。别的时候岛名非写不可 */
    close: boolean;
    /** 与当前焦点有关的岛；缺省为全部 */
    isles?: ReadonlySet<Isle>;
    /** 镜头已经为焦点摆好，名字都写在此刻看得见的地方 */
    framed: boolean;
    bridges: readonly Bridge[];
    /** 画出来的关系；text 写在弧线最高处 */
    arcs: readonly { from: Paper; to: Paper; text?: string }[];
    /** 此刻的海岸；全部论文都在时就是整张图的那一份 */
    coast: Coast;
}

/** 一个标签的几种写法与位置；own 是它跟着走的那篇论文 */
export interface Draft extends Label {
    id: string;
    /** 写在哪里；换了地方就另算一个字，旧的淡出、新的淡入，不会突然跳过去 */
    place?: string;
    /** 与 forms 一一对应 */
    bodies: Body[];
    sides?: Side[];
    target?: Target;
    faint?: boolean;
}

export interface Drafts {
    /**
     * 按先后列出所有该写的字：先到的先占位置。base 是全图的比例，frame 是全图时看得见的
     * 范围，seen 是此刻的，一定要写的几篇写在那里面。量字宽、给岛名找位置都不快，每做
     * 一样停一下。
     */
    list(
        view: NamesView,
        base: number,
        frame: Box,
        seen: Box,
    ): Generator<void, Draft[]>;
}

/** 全图是某个比例、看得见某个范围、岸是这样时，岛名各在哪里 */
interface Places {
    base: number;
    frame: Box;
    coast: Coast;
    seats: (Seat | undefined)[];
}
/**
 * 岛名挑好的位置，跟着这张图留着：选中、离开再回来都不挪动，也不用再找。best 是全图最大
 * 时挑的；last 是上一次用的，信息栏开着时全图缩小一点，有几个名字得另找地方；some 是只剩
 * 一部分论文时上一次用的，那时岛小了，有的名字原来的位置已经是水面或别的岛。
 */
const homes = new WeakMap<
    Survey,
    { sizes: string; best: Places; last: Places; some?: Places }
>();
const fits = (it: Places, base: number, frame: Box, coast: Coast): boolean =>
    it.base === base &&
    it.coast === coast &&
    it.frame.every((side, i) => side === frame[i]);

/** 线上隔这么远取一点，文字绕开它们；世界坐标 */
export const BEADS = 0.03;
const TILE = { w: 214, h: 66, face: 38 };
/** 题目最多写几行，长题目多半也放得下 */
const ROWS = 3;
/** 选中这么多篇就算一批，写不下的只留圈 */
const MANY = 3;
/** 全图时最多给大约这么多篇写短题；挤不下的仍会等放大后再出现 */
const LEADING = 60;
/**
 * 题目依次试点的右、左、下、上，再试右下、右上、左下、左上；最后还是右侧和左侧，
 * 只是整个往上或往下错开一点，多半就让过了旁边那个点
 */
export const SIDES: Side[] = [
    "start",
    "end",
    "middle",
    "middle",
    "start",
    "start",
    "end",
    "end",
    "start",
    "start",
    "end",
    "end",
];
/** 关键词说的是一片，离题目远一点，不会连着读成一句 */
const ALONE = [16, 5] as const;
/** 选中的题目有底衬，比字宽出一圈；离这么远，两块底衬之间才有空 */
const PLATE = [22, 14] as const;
/** 整个写在别的岛上时，有多不想要这个位置 */
const ASTRAY = 0.4;
/** 分行排列时，题目最多伸出自己那一行这么多，像素；再多就看不出是哪一行的 */
const OVER = 8;

/** 点占的半径，连同外圈的纸边；shrink 是画成几成大 */
export const dotReach = ({ r }: { r: number }, shrink: number): number =>
    r * shrink + 1;
/** 岛名的字号，从大到小 */
const PLACES: Look[] = ["place-l", "place-m", "place-s"];
/** 岛名一行最宽，再长就折行，像素 */
const WIDEST = 260;
/** 岛名的一种写法；brief 时不写它属于哪个大方向。handicap 见 seats.ts */
interface Recipe {
    look: Look;
    room: number;
    rows: number;
    handicap: number;
    brief?: boolean;
}

/** 自己的论文，名字和卡片也比没收进来的醒目 */
const lookOf = ({ kind }: Paper, look: "paper" | "tile" = "paper"): Look =>
    kind === "library" ? `${look}-own` : look;

/** 引用排列看的是谁最高，高的先拿到名字；一样高的按代表性 */
const byHeight = (a: Paper, b: Paper): number =>
    b.cited - a.cited || byStanding(a, b);

const centred = ({ w, h }: Body, dy = 0): Point => [-w / 2, -h / 2 + dy];

/** 与 SIDES 一一对应；有底衬的写法要给底衬和选中环多让一点 */
export const around = ({ look, w, h }: Body, r: number): Point[] => {
    const more = look === "paper-on" ? 11 : 0;
    const beside = r + 6 + more;
    // 行高里已经有一点空，上下和四角贴得更近
    const below = r + 1 + more * 1.2;
    const corner = (r + more) * 0.7 + 1;
    return [
        [beside, -h / 2],
        [-beside - w, -h / 2],
        [-w / 2, below],
        [-w / 2, -below - h],
        [corner, corner],
        [corner, -corner - h],
        [-corner - w, corner],
        [-corner - w, -corner - h],
        [beside, -h * 0.86],
        [beside, -h * 0.14],
        [-beside - w, -h * 0.86],
        [-beside - w, -h * 0.14],
    ];
};

/** 画着的航线与关系，每隔 step 取一点，世界坐标 */
export const wiresOf = (
    { layout, bridges, arcs }: NamesView,
    step: number,
): Point[] => [
    ...bridges.flatMap(({ path }) => along(path, step)),
    ...arcs.flatMap(({ from, to }) => {
        const [a, b] = [from, to].map(({ index }): Point => [
            layout.x[index],
            layout.y[index],
        ]);
        const count = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / step);
        return Array.from({ length: Math.max(0, count - 1) }, (_, i) =>
            onArc(a, b, (i + 1) / count),
        );
    }),
];

/** 分行排列时，每篇的题目可以写在哪个范围里 */
const bandsOf = (
    { rows = [] }: Layout,
    base: number,
    [left, top, right, bottom]: Box,
): Map<Paper, Box> =>
    new Map(
        rows.flatMap(({ papers, y, height }) => {
            const half = height / 2 + OVER / base;
            const band: Box = [
                left,
                Math.max(top, y - half),
                right,
                Math.min(bottom, y + half),
            ];
            return papers.map((paper) => [paper, band] as const);
        }),
    );

const seamOf = ({ gap, toward }: Bridge): Body["seam"] => ({
    hues: [gap.isles[0].hue, gap.isles[1].hue],
    toward,
});

/** 问号连同题目：问号留在原处，题目向右展开 */
export function gapSign(
    wording: Wording,
    bridge: Bridge,
    notes?: string[],
): Body {
    const text = wording.compose("gap", bridge.gap.title, 190, 2, notes);
    return {
        ...text,
        w: text.w + 42,
        h: Math.max(26, text.h + 10),
        seam: seamOf(bridge),
    };
}

/** 小卡片的末一行：年份与被引 */
const byLine = ({ month, cited }: Paper): string =>
    [
        month === undefined ? "" : s.year(Math.floor(month / 12)),
        s.citedLine(cited),
    ]
        .filter(Boolean)
        .join(" · ");

export function createDrafts(survey: Survey, wording: Wording): Drafts {
    const { chart } = survey;
    const { compose } = wording;

    const placeAt = (layout: Layout, { index }: Paper) => ({
        x: layout.x[index],
        y: layout.y[index],
        own: index,
    });
    const formOf = (body: Body, spots: Form["spots"], from = 0): Form => ({
        w: body.w,
        h: body.h,
        spots,
        from,
    });

    // ---------- 论文 ----------

    /** 称呼尽量写窄，两行放不下的才放宽 */
    const shortly = (paper: Paper, look = lookOf(paper)): Body => {
        const narrow = compose(look, paper.short, 132, 2);
        return narrow.lines.at(-1)!.endsWith("…")
            ? compose(look, paper.short, 190, ROWS)
            : narrow;
    };
    /** 选中的。few 时全名非写不可；选得多了先保证都有称呼，写得下再换成全名 */
    const picked = (
        layout: Layout,
        paper: Paper,
        within: Box,
        few: boolean,
    ): Draft => {
        const [head, under] = headOf(paper);
        const full = compose("paper-on", head, 190, ROWS, [under]);
        const bodies = few ? [full] : [shortly(paper, "paper-on"), full];
        return {
            ...placeAt(layout, paper),
            id: `paper:${paper.index}`,
            bodies,
            forms: bodies.map((body) => formOf(body, around(body, paper.r))),
            sides: SIDES,
            must: few,
            solid: true,
            apart: PLATE,
            within,
            target: { paper },
        };
    };
    /** 与焦点有关的：先保证都有名字，再写全名和关系 */
    const related = (layout: Layout, paper: Paper, note: string): Draft => {
        const bodies = [
            shortly(paper),
            compose(lookOf(paper), paper.alias || paper.title, 190, ROWS, [
                note,
            ]),
        ];
        return {
            ...placeAt(layout, paper),
            id: `paper:${paper.index}`,
            bodies,
            forms: bodies.map((body) => formOf(body, around(body, paper.r))),
            sides: SIDES,
            target: { paper },
        };
    };
    /** 全图时写在这一处，有几成会落到别的岛上 */
    const astray = (
        { layout, coast }: NamesView,
        { index, isle }: Paper,
        { w, h }: Body,
        [dx, dy]: Point,
        base: number,
    ): number => {
        let out = 0;
        for (const i of [0.1, 0.3, 0.5, 0.7, 0.9])
            for (const j of [0.25, 0.75]) {
                const land = coast.at(
                    layout.x[index] + (dx + w * i) / base,
                    layout.y[index] + (dy + h * j) / base,
                );
                if (land >= 0 && land !== isle) out += 0.1;
            }
        return out;
    };
    /** 从短名、全名到小卡片。leading 是全图时就要写的那几篇，base 是全图的比例 */
    const titled = (
        view: NamesView,
        paper: Paper,
        leading: boolean,
        base: number,
    ): Draft => {
        const { layout } = view;
        const shrink = dotScale(layout.near * base);
        // 分行排列时行与行之间有空，早一点就写得下
        const first = leading
            ? 0
            : (layout.rows ? 0.6 : 1) * (NAMES / layout.near);
        const [head, under] = headOf(paper);
        const short = shortly(paper);
        const full = compose(lookOf(paper), head, 176, ROWS, [under]);
        const text = compose(
            lookOf(paper, "tile"),
            head,
            TILE.w - TILE.face - 28,
            ROWS,
            [under, byLine(paper)],
        );
        const card: Body = {
            ...text,
            w: TILE.w,
            h: Math.max(TILE.h, text.h + 16),
            tile: { paper, hue: chart.isles[paper.isle].hue },
        };
        const beside = (body: Body, from: number) =>
            formOf(body, around(body, paper.r), from);
        // 短名挨着全图时的点写；放大后点长大一点，也不会压到
        const near = (body: Body) => {
            const spots = around(body, Math.max(paper.r * shrink, paper.r - 4));
            return formOf(
                body,
                leading && layout.lens === "meaning"
                    ? spots.map(
                          (at) =>
                              [
                                  ...at,
                                  astray(view, paper, body, at, base) * ASTRAY,
                              ] as const,
                      )
                    : spots,
                first,
            );
        };
        // 封面正好盖住点
        const half = TILE.face / 2 + 8;
        const cardForm = formOf(
            card,
            [
                [-half, -card.h / 2],
                [half - card.w, -card.h / 2],
            ],
            CARDS / layout.near,
        );
        const fullFrom = Math.max(first, TITLES / layout.near);
        // 称呼就是整个题目时，不必换一种写法再写一遍
        const whole = paper.short === paper.title;
        return {
            ...placeAt(layout, paper),
            id: `paper:${paper.index}`,
            bodies: whole ? [short, card] : [short, full, card],
            forms: whole
                ? [near(short), cardForm]
                : [near(short), beside(full, fullFrom), cardForm],
            sides: SIDES,
            early: leading,
            target: { paper },
        };
    };

    // ---------- 岛 ----------

    /** 岛名的几种写法，从最想用的到最将就的 */
    const recipesOf = (isle: Isle): Recipe[] => {
        const most = Math.max(
            ...chart.isles.map(({ papers }) => papers.length),
        );
        const big = Math.sqrt(isle.papers.length / most) > 0.7;
        /** 真能写成这么多行、一个字也不少 */
        const whole = ({ look, room, rows }: Recipe): boolean => {
            const { lines } = compose(look, isle.label, room, rows);
            return lines.length === rows && !lines.at(-1)!.endsWith("…");
        };
        const natural = PLACES.slice(big ? 0 : 1).flatMap((look, i) => {
            const { w } = compose(look, isle.label, Infinity, 1);
            // 短名不折行，长名不排成一长条
            const counts = w > WIDEST ? [2, 3] : w < 100 ? [1] : [1, 2];
            return counts.map((rows) => ({
                look,
                // 比少一行时需要的略窄，刚好断成长短相近的几行
                room: rows > 1 ? Math.min(w / (rows - 1) - 4, WIDEST) : 400,
                rows,
                handicap: i * 0.8 + (rows - 1) * 0.3,
            }));
        });
        // 又窄又高的一种。两行还写不全的，和不说属于哪个大方向的，盖住两三个点也比它强
        const narrow = { look: "place-s" as Look, room: 84, rows: 2 };
        const { lines } = compose(narrow.look, isle.label, narrow.room, 2);
        const cut = lines.at(-1)!.endsWith("…");
        return [
            ...natural.filter(whole),
            { ...narrow, handicap: cut ? 9 : 4 },
            ...(isle.twin ? [{ ...narrow, handicap: 9, brief: true }] : []),
        ];
    };
    const nameOf = (isle: Isle, recipe: Recipe, count: number) => {
        const { look, room, rows, brief } = recipe;
        return compose(look, isle.label, room, rows, [
            [isle.twin && !brief && isle.field, s.count(count)]
                .filter(Boolean)
                .join(" · "),
        ]);
    };

    /** 各岛的名字写在哪里、用哪种写法 */
    function* homesOf(
        { layout, coast, present }: NamesView,
        base: number,
        frame: Box,
    ): Generator<void, Places["seats"]> {
        const forms = chart.isles.map((isle) =>
            recipesOf(isle).map((recipe) => ({
                ...nameOf(isle, recipe, isle.papers.length),
                handicap: recipe.handicap,
            })),
        );
        const sizes = forms
            .flat()
            .map(({ w, h }) => `${w} ${h}`)
            .join();
        const { bridges } = survey;
        function* find(
            coast: Coast,
            papers: readonly Paper[],
            settled: Places["seats"][],
        ): Generator<void, Places> {
            const found = yield* seats({
                isles: chart.isles,
                papers,
                layout,
                coast,
                forms,
                scale: base,
                radius: (paper) =>
                    dotReach(paper, dotScale(layout.near * base)),
                frame,
                marks: bridges.map(({ middle }) => middle),
                lines: bridges.flatMap(({ path }) => along(path, BEADS)),
                settled,
            });
            return { base, frame, coast, seats: found };
        }
        const known = homes.get(survey);
        let home = known?.sizes === sizes ? known : undefined;
        let whole = [home?.last, home?.best].find(
            (it) => it && fits(it, base, frame, survey.coast),
        );
        if (!whole) {
            // 全图大了就有更好的位置，从头找；小得太多，留着也没有几个放得下
            const best =
                home &&
                base < home.best.base * 1.05 &&
                base > home.best.base * 0.7
                    ? home.best
                    : undefined;
            whole = yield* find(
                survey.coast,
                chart.papers,
                best ? [best.seats] : [],
            );
            home = {
                sizes,
                best: best ?? whole,
                last: whole,
                some: home?.some,
            };
            homes.set(survey, home);
        }
        if (coast === survey.coast) {
            home!.some = undefined;
            return whole.seats;
        }
        const { some } = home!;
        if (some && fits(some, base, frame, coast)) return some.seats;
        // 论文一篇篇多起来时，名字先回自己原来的位置，回不去的也别每次都换地方
        const passing = yield* find(
            coast,
            chart.papers.filter((paper) => present.has(paper)),
            some ? [whole.seats, some.seats] : [whole.seats],
        );
        home!.some = passing;
        return passing.seats;
    }
    function* namesOf(
        view: NamesView,
        here: Paper[][],
        base: number,
        frame: Box,
        seen: Box,
    ): Generator<void, Draft[]> {
        const { layout, isles, only, close, framed } = view;
        const places = yield* homesOf(view, base, frame);
        /** 镜头停下时的比例：看得见的宽度折成像素总是一样多 */
        const now = (base * (frame[2] - frame[0])) / (seen[2] - seen[0]);
        return chart.isles.flatMap((isle, i): Draft[] => {
            const seat = places[i];
            const near = !isles || isles.has(isle);
            if (!seat || !here[i].length || (only && !near)) return [];
            const body = nameOf(
                isle,
                recipesOf(isle)[seat.form],
                here[i].length,
            );
            /** 左或上边离锚点多远。镜头照着这座岛摆好以后，名字落在画面外的往里收 */
            const edge = (axis: 0 | 1, size: number): number => {
                const from = seat.lean[axis] - size / 2;
                if (!framed || close || !near) return from;
                const at = seat.at[axis] * now;
                const [low, high] = [seen[axis] * now, seen[axis + 2] * now];
                return clamp(at + from, low, high - size) - at;
            };
            return [
                {
                    x: seat.at[0],
                    y: seat.at[1],
                    // 近得在看单篇时退场，改在左上角写「在哪座岛」；有焦点时留着，
                    // 看得出有关的几篇各在哪个方向
                    to: only
                        ? CARDS / layout.near
                        : Math.max(TITLES / layout.near, base * 1.7),
                    id: `isle:${i}`,
                    place: seat.place,
                    faint: !near,
                    bodies: [body],
                    forms: [
                        formOf(
                            body,
                            [[edge(0, body.w), edge(1, body.h)]],
                            seat.from,
                        ),
                    ],
                    must: !close,
                    apart: [AIR, AIR],
                    yields: true,
                    target: { isle },
                },
            ];
        });
    }

    const wordsOf = (layout: Layout, isle: Isle, here: Paper[]): Draft[] =>
        isle.keywords.flatMap((word): Draft[] => {
            // 岛名已经说过的不再说一遍
            if (word === isle.label) return [];
            const own = here.filter((paper) => paper.keywords.includes(word));
            if (own.length < 2) return [];
            const body = compose("word", word, 160, 1);
            return [
                {
                    x:
                        own.reduce((sum, p) => sum + layout.x[p.index], 0) /
                        own.length,
                    y:
                        own.reduce((sum, p) => sum + layout.y[p.index], 0) /
                        own.length,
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
                    apart: ALONE,
                },
            ];
        });

    // ---------- 空白与关系 ----------

    const gapOf = (bridge: Bridge, layout: Layout): Draft => {
        const { gap, middle } = bridge;
        const mark: Body = {
            look: "gap",
            lines: [],
            note: [],
            w: 26,
            h: 26,
            seam: seamOf(bridge),
        };
        const full = gapSign(wording, bridge);
        return {
            x: middle[0],
            y: middle[1],
            id: `gap:${gap.id}`,
            bodies: [mark, full],
            forms: [
                formOf(mark, [centred(mark)]),
                formOf(full, [[-13, -full.h / 2]], WORDS / layout.near),
            ],
            must: true,
            target: { gap },
        };
    };
    const captionOf = (
        { from, to }: NamesView["arcs"][number],
        text: string,
        { x, y }: Layout,
    ): Draft => {
        const at = onArc(
            [x[from.index], y[from.index]],
            [x[to.index], y[to.index]],
        );
        const body = compose("caption", text, 170, 2);
        return {
            x: at[0],
            y: at[1],
            id: `caption:${from.index}>${to.index}`,
            bodies: [body],
            forms: [
                formOf(
                    body,
                    [0, -30, 30, -56, 56].map((dy) => centred(body, dy)),
                ),
            ],
            must: true,
        };
    };

    return {
        *list(view, base, frame, seen) {
            const { layout, present, named, only, close, isles } = view;
            const here = chart.isles.map((isle) =>
                isle.papers.filter((paper) => present.has(paper)),
            );
            const names =
                layout.lens === "meaning"
                    ? yield* namesOf(view, here, base, frame, seen)
                    : [];
            const list = [
                ...view.bridges.map((bridge) => gapOf(bridge, layout)),
                // 岛名只有一处可写，先占好；论文有十几处可以挑
                ...(close ? [] : names),
                // 圈中一大片时，名字也要互相让开
                ...named.map((paper) =>
                    picked(layout, paper, seen, named.length < MANY),
                ),
                ...view.arcs.flatMap((arc) =>
                    arc.text ? [captionOf(arc, arc.text, layout)] : [],
                ),
            ];
            if (only) {
                for (const [paper, note] of only)
                    if (present.has(paper) && !named.includes(paper))
                        list.push(related(layout, paper, note));
                return close ? [...list, ...names] : list;
            }
            const wanted = chart.isles.filter(
                (isle) => !isles || isles.has(isle),
            );
            const order = wanted
                .flatMap((isle) => here[isle.index])
                .filter((paper) => !named.includes(paper))
                .sort(layout.lens === "citation" ? byHeight : byStanding);
            // 全图时就有短题的几篇：各岛分到的差不多；引用排列里看的是谁最高
            const sizes = wanted.map(({ index }) => here[index].length);
            const most = Math.max(...sizes);
            const upTo = (each: number) =>
                sizes.reduce((sum, size) => sum + Math.min(size, each), 0);
            let each = 2;
            while (each < most && upTo(each + 1) <= LEADING) each++;
            const given = new Uint16Array(chart.isles.length);
            const leading =
                layout.lens === "citation"
                    ? order.slice(0, LEADING)
                    : order.filter((paper) => {
                          const nth = given[paper.isle];
                          // 要写三行的等放大了再写，除非是岛上最要紧的那篇
                          if (
                              nth >= each ||
                              (nth && shortly(paper).lines.length > 2)
                          )
                              return false;
                          given[paper.isle]++;
                          return true;
                      });
            const later = order.filter((paper) => !leading.includes(paper));
            /** 选了一批以后，其余的题目退后，还看得清，方便接着挑 */
            const faint = named.length >= MANY;
            const bands = bandsOf(layout, base, view.framed ? seen : frame);
            function* titles(papers: Paper[], early: boolean) {
                for (const paper of papers) {
                    list.push({
                        ...titled(view, paper, early, base),
                        within: bands.get(paper),
                        faint,
                    });
                    yield;
                }
            }
            yield* titles(leading, true);
            if (layout.lens === "meaning")
                for (const isle of wanted)
                    list.push(...wordsOf(layout, isle, here[isle.index]));
            yield* titles(later, false);
            return list;
        },
    };
}
