// @vitest-environment jsdom
// 单篇精读：开始、写作途中、停下与没写成、旧版换新版、结论的排法、目录、追问。
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BarsBlock, TaskSnapshot } from "../api/client";
import { s as asking } from "../explore/ask/strings";
import { columnOpen, setColumnOpen, setSpot, spot } from "../insight/column";
import { draftOf } from "../insight/draft";
import Insight from "../insight/Insight";
import InsightPanel from "../insight/InsightPanel";
import { createReading } from "../insight/reading";
import { s } from "../insight/strings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { canUndo, redo, undo } from "../stores/undo";
import { tidySpaces } from "../text/typeset";
import { snap } from "./fakes";
import { mountToBody, unmountLast } from "./helpers";
import {
    cite,
    ID,
    installAssistants,
    prose,
    reading,
    seconds,
    section,
    serveInsight,
    turn,
    writing,
} from "./_insightkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
Element.prototype.scrollIntoView ??= () => {};

const words = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", "").replace(/\s+/g, " ").trim(),
    );
const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
    );
const field = () => document.querySelector("textarea")!;
const type = (text: string) => {
    field().focus();
    field().value = text;
    field().dispatchEvent(new InputEvent("input", { bubbles: true }));
};
const press = (key: string, over: KeyboardEventInit = {}) =>
    field().dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...over,
        }),
    );
/** 时间往前走；写作和回答途中界面每秒取一次 */
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

async function open(height?: number) {
    const view = mountToBody(() => {
        const reading = createReading(ID);
        return <Insight reading={reading} onCite={() => {}} />;
    });
    if (height !== undefined) {
        view.className = "insight-view";
        vi.spyOn(view, "clientHeight", "get").mockReturnValue(height);
    }
    await pass();
}

beforeEach(() => {
    vi.useFakeTimers();
    toast.clear();
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    draftOf(ID).setText("");
    draftOf(ID).setItem(undefined);
});

describe("开始与写作途中", () => {
    it("还没有精读时说明会得到什么，点了才开始", async () => {
        const server = serveInsight();
        await open();
        expect(document.body.textContent).toContain(s.emptyTitle);
        expect(server.send).not.toHaveBeenCalled();
        button(s.start)!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "analyze",
            question: "",
        });
        expect(words("[role=status]")).toEqual([
            s.readingPages("Claude Code", 12),
        ]);
    });

    it.each(["pending", "failed", "missing", "newer"] as const)(
        "写不了时说明原因，不给写不成的按钮：%s",
        async (source) => {
            serveInsight({ source });
            await open();
            expect(document.body.textContent).toContain(
                tidySpaces(s.unready[source].text),
            );
            expect(document.querySelectorAll("button, textarea")).toHaveLength(
                0,
            );
        },
    );

    it("翻译一完成，眼前就换成可以开始", async () => {
        const [status, setStatus] =
            createSignal<TaskSnapshot["status"]>("translating");
        vi.spyOn(taskStore, "task").mockImplementation((id) =>
            snap(id, { status: status() }),
        );
        const server = serveInsight({ source: "pending" });
        await open();
        expect(button(s.start)).toBeUndefined();
        server.state.source = "ready";
        setStatus("done");
        await pass();
        expect(button(s.start)).toBeTruthy();
    });

    it("写好一段显示一段，已经在眼前的不重画，写完就不再去取", async () => {
        const server = serveInsight({ draft: writing() });
        await open();
        const draft = server.state.draft!;
        draft.sections.push(section("claim", prose("又快又准。")));
        Object.assign(draft, { stage: "writing", writing: "method" });
        await pass(1000);
        const first = document.querySelector(".insight-verdict");
        expect(words(".insight-verdict")).toEqual(["又快又准"]);
        expect(words("[role=status]")).toEqual([s.writing(s.method)]);

        server.state.reading = reading({
            sections: [
                ...draft.sections,
                section("method", prose("分两步做。")),
            ],
        });
        server.state.draft = null;
        await pass(1000);
        expect(document.querySelector(".insight-verdict")).toBe(first);
        expect(words(".insight-section h2")).toEqual(["又快又准", s.method]);
        expect(words("[role=status]")).toEqual([]);
        server.load.mockClear();
        await pass(5000);
        expect(server.load).not.toHaveBeenCalled();
    });

    it("等得久了显示用时和已经想了多少，可以停下", async () => {
        const server = serveInsight({
            draft: writing({ started_at: seconds() - 3, thought: 1234 }),
        });
        await open();
        expect(words(".insight-elapsed")).toEqual([]);
        await pass(3000);
        expect(words(".insight-elapsed")).toEqual([
            `${s.elapsed(6)} · ${s.thought(1200)}`,
        ]);
        button(s.stop)!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "stop",
            question: "",
        });
    });

    it("排队时说清前面还有几篇，等了多久不算进用时", async () => {
        serveInsight({ draft: writing({ status: "queued" }), ahead: 2 });
        await open();
        await pass(20_000);
        expect(words("[role=status]")).toEqual([s.ahead(2)]);
        expect(words(".insight-elapsed")).toEqual([]);
        expect(words(".insight-aside")).toEqual([s.leave("")]);
    });

    it("按以往的用时说大概要等多久，超过了就说比平时久；没有记录时不猜", async () => {
        const pace = { first: 40, whole: 65 };
        const server = serveInsight({ pace });
        await open();
        expect(document.body.textContent).toContain(
            tidySpaces(s.emptyText("Claude Code", pace)),
        );
        server.state.draft = writing();
        button(s.start)!.click();
        await pass();
        expect(words(".insight-aside")).toEqual([s.leave(s.usual(pace))]);
        await pass(61_000);
        expect(words(".insight-aside")).toEqual([s.leave(s.late)]);
        server.state.pace = null;
        await pass(1000);
        expect(words(".insight-aside")).toEqual([s.leave(s.gradual)]);
    });

    it("一口气写完的助手，不分开说第一段", () => {
        expect(s.usual({ first: 38, whole: 65 })).toBe(
            "通常约40秒后出现第一段，1分钟左右写完。",
        );
        expect(s.usual({ first: 118, whole: 120 })).toBe("通常2分钟左右写完。");
    });

    it("连不上服务时留着已有的内容，自己重新连上", async () => {
        const server = serveInsight({
            draft: writing({
                sections: [section("claim", prose("先看这句。"))],
            }),
        });
        await open();
        server.load.mockRejectedValueOnce(new Error("断开了"));
        await pass(1000);
        expect(words("[role=status]")).toEqual([s.offline]);
        expect(words(".insight-verdict")).toEqual(["先看这句"]);
        await pass(4000);
        expect(words("[role=status]")).toEqual([
            s.readingPages("Claude Code", 12),
        ]);
    });
});

describe("整页只有一段话可说时居中，不照文章排", () => {
    const failed = { status: "error", error: "额度用完了" } as const;
    it.each([
        ["还没写过", {}, true],
        ["没写成，什么都没留下", { draft: writing(failed) }, true],
        ["没写成，但写好了一节", { draft: reading(failed) }, false],
        ["正在写，第一段还没来", { draft: writing() }, false],
        ["还没写过，但问过问题", { thread: [turn("代价多大？")] }, false],
    ])("%s", async (_, given, centred) => {
        serveInsight(given);
        await open();
        const page = document.querySelector(".insight-page")!;
        expect(page.classList.contains("blank")).toBe(centred);
    });
});

describe("停下、没写成与重写", () => {
    it("一开始就没读到时说明原因，点再试一次就能看", async () => {
        const server = serveInsight({ reading: reading() });
        server.load.mockRejectedValueOnce(new Error("连不上 TeXlate 服务"));
        await open();
        const why = document.querySelector("[role=alert]")!.textContent;
        expect(why).toContain(tidySpaces(s.loadFailed));
        expect(why).toContain(tidySpaces("连不上 TeXlate 服务"));
        button(s.retry)!.click();
        await pass();
        expect(document.querySelector("[role=alert]")).toBeNull();
        expect(document.querySelector(".insight-article")).not.toBeNull();
    });

    it("停下后留着写好的，可以接着写", async () => {
        const server = serveInsight({ draft: reading({ status: "stopped" }) });
        await open();
        expect(words(".insight-halted p")).toEqual([s.stopped]);
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
        expect(button(s.rewrite)).toBeTruthy();
        button(s.resume)!.click();
        await pass();
        expect(server.send).toHaveBeenLastCalledWith(ID, {
            action: "analyze",
            question: "",
        });
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
    });

    it("写完的可以从文末重写", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        button(s.rewrite)!.click();
        await pass();
        expect(server.send).toHaveBeenLastCalledWith(ID, {
            action: "refresh",
            question: "",
        });
        expect(words("[role=status]")).toEqual([
            s.readingPages("Claude Code", 12),
        ]);
    });

    it("什么都没写出来时说明原因，给一个再试的按钮", async () => {
        serveInsight({
            draft: reading({
                status: "error",
                sections: [],
                error: "没有登录 Claude Code",
            }),
        });
        await open();
        expect(document.body.textContent).toContain("没有登录Claude Code");
        expect(button(s.retry)).toBeTruthy();
    });

    it("重写没成功时仍显示原来那版，并说明原因；不想再写可以收起", async () => {
        const server = serveInsight({
            reading: reading(),
            draft: reading({
                status: "error",
                sections: [],
                error: "额度用完了",
            }),
        });
        await open();
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
        expect(words("[role=status]").join()).toContain(
            s.rewriteFailed("额度用完了"),
        );
        button(s.dismiss)!.click();
        await pass();
        expect(server.send).toHaveBeenLastCalledWith(ID, {
            action: "stop",
            question: "",
        });
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
        expect(words("[role=status]")).toEqual([]);
    });

    const told = (at: number, conclusion: string) =>
        reading({
            sections: [section("claim", prose(conclusion))],
            started_at: at - 60,
            finished_at: at,
        });
    const swapped = (to: { finished_at: number | null }) => [
        ID,
        { action: "restore", finished_at: to.finished_at },
    ];

    it("重写完说一声换了新的，能撤销，也能重做", async () => {
        const [old, fresh] = [told(100, "旧的"), told(900, "新的")];
        const server = serveInsight({ reading: old });
        await open();
        button(s.rewrite)!.click();
        await pass();
        expect(toast.toasts()).toEqual([]);
        Object.assign(server.state, {
            reading: fresh,
            previous: old,
            draft: null,
        });
        await pass(1000);
        expect(toast.toasts().at(-1)?.text).toBe(s.replaced);
        undo();
        await pass();
        expect(server.send.mock.lastCall).toEqual(swapped(old));
        expect(words(".insight-verdict")).toEqual(["旧的"]);
        redo();
        await pass();
        expect(server.send.mock.lastCall).toEqual(swapped(fresh));
        expect(words(".insight-verdict")).toEqual(["新的"]);
    });

    it("重写停下了，旧的没有换掉，就不提", async () => {
        const kept = told(100, "更早的");
        serveInsight({ reading: reading(), previous: kept });
        await open();
        button(s.rewrite)!.click();
        await pass(1000);
        button(s.stop)!.click();
        await pass();
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
        expect([toast.toasts(), canUndo()]).toEqual([[], false]);
    });

    it("文末说明还留着哪一份，换过去以后还能换回来", async () => {
        const [now, kept] = [told(900, "新的"), told(100, "旧的")];
        const server = serveInsight({ reading: now, previous: kept });
        await open();
        expect(words("footer").join()).toContain("另一份是Claude");
        for (const [to, shown] of [
            [kept, "旧的"],
            [now, "新的"],
        ] as const) {
            button(s.swap)!.click();
            await pass();
            expect(server.send.mock.lastCall).toEqual(swapped(to));
            expect(words(".insight-verdict")).toEqual([shown]);
        }
        undo();
        await pass();
        expect(words(".insight-verdict")).toEqual(["旧的"]);
    });

    const broke = {
        status: "error",
        error: "Codex 额度用完了，1 月 5 日 07:43 恢复",
        agent: "codex",
    } as const;
    const draft = reading({ ...broke, sections: [] });
    it.each([
        [s.writeBy, "没写出来的重新写", { draft }, "analyze", ""],
        [
            s.resumeBy,
            "写到一半的接着写",
            { draft: reading(broke) },
            "analyze",
            "",
        ],
        [
            s.rewriteBy,
            "重写没成的再重写",
            { reading: reading(), draft },
            "refresh",
            "",
        ],
        [
            s.resumeBy,
            "重写到一半的接着写",
            { reading: reading(), draft: reading(broke) },
            "analyze",
            "",
        ],
        [
            s.askBy,
            "没答成的重问这一句",
            { reading: reading(), thread: [turn("为什么？", broke)] },
            "ask",
            "为什么？",
        ],
    ])(
        "额度用完时由另一个来写：%s%s",
        async (by, _, state, action, question) => {
            const save = installAssistants();
            const server = serveInsight(state);
            await open();
            button(by("Antigravity"))!.click();
            await pass();
            expect(save).toHaveBeenCalledWith({ explore_agent: "agy" });
            expect(server.send).toHaveBeenCalledExactlyOnceWith(ID, {
                action,
                question,
            });
        },
    );

    it("只读到摘要、有几页是扫描图，都如实写明", async () => {
        serveInsight({
            reading: reading({ abstract_only: true, unread: [3, 4] }),
        });
        await open();
        const notes = words(".insight-aside").join();
        for (const note of [s.abstractOnly, s.unread([3, 4])])
            expect(notes).toContain(note);
    });

    it("没通过核对的和格式不对的分开说，没有的那样不提", async () => {
        serveInsight({
            reading: reading({ dropped: 2, garbled: 1 }),
            thread: [
                turn("都有的", { dropped: 1, garbled: 3 }),
                turn("只有一样的", { garbled: 1 }),
                turn("都没有的"),
            ],
        });
        await open();
        const [, ...notes] = words("footer.insight-aside p");
        expect(notes).toEqual([s.dropped(2), s.garbled(1)]);
        expect(words(".insight-turn > .insight-aside")).toEqual([
            s.dropped(1),
            s.garbled(3),
            s.garbled(1),
        ]);
    });
});

describe("早期的文字版", () => {
    const early = () =>
        reading({
            legacy: true,
            sections: [
                section("claim", prose("老的结论。")),
                section(
                    "method",
                    prose(`${"很长的一段。".repeat(30)}[1]`, cite(5)),
                ),
                section("trust", prose("短的一段。")),
            ],
        });
    const folded = () =>
        [...document.querySelectorAll<HTMLElement>(".insight-folded")].map(
            (el) => el.dataset.part,
        );

    // jsdom 不排版。模拟全文 760px，收起方法省 240px，收起短节只省 20px。
    const measure = () =>
        vi
            .spyOn(HTMLElement.prototype, "offsetHeight", "get")
            .mockImplementation(function (this: HTMLElement) {
                if (!this.matches(".insight-article")) return 0;
                const closed = folded();
                return (
                    760 -
                    (closed.includes("method") ? 240 : 0) -
                    (closed.includes("trust") ? 20 : 0)
                );
            });

    it("全文不到一屏半时长节也不折叠", async () => {
        measure();
        serveInsight({ reading: early() });
        await open(600);
        expect(folded()).toEqual([]);
    });

    it("超过一屏半时只收起省得下空间的长节，点更多展开", async () => {
        measure();
        serveInsight({ reading: early() });
        await open(400);
        expect(folded()).toEqual(["method"]);
        button(s.unfoldPart(s.method))!.click();
        expect(folded()).toEqual([]);
    });

    describe("成对的数", () => {
        const told = section(
            "evidence",
            prose("- 甲为 60.0% 对 30.0%。[1]\n- 乙也一样。", cite(4)),
        );

        it("画在说到它们的那句话下面，读屏不念第二遍", async () => {
            serveInsight({
                reading: reading({ legacy: true, sections: [told] }),
            });
            await open();
            const figure = document.querySelector("li > .insight-pairs")!;
            expect(figure.previousElementSibling!.textContent).toContain(
                "30.0%",
            );
            expect(figure.getAttribute("aria-hidden")).toBe("true");
            expect(words(".insight-pairs .lead")).toEqual(["60.0%"]);
            expect(
                [...figure.querySelectorAll("i")].map((bar) =>
                    bar.style.getPropertyValue("--share"),
                ),
            ).toEqual(["1", "0.5"]);
        });

        it("新版自己有图，正文里的不再画", async () => {
            serveInsight({ reading: reading({ sections: [told] }) });
            await open();
            expect(words("li")).toHaveLength(2);
            expect(document.querySelector(".insight-pairs")).toBeNull();
        });
    });

    it("不会自己重写，点了换成新版才写", async () => {
        const server = serveInsight({ reading: early() });
        await open();
        await pass(5000);
        expect(server.send).not.toHaveBeenCalled();
        expect(button(s.rewrite)).toBeUndefined();
        button(s.renew)!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "refresh",
            question: "",
        });
    });

    it.each([
        [
            "知道要多久",
            { pace: { first: 40, whole: 62 } },
            ["约1分钟，会用掉账号额度"],
        ],
        ["没有可参考的用时", {}, ["会用掉账号额度"]],
        ["新版早就写好了", { previous: reading() }, [s.upgradeReady]],
        ["没有原文可读，写不了", { source: "missing" as const }, []],
    ])("顶上的卡片如实写明代价：%s", async (_, given, told) => {
        serveInsight({ reading: early(), ...given });
        await open();
        expect(words(".insight-upgrade small")).toEqual(told);
        expect(!!button(s.renew)).toBe(!!told.length);
    });

    it("换回文字版以后新版还留着，再换成新版不必重写", async () => {
        const server = serveInsight({
            reading: { ...early(), finished_at: null },
            previous: reading(),
        });
        await open();
        button(s.renew)!.click();
        await pass();
        expect(server.send).toHaveBeenCalledExactlyOnceWith(ID, {
            action: "restore",
            finished_at: 160,
        });
        expect(words(".insight-verdict")).toEqual(["又快又准 p.8"]);
        expect(words("footer").join()).toContain(s.keptEarly);
    });
});

describe("结论", () => {
    const claim = (text: string) =>
        reading({
            sections: [section("claim", prose(text, cite(1), cite(2)))],
        });

    it("第一段排成标题，页码跟着最后一个词；其余照正文排", async () => {
        serveInsight({
            reading: claim("**又快**又准。[1][2]\n\n代价是要训练。"),
        });
        await open();
        expect(words(".insight-verdict")).toEqual(["又快又准 p.1 p.2"]);
        expect(words(".insight-claim .block")).toEqual(["代价是要训练。"]);
    });

    it("不止一句时，句末的句号留着", async () => {
        serveInsight({ reading: claim("又快。又准。") });
        await open();
        expect(words(".insight-verdict")).toEqual(["又快。又准。"]);
    });

    it("夹着公式时排不成标题，照正文排，内容不丢", async () => {
        serveInsight({ reading: claim("复杂度降到 $O(n)$。[1]") });
        await open();
        expect(document.querySelector(".insight-verdict")).toBeNull();
        expect(words(".insight-claim .bk-cite")).toEqual(["p.1"]);
    });
});

describe("目录", () => {
    it("列出写好的各节，正在写的那一节还点不了；点一节就到那里", async () => {
        serveInsight({
            draft: writing({
                stage: "writing",
                writing: "evidence",
                sections: [
                    section("claim", prose("又快又准。")),
                    section("method", prose("分两步做。")),
                ],
            }),
        });
        await open();
        const stops = [
            ...document.querySelectorAll<HTMLButtonElement>(
                ".insight-outline button",
            ),
        ];
        expect(stops.map((el) => [el.textContent, el.disabled])).toEqual([
            [s.claim, false],
            [s.method, false],
            [s.evidence, true],
        ]);
        stops[1].click();
        expect(document.activeElement).toBe(
            document.querySelector('[data-part="method"]'),
        );
        expect(stops[1].getAttribute("aria-current")).toBe("true");
    });
});

describe("追问", () => {
    it("按下回车的同一刻，问题已经摆在最后，发送键换成停止键", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        type("为什么更快？");
        press("Enter");
        expect(words(".insight-turn h3")).toEqual(["为什么更快？"]);
        expect(button(s.stopAnswer)).toBeTruthy();
        expect(field().value).toBe("");
        await pass();
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "ask",
            question: "为什么更快？",
        });
        expect(words(".insight-turn h3")).toEqual(["为什么更快？"]);
    });

    it("换行、输入法选字和空白都不会发出去", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        press("Enter");
        type("  ");
        press("Enter");
        type("weishenme");
        press("Enter", { shiftKey: true });
        press("Enter", { isComposing: true });
        press("Enter", { keyCode: 229 });
        expect(server.send).not.toHaveBeenCalled();
    });

    it("写过了头先不让发，说多了多少；删到刚好就能问", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        type("问".repeat(2001));
        press("Enter");
        expect(server.send).not.toHaveBeenCalled();
        expect(words(".ask-room")).toEqual([asking.room(-1)]);
        expect(field().getAttribute("aria-invalid")).toBe("true");
        type("问".repeat(2000));
        press("Enter");
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "ask",
            question: "问".repeat(2000),
        });
    });

    it("没送出去时撤下问题，把字还回来；已经在写别的就不动", async () => {
        const server = serveInsight({ reading: reading() });
        server.send.mockRejectedValue(new Error("连不上"));
        await open();
        type("第一个问题");
        press("Enter");
        await pass();
        expect(words(".insight-turn")).toEqual([]);
        expect(field().value).toBe("第一个问题");
        press("Enter");
        type("另一个问题");
        await pass();
        expect(field().value).toBe("另一个问题");
    });

    it("停下后留着写好的，再问一次就地重答，写出新的才换掉", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        type("问题");
        press("Enter");
        await pass();
        server.state.thread[0].blocks = [prose("先说这一句。")];
        await pass(1000);
        expect(words(".insight-turn .block")).toEqual(["先说这一句。"]);
        expect(words("[role=status]")).toEqual([s.answeringOn]);
        button(s.stopAnswer)!.click();
        await pass();
        expect(words(".insight-turn .block")).toEqual(["先说这一句。"]);
        const half = document.querySelector(".insight-turn .block");
        button(s.askAgain)!.click();
        for (const wait of [0, 0, 1000]) {
            expect(words(".insight-turn h3")).toEqual(["问题"]);
            expect(document.querySelector(".insight-turn .block")).toBe(half);
            await pass(wait);
        }
        server.state.thread[0].blocks = [prose("重新说。")];
        await pass(1000);
        expect(words(".insight-turn .block")).toEqual(["重新说。"]);
    });

    it("接着可以问的取自最近一次回答，问过的不再出现，点了就问", async () => {
        const server = serveInsight({
            reading: reading({ followups: ["最早的建议"] }),
            thread: [
                turn("问过的"),
                turn("刚问的", { followups: ["问过的", "新的建议"] }),
            ],
        });
        await open();
        type("写到一半");
        const ideas = ".insight-next button";
        expect(words(ideas)).toEqual(["新的建议"]);
        document.querySelector<HTMLButtonElement>(ideas)!.click();
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "ask",
            question: "新的建议",
        });
        expect(words(ideas)).toEqual([]);
        expect(field().value).toBe("写到一半");
    });

    it("写了一半的问题，关掉再打开还在", async () => {
        serveInsight({ reading: reading() });
        await open();
        type("写到一半");
        unmountLast();
        await open();
        expect(field().value).toBe("写到一半");
    });

    it("点图上的一项只填进提问框，写了话才连同它一起问；退格可以去掉它", async () => {
        const bars: BarsBlock = {
            type: "bars",
            omitted: 0,
            title: "通过率",
            unit: "%",
            better: "higher",
            note: "",
            items: ["甲", "乙"].map((label, i) => ({
                label,
                value: 40 + i,
                group: "",
                highlight: false,
                cite: null,
            })),
        };
        const server = serveInsight({
            reading: reading({ sections: [section("evidence", bars)] }),
        });
        await open();
        const plot = document.querySelector<HTMLElement>(".bk-plot")!;
        plot.focus();
        plot.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
        );
        plot.click();
        const item = ".insight-about button";
        expect(words(item)).toEqual(["甲40%"]);
        expect(document.activeElement).toBe(field());
        press("Enter");
        expect(server.send).not.toHaveBeenCalled();
        type("为什么？");
        press("Enter");
        expect(server.send).toHaveBeenCalledWith(ID, {
            action: "ask",
            question: asking.aboutAsk(
                asking.about("通过率", "甲", "40%"),
                "为什么？",
            ),
        });
        expect(words(item)).toEqual([]);
        await pass();
        plot.click();
        press("Backspace");
        expect(words(item)).toEqual([]);
    });

    it("Esc 先离开输入框，外层的面板不跟着关，字留着", async () => {
        serveInsight({ reading: reading() });
        await open();
        const outside = vi.fn();
        window.addEventListener("keydown", outside);
        type("写到一半");
        press("Escape");
        window.removeEventListener("keydown", outside);
        expect(outside).not.toHaveBeenCalled();
        expect(document.activeElement).not.toBe(field());
        expect(field().value).toBe("写到一半");
    });
});

describe("论文库的大面板", () => {
    it("点出处先看原句，再从卡片去原文那一页，右栏跟着打开停在那一处", async () => {
        serveInsight({ reading: reading() });
        const onPage = vi.fn();
        mountToBody(() => (
            <InsightPanel
                id={ID}
                title="LiteFrame"
                onClose={() => {}}
                onPage={onPage}
            />
        ));
        await pass();
        expect(words(".insight-heading h1")).toEqual(["LiteFrame"]);
        document.querySelector<HTMLElement>(".bk-cite")!.click();
        await pass(200);
        expect(onPage).not.toHaveBeenCalled();
        button(s.seeInPaper)!.click();
        expect(onPage).toHaveBeenCalledWith(8);
        expect(columnOpen()).toBe(true);
        expect(spot()?.target.page).toBe(8);
        setColumnOpen(false);
        setSpot(undefined);
    });
});
