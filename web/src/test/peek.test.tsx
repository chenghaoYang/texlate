// @vitest-environment jsdom
// 论文速览：打开时放什么、没有的不占位置、哪个键做什么。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type AxOverview,
    type InsightState,
    type PaperCard,
    type PaperDetail,
    type PaperFigures,
    type Reason,
    type TaskSnapshot,
} from "../api/client";
import PaperName from "../blocks/PaperName";
import { choice } from "../explore/charts/chart";
import {
    closePeek,
    isSaved,
    peek,
    peekPaper,
    type Step,
} from "../explore/papers";
import { claimOf, gistOf } from "../paper/gist";
import { keyNumbers, setSide } from "../paper/glance";
import PeekHost from "../paper/PeekHost";
import { frameOf } from "../paper/peekFrame";
import { published } from "../paper/strings";
import { navigate, resetRouterForTest, route } from "../router";
import { taskStore } from "../stores/tasks";
import { card } from "./_papers";
import { mountToBody } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const $ = <T extends HTMLElement = HTMLElement>(css: string) =>
    document.body.querySelector<T>(css);
const text = (css: string) => $(css)?.textContent?.trim();
const press = (
    key: string,
    { type = "keydown", on = document.body, ...init }: KeyInit = {},
) =>
    on.dispatchEvent(
        new KeyboardEvent(type, {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
        }),
    );
type KeyInit = KeyboardEventInit & {
    type?: "keydown" | "keyup";
    on?: HTMLElement;
};

/** 库里的一篇，两面的首页都在 */
const own = (over: Partial<PaperCard> = {}) =>
    card("task:1", {
        task_id: "1",
        title: "Attention Is All You Need",
        title_zh: "注意力就是你所需要的一切",
        image: "/cover?rev=1",
        ...over,
    });

const stats = (...items: { value: string; found?: boolean }[]): InsightState =>
    ({
        reading: {
            sections: [
                {
                    name: "numbers",
                    blocks: [
                        {
                            type: "stats",
                            omitted: 0,
                            items: items.map(({ value, found = true }) => ({
                                value,
                                unit: "",
                                label: `指标${value}`,
                                note: "",
                                cite: { found },
                            })),
                        },
                    ],
                },
            ],
        },
    }) as unknown as InsightState;

/** 后端有什么；没写的就是取不到 */
interface Backend {
    /** 有哪几面的首页 */
    sides?: string[];
    insight?: InsightState;
    figures?: PaperFigures["figures"];
    detail?: Promise<PaperDetail>;
}
function serve({ sides = [], insight, figures, detail }: Backend = {}) {
    const gone = () => Promise.reject(new Error("没有样例"));
    vi.spyOn(api, "paperDetail").mockImplementation(() => detail ?? gone());
    vi.spyOn(api, "savedPapers").mockResolvedValue({ papers: [] });
    vi.spyOn(api, "getInsight").mockImplementation(() =>
        insight ? Promise.resolve(insight) : gone(),
    );
    vi.spyOn(api, "figures").mockImplementation(() =>
        figures ? Promise.resolve({ figures } as PaperFigures) : gone(),
    );
    vi.spyOn(api, "snapshot").mockResolvedValue({
        artifacts: Object.fromEntries(
            sides.map((side) => [`${side}_pdf`, true]),
        ),
    } as unknown as TaskSnapshot);
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
        return sides.some((side) => this.srcset.includes(`side=${side}`))
            ? Promise.resolve()
            : gone();
    };
}
/** 打开一篇的速览，等内容出来。space 是按下空格打开的，还没松手 */
async function open(paper: PaperCard, step?: Step, space = false) {
    mountToBody(() => <PeekHost />);
    if (space) press(" ");
    peekPaper(paper, undefined, step);
    await vi.waitFor(() => expect($(".peek")).not.toBeNull());
}
const pageImage = () =>
    $<HTMLImageElement>(".peek-piece > img")?.srcset.match(/side=(\w+)/)?.[1];

beforeEach(() => {
    window.location.hash = "#/discover";
    resetRouterForTest();
    setSide("zh");
});
afterEach(() => {
    closePeek();
    vi.restoreAllMocks();
});

describe("首页", () => {
    it("先给译文，换成原文后，下一篇也先给原文", async () => {
        serve({ sides: ["zh", "en"] });
        await open(own(), () => ({ paper: own({ key: "task:2" }) }));
        expect(pageImage()).toBe("zh");
        const original = [...document.querySelectorAll("[role=radio]")].find(
            (el) => el.textContent === "原文",
        ) as HTMLElement;
        original.click();
        await vi.waitFor(() => expect(pageImage()).toBe("en"));
        press("ArrowRight");
        await vi.waitFor(() => expect(peek()?.paper.key).toBe("task:2"));
        await vi.waitFor(() => expect(pageImage()).toBe("en"));
    });

    it("只有原文时直接放原文，不出现切换", async () => {
        serve({ sides: ["en"] });
        await open(own());
        expect(pageImage()).toBe("en");
        expect($(".peek-sides")).toBeNull();
    });

    it("首页还没取到时先放剪纸封面，到了再换上", async () => {
        serve({ sides: ["zh"] });
        let arrive = () => {};
        HTMLImageElement.prototype.decode = () =>
            new Promise((resolve) => (arrive = resolve));
        await open(own());
        expect($(".peek-piece .paper-face")).not.toBeNull();
        expect(pageImage()).toBeUndefined();
        arrive();
        await vi.waitFor(() => expect(pageImage()).toBe("zh"));
        expect($(".peek-piece .paper-face")).toBeNull();
    });

    it("没收进论文库的放剪纸封面，主按钮是翻译", async () => {
        serve();
        await open(card("arxiv:2501.1", { arxiv_id: "2501.1" }));
        expect($(".peek-piece .paper-face")).not.toBeNull();
        expect(text(".peek footer .solid")).toBe("翻译");
        expect(api.snapshot).not.toHaveBeenCalled();
    });
});

describe("写在旁边的", () => {
    it("题目、作者与年月、一句话贡献、数字、动作依次排下来", async () => {
        serve({ insight: stats({ value: "28.4" }, { value: "41.8" }) });
        await open(
            own({
                authors: ["甲", "乙", "丙", "丁"],
                published: "2017-06-12",
                summary: "只用注意力就能做翻译。",
            }),
        );
        const order = [
            "h2",
            ".peek-original",
            ".peek-by",
            ".peek-lead",
            ".peek-numbers",
            "footer",
        ].map((css) => $(`.peek ${css}`)!);
        for (const [i, el] of order.slice(1).entries())
            expect(
                order[i].compareDocumentPosition(el) &
                    Node.DOCUMENT_POSITION_FOLLOWING,
            ).toBeTruthy();
        expect(text(".peek-by")).toBe("甲、乙等2017年6月");
        expect(text(".peek-lead")).toBe("只用注意力就能做翻译。");
        expect(
            [...document.querySelectorAll(".peek footer button")].map((el) =>
                el.textContent?.trim(),
            ),
        ).toEqual(["打开", "稍后读", "提问"]);
    });

    it("没有精读、没有图、没有作者时，各自的位置都不留", async () => {
        serve();
        await open(own());
        for (const css of ["by", "lead", "numbers", "why", "figures", "rest"])
            expect($(`.peek-${css}`)).toBeNull();
    });

    it("对得上原文的数字有两个以上才摆，最多四个", () => {
        const values = (state: InsightState) =>
            keyNumbers(state).map(({ value }) => value);
        expect(
            values(stats({ value: "1" }, { value: "2", found: false })),
        ).toEqual([]);
        expect(values(stats({ value: "1" }, { value: "2" }))).toEqual([
            "1",
            "2",
        ]);
        expect(
            values(
                stats(...["1", "2", "3", "4", "5"].map((value) => ({ value }))),
            ),
        ).toHaveLength(4);
    });

    it("精读写了一句话就用它，没写就取摘要的第一句，后面的接着写", () => {
        const abstract = "我们提出一种方法。它更快。";
        expect(gistOf(card("甲", { summary: "更快。", abstract }))).toEqual({
            lead: "更快。",
            rest: abstract,
        });
        expect(gistOf(card("甲", { abstract }))).toEqual({
            lead: "我们提出一种方法。",
            rest: "它更快。",
        });
        const long = `${"很长的概括".repeat(20)}。后半句。`;
        expect(gistOf(card("甲", { summary: long, abstract })).rest).toBe(
            "后半句。",
        );
        expect(claimOf("")).toEqual({ line: "", rest: "" });
    });

    it("摘要先讲背景时，取说自己做了什么的那句，全文仍接着写", () => {
        const zh = "大模型很慢。我们提出一种新方法。它更快。";
        expect(claimOf(zh)).toEqual({ line: "我们提出一种新方法。", rest: zh });
        const en = "Models by Li et al. are slow. We propose a new one.";
        expect(claimOf(en).line).toBe("We propose a new one.");
        expect(claimOf("模型很慢。原因不明。")).toEqual({
            line: "模型很慢。",
            rest: "原因不明。",
        });
    });

    it("只知道年份时写年份，日期写到月", () => {
        expect(published("2017-06-12")).toBe("2017年6月");
        expect(published("2017")).toBe("2017");
        expect(published("")).toBe("");
    });
});

describe("库外的一篇", () => {
    const outside = (over: Partial<PaperCard> = {}) =>
        card("arxiv:2305.20050", {
            arxiv_id: "2305.20050",
            title: "Lets verify step by step",
            ...over,
        });
    const reason: Reason = {
        kind: "cocited",
        text: "《注意力就是你所需要的一切》引用了它",
        papers: ["task:1"],
        quote: "",
    };
    const told = (over: Partial<PaperCard> = {}, note = ""): PaperDetail => ({
        paper: outside({
            title: "Let's Verify Step by Step",
            title_zh: "让我们逐步验证",
            abstract: "我们比较两种监督方式。逐步的更可靠。",
            authors: ["Hunter Lightman"],
            reasons: [reason],
            ...over,
        }),
        related: [{ paper: own(), reason }],
        links: {},
        note,
    });
    /** 过了速览愿意等的时间才到 */
    const late = () =>
        new Promise<PaperDetail>((done) => setTimeout(done, 500, told()));

    it("只有题目时，摘要再晚也补上，题目换成正式写法", async () => {
        const detail = late();
        serve({ detail });
        await open(outside());
        expect(text(".peek h2")).toBe("Lets verify step by step");
        expect($(".peek-lead")).toBeNull();
        await detail;
        await vi.waitFor(() =>
            expect(text(".peek-lead")).toBe("我们比较两种监督方式。"),
        );
        expect(text(".peek h2")).toBe("让我们逐步验证");
        expect(text(".peek-original")).toBe("Let's Verify Step by Step");
        expect(text(".peek-by")).toContain("Hunter Lightman");
        $(".peek-why button")!.click();
        await vi.waitFor(() =>
            expect(text(".paper-why-papers")).toContain(
                "注意力就是你所需要的一切",
            ),
        );
        // 对话框外面的按不动，所以列出的论文也在速览的面板里
        expect($(".peek-sheet .paper-why-papers")).not.toBeNull();
        press("ArrowDown", { on: $(".paper-why-papers button")! });
        expect(text(".peek h2")).toBe("让我们逐步验证");
    });

    it("已经有字可读的，晚到的不推着它走", async () => {
        const detail = late();
        serve({ detail });
        await open(outside({ summary: "逐步监督更可靠。" }));
        await detail;
        await new Promise((done) => setTimeout(done, 20));
        expect($(".peek-original")).toBeNull();
        expect(text(".peek-lead")).toBe("逐步监督更可靠。");
    });

    it("摘要没取到时说明原因", async () => {
        const note = "现在连不上网，作者和摘要要等联网以后才能取来。";
        serve({ detail: Promise.resolve(told({ abstract: "" }, note)) });
        await open(outside());
        expect(text(".peek-more .ui-note")).toBe(note);
        expect($(".peek-lead")).toBeNull();
    });

    it("手上是英文摘要、取来中文的，换成中文", async () => {
        serve({ detail: Promise.resolve(told()) });
        await open(outside({ abstract: "We compare two kinds of feedback." }));
        expect(text(".peek-lead")).toBe("我们比较两种监督方式。");
        expect(text(".peek-rest")).toBe("逐步的更可靠。");
    });
});

describe("alphaXiv 上有的", () => {
    const outside = (over: Partial<PaperCard> = {}) =>
        card("arxiv:2305.20050", {
            arxiv_id: "2305.20050",
            summary: "逐步监督更可靠。",
            ...over,
        });
    /** 导读里写了这几条，没有写结果 */
    const guided = (...points: string[]) =>
        vi.spyOn(api, "discoverOverview").mockResolvedValue({
            available: true,
            summary: { originalProblem: points, solution: points, results: [] },
        } as unknown as AxOverview);
    const guide = () => text(".peek-guide");

    it("导读接在最后，没有写的那段不列，末尾注明出处", async () => {
        serve();
        guided("只看最后答案的监督太粗。");
        await open(outside());
        await vi.waitFor(() => expect(guide()).toBeDefined());
        const heads = [...document.querySelectorAll(".peek-guide h3")];
        expect(heads.map((el) => el.textContent)).toEqual([
            "解决什么问题",
            "怎么做",
        ]);
        expect(guide()).toMatch(/导读来自alphaXiv$/);
    });

    it("没有中文导读时先说下面是英文的，读屏也按英文念", async () => {
        serve();
        guided("Outcome supervision is too coarse.");
        await open(outside());
        await vi.waitFor(() => expect(guide()).toBeDefined());
        expect(guide()).toMatch(/^alphaXiv上还没有中文导读，下面是英文的。/);
        expect(guide()).not.toContain("导读来自");
        expect($(".peek-guide ul")?.lang).toBe("en");
    });

    it.each([
        ["一段写成了一个字符串", { originalProblem: "监督太粗。" }],
        ["列表里有不是文字的", { solution: [null, { text: "一条" }] }],
        ["整份是空的", null],
        ["整份是一句话", "监督太粗。"],
    ])("导读的样子变了（%s）时不显示导读，速览照常", async (_, summary) => {
        serve();
        const asked = vi.spyOn(api, "discoverOverview").mockResolvedValue({
            available: true,
            summary,
        } as unknown as AxOverview);
        await open(outside());
        await vi.waitFor(() => expect(asked).toHaveBeenCalled());
        await new Promise((done) => setTimeout(done, 20));
        expect($(".peek-guide")).toBeNull();
        expect(text(".peek-lead")).toBe("逐步监督更可靠。");
    });

    it("点所属的方向，去看这个方向的榜单", async () => {
        serve();
        await open(outside({ topics: ["reasoning"] }));
        $(".peek-topics button")!.click();
        expect(route()).toMatchObject({ page: "charts" });
        expect(choice().topics).toEqual(["reasoning"]);
        expect(peek()).toBeUndefined();
    });

    it("只在那里发布的只能去原页看，不能保存和提问", async () => {
        serve();
        const overview = guided("它不该被取来。");
        const go = vi.spyOn(window, "open").mockReturnValue(null);
        await open(card("alphaxiv:some-post", { summary: "一篇博客。" }));
        const keys = [...document.querySelectorAll(".peek footer button")];
        expect(keys.map((el) => el.textContent?.trim())).toEqual([
            "在alphaXiv上看",
        ]);
        press("Enter");
        expect(go).toHaveBeenCalledWith(
            "https://www.alphaxiv.org/abs/some-post",
            "_blank",
            "noopener",
        );
        expect(api.paperDetail).not.toHaveBeenCalled();
        expect(overview).not.toHaveBeenCalled();
    });
});

describe("按键", () => {
    it("方向键在来源列表里换篇，来源说没有下一篇就留在原处", async () => {
        serve();
        const step = vi.fn((key: string) =>
            key === "ArrowDown" ? { paper: card("乙") } : undefined,
        );
        await open(card("甲"), step);
        press("ArrowDown");
        expect(peek()?.paper.key).toBe("乙");
        press("ArrowUp");
        expect(peek()?.paper.key).toBe("乙");
        expect(step).toHaveBeenCalledTimes(2);
        await vi.waitFor(() => expect(text(".peek h2")).toBe("乙"));
    });

    it("轻点空格留着，再按一次收起", async () => {
        serve();
        await open(card("甲"), undefined, true);
        press(" ", { type: "keyup" });
        expect(peek()).toBeDefined();
        press(" ");
        await vi.waitFor(() => expect(peek()).toBeUndefined());
    });

    it("按住空格看一眼，松手就收起", async () => {
        serve();
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        await open(card("甲"), undefined, true);
        press(" ", { repeat: true });
        expect(peek()).toBeDefined();
        now.mockReturnValue(1400);
        press(" ", { type: "keyup" });
        await vi.waitFor(() => expect(peek()).toBeUndefined());
    });

    it("用鼠标打开以后，在里面的键上按空格只是按下那个键", async () => {
        serve();
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        await open(own());
        now.mockReturnValue(2000);
        const save = $(".peek footer [aria-pressed]")!;
        press(" ", { on: save });
        press(" ", { on: save, type: "keyup" });
        await new Promise((done) => setTimeout(done, 20));
        expect(peek()).toBeDefined();
    });

    it("带着修饰键的不归速览管", async () => {
        serve();
        const step = vi.fn(() => ({ paper: card("乙") }));
        await open(own(), step);
        press("ArrowLeft", { metaKey: true });
        press("ArrowRight", { shiftKey: true });
        press("Enter", { altKey: true });
        expect(step).not.toHaveBeenCalled();
        expect(peek()?.paper.key).toBe("task:1");
    });

    it("打开速览的那一下回车还按着时，不接着打开论文", async () => {
        serve();
        await open(own());
        press("Enter", { repeat: true });
        expect(peek()).toBeDefined();
        expect(route().page).toBe("discover");
    });

    it.each(["Enter", " "])(
        "在论文名上按「%s」打开速览，这一下不再算在速览头上",
        async (key) => {
            serve();
            const paper = card("arxiv:2501.1", { arxiv_id: "2501.1" });
            mountToBody(() => (
                <>
                    <PeekHost />
                    <PaperName paper={paper} label="甲" />
                </>
            ));
            press(key, { on: $("[role=link]")! });
            expect(peek()?.paper).toBe(paper);
            expect(route().page).toBe("discover");
        },
    );

    it("回车打开论文，S 加入稍后读", async () => {
        serve();
        const feedback = vi
            .spyOn(api, "feedback")
            .mockResolvedValue({ papers: [own({ saved: true })] });
        await open(own());
        press("s");
        await vi.waitFor(() => expect(feedback).toHaveBeenCalled());
        expect(isSaved(own())).toBe(true);
        expect(text(".peek footer [aria-pressed]")).toBe("已保存");
        press("Enter");
        expect(peek()).toBeUndefined();
        expect(route()).toMatchObject({ page: "reader", taskId: "1" });
    });

    it("焦点在别的键上时，回车按的是那个键", async () => {
        serve();
        await open(own());
        const ask = document.querySelectorAll<HTMLElement>(
            ".peek footer button",
        )[2];
        press("Enter", { on: ask });
        expect(peek()).toBeDefined();
        ask.click();
        expect(route()).toMatchObject({ page: "ask", scope: ["task:1"] });
    });

    it("方向键在译文与原文之间切换时不换篇", async () => {
        serve({ sides: ["zh", "en"] });
        const step = vi.fn(() => undefined);
        await open(own(), step);
        await vi.waitFor(() => expect($("[role=radiogroup]")).not.toBeNull());
        press("ArrowRight", { on: $("[role=radiogroup] [role=radio]")! });
        expect(step).not.toHaveBeenCalled();
    });
});

describe("底下的页面换了", () => {
    it("速览跟着收起；在星图里换篇时地址也变，不算", async () => {
        serve();
        navigate({ page: "atlas" });
        await open(own());
        navigate({ page: "atlas", focus: "task:1" }, { replace: true });
        expect(peek()).toBeDefined();
        navigate({ page: "charts" });
        expect(peek()).toBeUndefined();
        await vi.waitFor(() => expect($(".peek")).toBeNull());
    });
});

describe("速览自己出了错", () => {
    it("收起它并说一声，下次照样打得开", async () => {
        serve();
        const told = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(taskStore, "taskByArxiv").mockImplementationOnce(() => {
            throw new Error("坏了");
        });
        mountToBody(() => (
            <>
                <main>整个窗口</main>
                <PeekHost />
            </>
        ));
        peekPaper(card("arxiv:2501.1", { arxiv_id: "2501.1" }));
        await vi.waitFor(() => expect(told).toHaveBeenCalled());
        await vi.waitFor(() => expect(peek()).toBeUndefined());
        expect(text("main")).toBe("整个窗口");
        peekPaper(own());
        await vi.waitFor(() => expect($(".peek")).not.toBeNull());
    });
});

describe("多大", () => {
    it("不超过窗口的 82% 高，宽窄都放得进窗口", () => {
        for (const [width, height] of [
            [1440, 900],
            [1920, 1200],
            [1100, 640],
            [860, 700],
            [820, 700],
            [720, 480],
        ]) {
            const frame = frameOf({ width, height });
            expect(frame.height).toBeLessThanOrEqual(height * 0.82);
            expect(frame.width).toBeLessThanOrEqual(width - 48);
        }
        expect(frameOf({ width: 1440, height: 900 }).width).toBeCloseTo(
            1039,
            0,
        );
    });

    it("窄于 860 时上图下文，图不超过面板的 45%", () => {
        expect(frameOf({ width: 860, height: 800 }).tall).toBe(false);
        const frame = frameOf({ width: 859, height: 800 });
        expect(frame.tall).toBe(true);
        expect(frame.stage).toBeLessThanOrEqual(frame.height * 0.45);
    });
});
