// @vitest-environment jsdom
// 在星图上对论文、岛和空白能做的事：右键菜单、快捷键与信息栏里的按钮。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type Atlas } from "../api/client";
import type { Paper } from "../explore/atlas/chart";
import { loadShelf } from "../library/shelf";
import { route } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { undo } from "../stores/undo";
import { closePalette, commandSets, invoke, palette } from "../ui/commands";
import { atlasOf } from "./_atlas";
import {
    openDesk,
    pass,
    pretendScreen,
    press,
    type DeskKit,
} from "./_atlasDesk";
import { filed, group, libraryServer } from "./_librarykit";
import { snap } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const text = (el: Element | null | undefined) =>
    el?.textContent.replace(/[\u200b\s]+/g, " ").trim() ?? "";
/** 打开着的菜单，按分隔线分开 */
const menu = () =>
    [...document.querySelectorAll(".ui-menu > *")].reduce<string[][]>(
        (parts, el) => {
            if (el.matches("hr")) parts.push([]);
            else if (el.matches("[role=menuitem], [role=menuitemradio]"))
                parts.at(-1)!.push(text(el.querySelector("span")));
            return parts;
        },
        [[]],
    );
const choose = async (name: string) => {
    const el = [
        ...document.querySelectorAll<HTMLElement>("button, [role=menuitem]"),
    ].find(
        (each) =>
            text(each.querySelector("span")) === name || text(each) === name,
    );
    if (!el)
        throw new Error(
            `没有「${name}」，菜单里是 ${menu().flat().join("、")}`,
        );
    el.click();
    await pass(100);
};
const panel = () => text(document.querySelector(".atlas-panel h2"));

/** 论文库里就是图上那几篇实心点；都还没有归类 */
async function open(atlas: Atlas = atlasOf(57)) {
    const ids = Object.values(atlas.papers).flatMap(({ task_id, ...card }) =>
        task_id ? [{ task_id, card }] : [],
    );
    vi.spyOn(api, "tasks").mockResolvedValue(
        ids.map(({ task_id, card }) =>
            snap(task_id, {
                published_rev: 1,
                title: card.title,
                arxiv_id: card.arxiv_id,
            }),
        ),
    );
    vi.spyOn(api, "savedPapers").mockResolvedValue({ papers: [] });
    const library = libraryServer({
        groups: [group("推理", "推理"), group("后训练", "后训练", 45)],
        papers: Object.fromEntries(
            ids.map(({ task_id }) => [task_id, filed(null)]),
        ),
    });
    await taskStore.refresh();
    await loadShelf();
    return { ...(await openDesk(atlas)), library };
}
const rightClick = async (desk: DeskKit, [x, y]: readonly [number, number]) => {
    desk.map.dispatchEvent(
        new MouseEvent("contextmenu", {
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
        }),
    );
    await pass(100);
};
/** 从别处带着论文键、岛或空白的编号过来 */
const visit = async (focus: string) => {
    window.location.hash = `#/atlas?focus=${encodeURIComponent(focus)}`;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await pass();
};
/** 露在外面的这一种论文 */
const some = ({ chart, bare }: DeskKit, kind: Paper["kind"], skip = 0) =>
    chart.papers.filter((paper) => paper.kind === kind && bare(paper))[skip];

beforeEach(() => {
    pretendScreen();
    HTMLElement.prototype.showPopover ??= () => {};
    HTMLElement.prototype.hidePopover ??= () => {};
});
afterEach(async () => {
    document.body.dispatchEvent(new Event("pointerdown"));
    toast.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("右键", () => {
    it("库里的论文：能打开、归类和提问，也能加进多选", async () => {
        const desk = await open();
        await rightClick(desk, desk.at(some(desk, "library")));
        expect(menu()).toEqual([
            ["打开", "速览", "就这篇提问"],
            ["稍后读", "标为已读"],
            ["移到分组…", "复制链接"],
            ["加入多选"],
        ]);
    });

    it("还没收入的论文：不能归类，能翻译并收入", async () => {
        const desk = await open();
        await rightClick(desk, desk.at(some(desk, "cited")));
        const all = menu().flat();
        expect(all).toContain("翻译并收入");
        expect(all).toContain("稍后读");
        expect(all).not.toContain("移到分组…");
        // 打开就是速览，不必写两遍
        expect(all).not.toContain("打开");
    });

    it("点在多选里的一篇上，说的是整批；点在外面，只说那一篇", async () => {
        const desk = await open();
        const [a, b] = [some(desk, "library"), some(desk, "library", 1)];
        await desk.click(desk.at(a));
        await desk.click(desk.at(b), { metaKey: true });
        await rightClick(desk, desk.at(b));
        expect(menu()[0]).toEqual(["对比这 2 篇", "就这 2 篇提问"]);
        expect(menu().at(-1)).toEqual(["移出多选"]);
        await rightClick(desk, desk.at(some(desk, "candidate")));
        expect(menu()[0]).toContain("就这篇提问");
        expect(menu().at(-1)).toEqual(["加入多选"]);
    });

    it("空白处：看全图，换排列方式", async () => {
        const desk = await open();
        await rightClick(desk, [30, 90]);
        expect(menu().flat()).toEqual([
            "看全图",
            "按相似排列",
            "按时间排列",
            "按引用排列",
        ]);
        await choose("按时间排列");
        await pass(500);
        expect(document.querySelectorAll(".atlas-tag.is-row").length).toBe(
            desk.chart.isles.length,
        );
    });
});

describe("移到分组", () => {
    it("圈了一批，只移其中已入库的，能撤销", async () => {
        const desk = await open();
        const own = some(desk, "library");
        await desk.click(desk.at(own));
        for (const skip of [0, 1])
            await desk.click(desk.at(some(desk, "cited", skip)), {
                metaKey: true,
            });
        await choose("移到分组");
        await choose("推理");
        const id = own.card.task_id;
        const { papers } = desk.library.data;
        expect(papers[id].group_id).toBe("推理");
        expect(desk.library.edits).toEqual([
            { action: "move", task_ids: [id], group_id: "推理" },
        ]);
        await undo();
        expect(papers[id].group_id).toBeNull();
    });

    it("按 G 直接挑分组；选中的都没有入库时，G 什么也不做", async () => {
        const desk = await open();
        await desk.click(desk.at(some(desk, "cited")));
        await press("g");
        expect(palette()).toBeUndefined();
        await desk.click(desk.at(some(desk, "library")));
        await press("g");
        const groups = (await palette()?.at?.children?.()) ?? [];
        expect(groups.map(({ label }) => label)).toEqual(
            expect.arrayContaining(["推理", "后训练"]),
        );
        closePalette();
    });
});

describe("图例里的空白", () => {
    const legend = () => document.querySelector<HTMLElement>(".atlas-legend")!;
    const next = async () => {
        const buttons = legend().querySelectorAll("button");
        buttons[buttons.length - 1].click();
        await pass();
        return text(buttons[buttons.length - 1]);
    };

    it("点一下看一处，看完从头来；正按时间排着就先换回相似", async () => {
        const desk = await open();
        const { gaps } = desk.chart;
        await press("2");
        expect(document.querySelector(".atlas-tag.is-gap")).toBeNull();
        for (const [i, gap] of [...gaps, gaps[0]].entries()) {
            expect(await next()).toContain(
                `${(i % gaps.length) + 1}/${gaps.length}`,
            );
            expect(panel()).toBe(gap.title);
            expect(route()).toMatchObject({ focus: gap.id });
            expect(document.querySelector(".atlas-tag.is-gap")).toBeTruthy();
        }
    });

    it("列表里没有远近和大小可说；点空白不离开列表，那一行滚到看得见的地方", async () => {
        const { chart } = await open();
        expect(text(legend())).toContain("越近越像，不表示引用");
        await press("L");
        expect(text(legend())).not.toContain("越近越像");
        const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
        await next();
        expect(panel()).toBe(chart.gaps[0].title);
        expect(document.querySelector(".atlas-outline")).toBeTruthy();
        const [row] = scrolled.mock.contexts as Element[];
        expect(text(row)).toContain(chart.gaps[0].title);
    });
});

describe("提问", () => {
    it("对比几篇时，把它们都带过去", async () => {
        const desk = await open();
        const [a, b] = [some(desk, "library"), some(desk, "library", 1)];
        await desk.click(desk.at(a));
        await desk.click(desk.at(b), { metaKey: true });
        await choose("对比");
        const now = route();
        expect(now).toMatchObject({ page: "ask", scope: [a.key, b.key] });
        expect(now.page === "ask" && now.question).toBeTruthy();
    });

    it("一次带不了那么多时，留下最有代表性的，并说明", async () => {
        const desk = await open(atlasOf(80));
        const isle = desk.chart.isles.find(({ papers }) => papers.length > 14)!;
        await visit(isle.id);
        invoke(
            commandSets()
                .flatMap(({ commands }) => commands)
                .find(({ label }) => label === "选中这里的全部论文")!,
        );
        await pass();
        await choose("提问");
        const now = route();
        expect(now.page === "ask" && now.scope).toEqual(
            isle.papers.slice(0, 12).map(({ key }) => key),
        );
        expect(toast.toasts().at(-1)?.text).toContain("12 篇");
    });

    it("点问号打开这处空白，带着写好的问题和两边的论文去提问", async () => {
        const desk = await open();
        const [gap] = desk.chart.gaps;
        await visit(gap.id);
        expect(panel()).toBe(gap.title);
        await choose("去提问");
        expect(route()).toMatchObject({
            page: "ask",
            question: gap.question,
            scope: gap.papers.map(({ key }) => key),
        });
    });
});
