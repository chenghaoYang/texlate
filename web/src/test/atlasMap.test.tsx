// @vitest-environment jsdom
// 地图上的手势、键盘与焦点：真实的台面，只是画不出像素。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headOf, otherEnd, type Paper } from "../explore/atlas/chart";
import { route } from "../router";
import { singleKeys } from "../ui/keys";
import { atlasOf, sketch } from "./_atlas";
import {
    openDesk,
    pass,
    pretendScreen,
    press,
    reshape,
    written,
    type DeskKit,
} from "./_atlasDesk";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

beforeEach(() => pretendScreen());
afterEach(() => {
    singleKeys.set("on");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const text = (selector: string) =>
    document.querySelector(selector)?.textContent.replaceAll("\u200b", "");
/** 信息栏现在说的是什么 */
const panel = () => text(".atlas-panel h2");
/** 信息栏里列着的论文 */
const rows = () =>
    [...document.querySelectorAll(".atlas-panel .atlas-row b")].map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );
const focus = () => {
    const now = route();
    return now.page === "atlas" ? now.focus : undefined;
};

/** 每座岛上露在外面的点里最大的一篇 */
const biggest = ({ chart, bare }: DeskKit): Paper[] =>
    chart.isles.flatMap(
        ({ papers }) =>
            papers.filter(bare).sort((a, b) => b.cited - a.cited)[0] ?? [],
    );
/** 一处水面：不在任何岛上，附近也没有论文 */
const water = ({ isleAt }: DeskKit): [number, number] => {
    for (let x = 60; x < 1000; x += 20)
        for (let y = 100; y < 700; y += 20)
            if (
                [-40, 0, 40].every((dx) =>
                    [-40, 0, 40].every((dy) => isleAt(x + dx, y + dy) < 0),
                )
            )
                return [x, y];
    throw new Error("没有水面");
};

/** 系统没有要求减少动态：论文要走一段路才到新的位置 */
const lively = () =>
    vi.stubGlobal("matchMedia", () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));

/** 按住左键依次经过这些地方，每步 20 毫秒，最后松开 */
async function drag(
    { map }: DeskKit,
    path: readonly (readonly [number, number])[],
    init: PointerEventInit = {},
    end = "pointerup",
) {
    const send = (type: string, [clientX, clientY]: readonly number[]) =>
        map.dispatchEvent(
            new PointerEvent(type, {
                clientX,
                clientY,
                isPrimary: true,
                pointerId: 1,
                buttons: type === "pointerup" ? 0 : 1,
                bubbles: true,
                ...init,
            }),
        );
    send("pointerdown", path[0]);
    for (const at of path.slice(1)) {
        await pass(20);
        send("pointermove", at);
    }
    await pass(20);
    send(end, path.at(-1)!);
    const [clientX, clientY] = path.at(-1)!;
    map.dispatchEvent(
        new MouseEvent("click", { clientX, clientY, bubbles: true, detail: 1 }),
    );
    await pass();
}

describe("点按", () => {
    it("点一篇就选中它：信息栏写它的题目，网址记下它；点水面取消", async () => {
        const desk = await openDesk(atlasOf(57));
        const [paper] = biggest(desk);
        await desk.click(desk.at(paper));
        expect(panel()).toBe(paper.title);
        expect(focus()).toBe(paper.key);
        await desk.click(water(desk));
        expect(panel()).toBeUndefined();
        expect(focus()).toBeUndefined();
    });

    it("⌘ 或 ⇧ 点按是加选，再点一次去掉；⇧ 点偏了也不清空", async () => {
        const desk = await openDesk(atlasOf(57));
        const [a] = biggest(desk);
        await desk.click(desk.at(a));
        const [, b] = biggest(desk);
        await desk.click(desk.at(b), { metaKey: true });
        const c = biggest(desk).find((one) => one !== a && one !== b)!;
        await desk.click(desk.at(c), { shiftKey: true });
        expect(panel()).toContain("3");
        expect(rows()).toEqual([a.title, b.title, c.title]);
        await desk.click(water(desk), { shiftKey: true });
        expect(rows()).toHaveLength(3);
        await desk.click(desk.at(b), { shiftKey: true });
        // 只剩两篇时说的是两篇之间的联系
        expect(panel()).toBe("两篇之间");
    });

    it("双击库里的论文就打开", async () => {
        const desk = await openDesk(atlasOf(57));
        const paper = biggest(desk).find(({ kind }) => kind === "library")!;
        await desk.click(desk.at(paper));
        const [clientX, clientY] = desk.at(paper);
        desk.map.dispatchEvent(
            new MouseEvent("dblclick", { clientX, clientY, bubbles: true }),
        );
        expect(route()).toMatchObject({
            page: "reader",
            taskId: paper.card.task_id,
        });
    });

    it("双击空白处就地放大一倍，那一处不动", async () => {
        const desk = await openDesk(atlasOf(57));
        const [x, y] = water(desk);
        const [paper] = biggest(desk);
        const before = desk.at(paper);
        desk.map.dispatchEvent(
            new MouseEvent("dblclick", { clientX: x, clientY: y }),
        );
        await pass();
        expect(desk.zoom()).toBeCloseTo(2, 1);
        const after = desk.at(paper);
        // 每篇离那一处都远了一倍
        expect(after[0] - x).toBeCloseTo((before[0] - x) * 2, 0);
        expect(after[1] - y).toBeCloseTo((before[1] - y) * 2, 0);
    });
});

describe("拖动与滚轮", () => {
    it("放大以后，按住拖动时论文跟着手走，松手不算点按", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("+");
        await press("+");
        const [paper] = biggest(desk);
        const before = desk.at(paper);
        const [x, y] = [700, 400];
        await drag(desk, [
            [x, y],
            [x + 30, y + 10],
            [x + 60, y + 20],
        ]);
        const after = desk.at(paper);
        // 松手后还会滑一小段，方向一致
        expect(after[0] - before[0]).toBeGreaterThan(50);
        expect(after[1] - before[1]).toBeGreaterThan(15);
        expect(panel()).toBeUndefined();
    });

    it("按住 ⌘ 滚动或捏合时，指针下的论文不动", async () => {
        const desk = await openDesk(atlasOf(57));
        const [, paper] = biggest(desk);
        const [clientX, clientY] = desk.at(paper);
        for (let i = 0; i < 12; i++) {
            desk.map.dispatchEvent(
                new WheelEvent("wheel", {
                    deltaY: -20,
                    ctrlKey: true,
                    clientX,
                    clientY,
                    cancelable: true,
                }),
            );
            await pass(16);
        }
        expect(desk.zoom()).toBeGreaterThan(2);
        const [x, y] = desk.at(paper);
        expect(Math.hypot(x - clientX, y - clientY)).toBeLessThan(0.5);
    });

    it("推着走时上面的纸慢半拍，停稳以后每个点都回到排好的地方", async () => {
        lively();
        const desk = await openDesk(atlasOf(57));
        await press("+");
        await press("+");
        await pass(3000);
        const { papers } = desk.chart;
        /** 各点相对第一篇的位置；在同一张纸上时，怎么推都不变 */
        const spread = () => {
            const [x, y] = desk.at(papers[0]);
            return papers.map((paper) => {
                const at = desk.at(paper);
                return [at[0] - x, at[1] - y];
            });
        };
        const rest = spread();
        const astray = () =>
            Math.max(
                ...spread().map(([x, y], i) =>
                    Math.hypot(x - rest[i][0], y - rest[i][1]),
                ),
            );
        for (let i = 0; i < 6; i++) {
            desk.map.dispatchEvent(
                new WheelEvent("wheel", { deltaX: 24, cancelable: true }),
            );
            await pass(16);
        }
        expect(astray()).toBeGreaterThan(1);
        await pass(2000);
        expect(astray()).toBeLessThan(0.05);
    });

    it("⇧ 拖一圈，圈住的都选上；中途被打断就不算", async () => {
        const desk = await openDesk(atlasOf(57));
        const isle = desk.chart.isles[0];
        const at = isle.papers.map((paper) => desk.at(paper));
        const [xs, ys] = [at.map(([x]) => x), at.map(([, y]) => y)];
        const [left, right] = [Math.min(...xs) - 12, Math.max(...xs) + 12];
        const [top, bottom] = [Math.min(...ys) - 12, Math.max(...ys) + 12];
        const loop = [
            [left, top],
            [right, top],
            [right, bottom],
            [left, bottom],
        ] as const;
        await drag(desk, loop, { shiftKey: true }, "pointercancel");
        expect(panel()).toBeUndefined();
        await drag(desk, loop, { shiftKey: true });
        for (const { title } of isle.papers) expect(rows()).toContain(title);
    });
});

describe("键盘", () => {
    it("方向键走到那个方向上的论文，⇧ 把走到的也选上", async () => {
        const desk = await openDesk(atlasOf(57));
        desk.map.focus();
        await press("ArrowRight");
        const first = desk.chart.paper(focus()!)!;
        await press("ArrowRight");
        const second = desk.chart.paper(focus()!)!;
        expect(desk.at(second)[0]).toBeGreaterThan(desk.at(first)[0]);
        await press("ArrowDown", { shiftKey: true });
        expect(panel()).toBe("两篇之间");
    });

    it("关掉单字符快捷键以后，搜索和缩放照样能用键盘", async () => {
        const desk = await openDesk(atlasOf(57));
        singleKeys.set("off");
        await press("+");
        expect(desk.zoom()).toBeCloseTo(1);
        const held = { metaKey: true };
        await press("=", held);
        await press("=", held);
        await press("-", held);
        expect(desk.zoom()).toBeCloseTo(1.6);
        await press("0", held);
        expect(desk.zoom()).toBeCloseTo(1);
        await press("f", held);
        expect(document.activeElement).toBe(
            document.querySelector(".atlas-finder input"),
        );
    });

    it("Esc 一次退一步：先清搜索，再取消选中，最后回到全图", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("+");
        await desk.click(desk.at(biggest(desk)[0]));
        const field = document.querySelector<HTMLInputElement>(
            ".atlas-finder input",
        )!;
        field.value = desk.chart.isles[0].keywords[0];
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        await pass();
        desk.map.focus();
        await press("Escape");
        expect(field.value).toBe("");
        expect(panel()).toBeTruthy();
        await press("Escape");
        expect(panel()).toBeUndefined();
        expect(desk.zoom()).toBeGreaterThan(1.05);
        await press("Escape");
        expect(desk.zoom()).toBeCloseTo(1);
    });

    it("在搜索框里按方向键和数字，不会动到地图", async () => {
        await openDesk(atlasOf(57));
        await press("/");
        expect(document.activeElement?.matches(".atlas-finder input")).toBe(
            true,
        );
        await press("2");
        await press("ArrowDown");
        expect(panel()).toBeUndefined();
        expect(
            document.querySelector(".atlas-lens [aria-checked=true]")
                ?.textContent,
        ).toBe("相似");
    });
});

describe("选中以后", () => {
    /** 没有被顶栏、信息栏和时间条挡住的区域 */
    const room = { left: 24, top: 64, right: 1440 - 364, bottom: 900 - 146 };
    const inRoom = ([x, y]: [number, number]) =>
        x > room.left && x < room.right && y > room.top && y < room.bottom;

    it("它和有关系的几篇都移进看得见的地方", async () => {
        const desk = await openDesk(atlasOf(57));
        await press("+");
        await press("+");
        await press("+");
        for (const paper of biggest(desk)) {
            await desk.click(desk.at(paper));
            const own = desk.chart.paper(focus() ?? "");
            if (!own) continue;
            const ties = desk.chart.ties[own.index].slice(0, 12);
            for (const one of [own, ...ties.map((tie) => otherEnd(tie, own))])
                expect(inRoom(desk.at(one)), `${own.short}→${one.short}`).toBe(
                    true,
                );
        }
    });

    it("它的题目写在图上，只标与它有关的论文", async () => {
        const desk = await openDesk(atlasOf(57));
        const [paper] = biggest(desk);
        await desk.click(desk.at(paper));
        const kin = desk.chart.ties[paper.index]
            .slice(0, 12)
            .map((tie) => otherEnd(tie, paper));
        const names = written();
        const start = (name: string) => name.replaceAll(" ", "").slice(0, 6);
        const known = [paper, ...kin].map((one) => start(headOf(one)[0]));
        expect(names.map(start)).toContain(known[0]);
        const isles = desk.chart.isles.map(({ label }) => label);
        for (const name of names)
            if (!isles.includes(name)) expect(known).toContain(start(name));
    });

    it("把它拖出画面，边上出现指向它的箭头，点了就回来", async () => {
        const desk = await openDesk(atlasOf(57));
        for (let i = 0; i < 4; i++) await press("+");
        const [paper] = desk.chart.papers;
        window.location.hash = `#/atlas?focus=${encodeURIComponent(paper.key)}`;
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await pass();
        expect(panel()).toBe(paper.title);
        const arrow = document.querySelector<HTMLElement>(".atlas-away")!;
        expect(arrow.hidden).toBe(true);
        for (let i = 0; i < 40 && arrow.hidden; i++) {
            const [x] = desk.at(paper);
            desk.map.dispatchEvent(
                new WheelEvent("wheel", {
                    deltaX: x < 550 ? 200 : -200,
                    cancelable: true,
                }),
            );
            await pass(16);
        }
        expect(arrow.hidden).toBe(false);
        arrow.click();
        await pass();
        expect(arrow.hidden).toBe(true);
        expect(inRoom(desk.at(paper))).toBe(true);
    });
});

it("只有一两篇时，打开就是全貌：不能再缩小，顶栏写着有几篇，岛名写在图上", async () => {
    for (const count of [1, 2]) {
        const { chart } = await openDesk(atlasOf(count));
        const [smaller] =
            document.querySelectorAll<HTMLButtonElement>(".atlas-zoom button");
        expect(smaller.disabled).toBe(true);
        expect(document.querySelector(".atlas-title p")!.textContent).toBe(
            `${count} 篇论文，1 个方向`,
        );
        expect(written()).toContain(chart.isles[0].label);
        unmountLast();
    }
});

it("从信息栏点进下一篇以后，它的题目不会一直盖在图上", async () => {
    const desk = await openDesk(atlasOf(57));
    /** 写着整个题目的：选中的那篇，和指着的那篇 */
    const lit = () =>
        document.querySelectorAll(".atlas-tag.is-paper-on:not([data-gone])")
            .length;
    await desk.click(desk.at(biggest(desk)[0]));
    const [row] = document.querySelectorAll<HTMLElement>(
        ".atlas-panel .atlas-row",
    );
    const [title] = rows();
    row.dispatchEvent(new PointerEvent("pointerenter"));
    await pass(600);
    expect(lit()).toBe(2);
    // 点下去以后这一行就没了，指针也没有再动过
    row.click();
    await pass(600);
    expect(panel()).toBe(title);
    await press("ArrowRight");
    await pass(600);
    expect(panel()).not.toBe(title);
    expect(lit()).toBe(1);
});

it("窗口拖到像素更密的屏幕上，画面跟着变密", async () => {
    await openDesk(atlasOf(57));
    const { width, height } = document.querySelector("canvas")!;
    await reshape({ ratio: 2 });
    const canvas = document.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([width * 2, height * 2]);
    await reshape({ ratio: 1 });
    expect([canvas.width, canvas.height]).toEqual([width, height]);
});

it("浏览器连着给出两帧同样的时间，地图也不会消失", async () => {
    lively();
    const { chart, at, zoom } = await openDesk(atlasOf(57));
    // 从隐藏的标签页回来时会这样：好几帧用的是同一个时刻
    const now = performance.now();
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) =>
        setTimeout(() => draw(now), 16),
    );
    await press("+");
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) =>
        setTimeout(() => draw(performance.now()), 16),
    );
    await pass(3000);
    expect(zoom()).toBeGreaterThan(1.5);
    expect(chart.papers.flatMap(at).filter(Number.isNaN)).toEqual([]);
    expect(written().length).toBeGreaterThan(5);
});

it("名字要排很久时分许多帧做；筛掉的论文，名字不等排好就收起", async () => {
    const { chart } = await openDesk(atlasOf(80));
    const before = written();
    // 每看一次钟就过去一毫秒，一帧里做不了几步
    const now = performance.now.bind(performance);
    let spent = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + spent++);
    [...document.querySelectorAll<HTMLElement>(".atlas-legend button")]
        .find((el) => el.textContent.startsWith("你的论文"))!
        .click();
    await pass(20);
    const soon = written();
    const isles = new Set(chart.isles.map(({ label }) => label));
    const left = new Set(
        chart.papers.flatMap(({ kind, short }) =>
            kind === "library" ? [] : short,
        ),
    );
    expect(soon.length).toBeLessThan(before.length);
    for (const name of soon) if (!isles.has(name)) expect(left).toContain(name);
    // 空出来的地方，稍后轮到别的论文写名字
    expect(soon.filter((name) => !before.includes(name))).toEqual([]);
    await pass(5000);
    expect(
        written().filter((name) => !before.includes(name)).length,
    ).toBeGreaterThan(0);
});

describe("时间刻度", () => {
    /** 写着的刻度，从左到右 */
    const ticks = () =>
        [
            ...document.querySelectorAll<HTMLElement>(
                ".atlas-ticks span[data-on='1']:not(.is-undated)",
            ),
        ]
            .map((el) => ({
                name: el.textContent,
                x: Number(/\((.+?)px/.exec(el.style.transform)![1]),
            }))
            .sort((a, b) => a.x - b.x)
            .map(({ name }) => name);
    const year = /\d{4}/;

    it("系统要求减少动态时，论文直接就位，年份照样写出来", async () => {
        await openDesk(atlasOf(57));
        const [meaning, time, citation] =
            document.querySelectorAll<HTMLElement>(".atlas-lens button");
        for (const lens of [time, citation]) {
            lens.click();
            await pass();
            const years = ticks().filter((name) => year.test(name));
            expect(years.length, lens.textContent).toBeGreaterThan(1);
        }
        meaning.click();
        await pass();
        expect(ticks()).toEqual([]);
    });

    it("不论放大到哪里，最左边那个都写着是哪一年", async () => {
        await openDesk(atlasOf(300));
        await press("2");
        let alone = 0;
        for (let i = 0; i < 8; i++) {
            const [lead, ...rest] = ticks();
            expect(lead).toMatch(year);
            if (!rest.some((name) => year.test(name))) alone++;
            await press("+");
        }
        // 放得够大时一个一月也看不见，全靠它
        expect(alone).toBeGreaterThan(0);
    });

    it("论文只有一个月的，往前补出半年，不画还没到的月份", async () => {
        const { chart } = await openDesk(atlasOf(1));
        await press("2");
        const { month } = chart.papers[0];
        const names = ticks();
        expect(names.at(-1)).toBe(`${(month! % 12) + 1} 月`);
        expect(names.length).toBeGreaterThan(3);
    });
});

describe("按时间排列时，几行照看得见的地方排", () => {
    const beside = 1440 - 364;
    const rightmost = ({ chart, at }: DeskKit) =>
        Math.max(...chart.papers.map((paper) => at(paper)[0]));
    /** 行首写着的名字，和它们各写在多高 */
    const heads = (look: string) =>
        [
            ...document.querySelectorAll<HTMLElement>(
                `.atlas-tag.is-${look}:not([data-gone])`,
            ),
        ]
            .map((el) => ({
                name: el.querySelector("b")!.textContent,
                y: Number(/, (.+)px/.exec(el.style.transform)![1]),
            }))
            .sort((a, b) => a.y - b.y);

    it("信息栏打开就让出右边，关上再排回来；放大着看时不重排，回到全图才排", async () => {
        const desk = await openDesk(atlasOf(300));
        await press("2");
        const wide = rightmost(desk);
        expect(wide).toBeGreaterThan(beside);
        await desk.click(desk.at(biggest(desk)[0]));
        expect(panel()).toBeTruthy();
        expect(desk.zoom()).toBe(1);
        expect(rightmost(desk)).toBeLessThan(beside);

        await press("+");
        const [a, b] = desk.chart.isles.map(({ papers }) => papers[0]);
        const slope = () => {
            const [[ax, ay], [bx, by]] = [desk.at(a), desk.at(b)];
            return (by - ay) / (bx - ax);
        };
        const before = slope();
        await press("Escape");
        expect(panel()).toBeUndefined();
        expect(slope()).toBeCloseTo(before);
        await press("0");
        expect(slope()).not.toBeCloseTo(before);
        expect(rightmost(desk)).toBeCloseTo(wide);
    });

    it("窗口再窄，开着信息栏，行首的名字也一行一行分得开", async () => {
        const desk = await openDesk(atlasOf(1500));
        await reshape({ width: 720 });
        await press("2");
        await desk.click(desk.at(biggest(desk)[0]));
        expect(panel()).toBeTruthy();
        const rows = heads("row");
        expect(rows).toHaveLength(desk.chart.isles.length);
        for (let i = 1; i < rows.length; i++)
            expect(rows[i].y - rows[i - 1].y).toBeGreaterThan(12);
    });

    it("几行同名时看得出各属哪个大方向：上面写着，窗口太矮就跟在名字后面", async () => {
        const names = ["甲 · 推理", "甲 · 训练", "乙 · 推理", "乙 · 评测"];
        await openDesk(
            sketch({
                papers: Object.fromEntries(
                    names.map((cluster, i) => [`${i}`, { cluster, y: i }]),
                ),
            }),
        );
        await press("2");
        expect(heads("field").map(({ name }) => name)).toEqual(["甲", "乙"]);
        expect(heads("row").map(({ name }) => name)).toEqual([
            "推理",
            "训练",
            "推理",
            "评测",
        ]);
        await reshape({ height: 320 });
        expect(heads("field")).toEqual([]);
        expect(heads("row").map(({ name }) => name)).toEqual([
            "推理 · 甲",
            "训练",
            "推理 · 乙",
            "评测",
        ]);
    });

    it("拖窗口边时一步到位，不用等论文走过去", async () => {
        lively();
        const { chart, at } = await openDesk(atlasOf(57));
        await press("2");
        await pass(3000);
        const old = chart.papers.map(at);
        await reshape({ width: 1100 });
        const soon = chart.papers.map(at);
        expect(soon).not.toEqual(old);
        await pass(3000);
        expect(chart.papers.map(at)).toEqual(soon);
    });
});

it("换排列的途中一个字也不写，名字在路上就排好，到了马上写出来", async () => {
    lively();
    await openDesk(atlasOf(57));
    await pass(3000);
    expect(written().length).toBeGreaterThan(20);
    // 一帧里排不了几个，要许多帧才排得完
    const now = performance.now.bind(performance);
    let spent = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now() + spent++ / 2);
    document.querySelectorAll<HTMLElement>(".atlas-lens button")[1].click();
    await pass(16);
    let frames = 0;
    for (; document.querySelector("[data-away]"); frames++) {
        expect(written()).toEqual([]);
        await pass(16);
    }
    expect(frames).toBeGreaterThan(40);
    expect(written().length).toBeGreaterThan(5);
});

describe("指针停着", () => {
    const hover = (desk: DeskKit, [clientX, clientY]: [number, number]) =>
        desk.map.dispatchEvent(
            new PointerEvent("pointermove", { clientX, clientY }),
        );
    const shown = () =>
        [
            ...document.querySelectorAll(
                ".atlas-tag.is-paper-on:not([data-gone])",
            ),
        ].length;

    it("停一会儿才写出整个题目，路过的不写", async () => {
        const desk = await openDesk(atlasOf(57));
        const [a, b] = biggest(desk);
        hover(desk, desk.at(a));
        await pass(120);
        hover(desk, water(desk));
        await pass(600);
        expect(shown()).toBe(0);
        hover(desk, desk.at(b));
        await pass(400);
        expect(shown()).toBe(1);
        hover(desk, water(desk));
        await pass(200);
        expect(shown()).toBe(0);
    });
});

describe("焦点框", () => {
    const framed = ({ map }: DeskKit) => map.dataset.entered !== undefined;
    /** 焦点是不是用键盘移进来的，由浏览器说 */
    const enter = ({ map }: DeskKit, byKeyboard: boolean) => {
        const matches = map.matches.bind(map);
        vi.spyOn(map, "matches").mockImplementation((selector) =>
            selector === ":focus-visible" ? byKeyboard : matches(selector),
        );
        map.focus();
    };

    it("用键盘移进来、什么都没选中时，地图四周围一圈", async () => {
        const desk = await openDesk(atlasOf(18));
        expect(framed(desk)).toBe(false);
        enter(desk, true);
        expect(framed(desk)).toBe(true);
        desk.map.blur();
        expect(framed(desk)).toBe(false);
    });

    it("选中一篇就不围，那个点自己有焦点样子；退回来再围上", async () => {
        const desk = await openDesk(atlasOf(18));
        enter(desk, true);
        await press("ArrowRight");
        expect(panel()).toBeTruthy();
        expect(framed(desk)).toBe(false);
        await press("Escape");
        expect(framed(desk)).toBe(true);
    });

    it("点过地图再按键，不围", async () => {
        const desk = await openDesk(atlasOf(18));
        enter(desk, false);
        await desk.click(water(desk));
        await press("0");
        expect(framed(desk)).toBe(false);
    });
});
