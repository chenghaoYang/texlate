// @vitest-environment jsdom
// 没有故事的一期：从书架上升几篇做大卡。排定以后眼前的不动，拿掉的有别的补上。
import { describe, expect, it, vi } from "vitest";
import { api, type Edition, type PaperCard, type Shelf } from "../api/client";
import { leadsOf, standing, without } from "../explore/today/leads";
import { closePeek, peek } from "../explore/papers";
import { card } from "./_papers";
import {
    $,
    button,
    edition,
    idle,
    mountToday,
    Press,
    running,
    texts,
} from "./_todaykit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const shelf = (kind: Shelf["kind"], ...papers: string[]): Shelf => ({
    id: kind,
    kind,
    title: kind,
    note: "",
    papers,
});
/** 一期没有故事的，hues 是各篇的颜色 */
const bare = (
    shelves: Shelf[],
    hues: Record<string, number> = {},
): Edition => ({
    ...edition(1),
    stories: [],
    shelves,
    papers: Object.fromEntries(
        shelves
            .flatMap(({ papers }) => papers)
            .map((key) => [
                key,
                card(key, {
                    art: { motif: "field", hue: hues[key] ?? 255, seed: 1 },
                    reasons: [
                        {
                            kind: "fresh",
                            text: `因为${key}`,
                            papers: [],
                            quote: "",
                        },
                    ],
                }),
            ]),
    ),
});
const keys = (leads: ReturnType<typeof leadsOf>) =>
    leads.map(({ paper }) => paper.key);

describe("挑哪几篇", () => {
    it("每排各取一篇，理由实在的那排在前，最多三张", () => {
        const issue = bare([
            shelf("bridge", "桥"),
            shelf("similar", "近"),
            shelf("fresh", "新"),
            shelf("trending", "热"),
            shelf("cocited", "引"),
        ]);
        expect(keys(leadsOf(issue))).toEqual(["引", "热", "新"]);
    });

    it("挨着的几张尽量不同颜色，但不为此往后挑得太远", () => {
        const shelves = [
            shelf("trending", "热一"),
            shelf("fresh", "新一", "新二", "新三", "新四"),
        ];
        expect(keys(leadsOf(bare(shelves, { 新三: 45 })))).toEqual([
            "热一",
            "新三",
        ]);
        expect(keys(leadsOf(bare(shelves, { 新四: 45 })))).toEqual([
            "热一",
            "新一",
        ]);
    });

    it("读者拿掉一张，同一排里补一张；撤销时原来那张回来", () => {
        const issue = bare([
            shelf("fresh", "一", "二"),
            shelf("trending", "三"),
        ]);
        const leads = leadsOf(issue);
        const hidden = new Set(["一"]);
        const gone = ({ key }: PaperCard) => hidden.has(key);
        expect(keys(standing(leads, issue, gone))).toEqual(["三", "二"]);
        hidden.add("二");
        expect(keys(standing(leads, issue, gone))).toEqual(["三"]);
        hidden.clear();
        expect(keys(standing(leads, issue, gone))).toEqual(["三", "一"]);
    });

    it("做成大卡的不再摆上书架", () => {
        const issue = bare([shelf("fresh", "一", "二")]);
        expect(without(issue, leadsOf(issue)).shelves[0].papers).toEqual([
            "二",
        ]);
        expect(without(issue, [])).toBe(issue);
    });
});

describe("在今日页上", () => {
    const open = async (first: Edition) => {
        const desk = new Press();
        desk.file(first);
        desk.job = running;
        vi.useFakeTimers();
        vi.spyOn(api, "today").mockImplementation(() =>
            Promise.resolve(desk.state()),
        );
        mountToday();
        await vi.advanceTimersByTimeAsync(10);
        return desk;
    };
    const covers = () => texts(".story h2");

    it("大卡写着推荐的理由，点开是速览", async () => {
        await open(bare([shelf("fresh", "一", "二")]));
        expect(covers()).toEqual(["一"]);
        expect($(".story")?.textContent).toContain("因为一");
        expect(texts(".today-shelf .paper-lockup-open")).toEqual(["二"]);
        button("一")!.click();
        await vi.advanceTimersByTimeAsync(10);
        expect(peek()?.paper.key).toBe("一");
        closePeek();
    });

    it("后来的书架多了一排，眼前的大卡不动", async () => {
        const desk = await open(bare([shelf("fresh", "一", "二")]));
        const [before] = document.querySelectorAll(".story");
        desk.file(bare([shelf("trending", "热"), shelf("fresh", "二", "一")]));
        desk.job = idle;
        await vi.advanceTimersByTimeAsync(5000);
        button("书架有新论文")?.click();
        await vi.advanceTimersByTimeAsync(10);
        expect(covers()).toEqual(["一"]);
        expect(document.querySelector(".story")).toBe(before);
        expect(texts(".today-shelf .paper-lockup-open")).toEqual(["热", "二"]);
    });

    it("结尾说今天就这些，请人放进自己的论文", async () => {
        await open(bare([shelf("fresh", "一")]));
        expect(texts(".today-end h2")).toEqual(["今天先到这里"]);
        expect(button("翻译一篇论文")).toBeDefined();
    });
});
