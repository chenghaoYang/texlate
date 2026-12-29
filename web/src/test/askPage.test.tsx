// @vitest-environment jsdom
// 提问页：发问、追问、停下、重答与接着写、指定论文、删除撤销，以及从别处带着问题进来。
import { Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    ApiError,
    type AskRequest,
    type AskThread,
    type AskTurn,
    type BarsBlock,
} from "../api/client";
import AskPage from "../explore/ask/AskPage";
import { setPapers, setText, setItem, setWeb } from "../explore/ask/draft";
import { s } from "../explore/ask/strings";
import { navigate, resetRouterForTest, route } from "../router";
import { toast } from "../stores/toastStore";
import { clearUndo, undo } from "../stores/undo";
import { commandSets } from "../ui/commands";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const turn = (question: string, over: Partial<AskTurn> = {}): AskTurn => ({
    question,
    status: "done",
    steps: [],
    blocks: [],
    followups: [],
    missing: [],
    dropped: 0,
    error: "",
    agent: "claude",
    model: "",
    started_at: 100,
    finished_at: 130,
    ...over,
});
const thread = (
    id: string,
    turns: AskTurn[],
    over: Partial<AskThread> = {},
): AskThread => ({
    id,
    title: turns[0]?.question ?? "",
    scope: [],
    turns,
    papers: {},
    updated_at: 0,
    ...over,
});
const bars: BarsBlock = {
    type: "bars",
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

/** 内存里的提问服务。问题发来先停在「正在回答」，答完由用例自己安排 */
function serve(...known: AskThread[]) {
    const threads = new Map(known.map((item) => [item.id, item]));
    const gone = new Map<string, AskThread>();
    const list = () => ({
        suggestions: [
            { question: "成绩从哪来？", papers: ["arxiv:3"] },
            { question: "这两篇差在哪？", papers: ["arxiv:3", "arxiv:4"] },
            {
                question: "这三篇先读哪篇？",
                papers: ["arxiv:4", "arxiv:3", "arxiv:5"],
            },
        ],
        papers: Object.fromEntries(
            ["GRPO", "PPO", "逐步验证"].map((short_zh, i) => {
                const key = `arxiv:${i + 3}`;
                return [key, card(key, { short_zh })];
            }),
        ),
        threads: [...threads.values()].map(
            ({ id, title, turns, updated_at }) => ({
                id,
                title,
                turns: turns.length,
                status: turns.at(-1)!.status,
                updated_at,
            }),
        ),
    });
    const copy = <T,>(value: T) => Promise.resolve(structuredClone(value));
    const last = (id: string) => threads.get(id)!.turns.at(-1)!;
    const move = (id: string, from: typeof threads, to: typeof threads) => {
        to.set(id, from.get(id)!);
        from.delete(id);
        return copy(list());
    };
    const running = { status: "running", finished_at: null } as const;
    return {
        threads,
        asks: vi.spyOn(api, "asks").mockImplementation(() => copy(list())),
        thread: vi
            .spyOn(api, "askThread")
            .mockImplementation((id) =>
                threads.has(id)
                    ? copy(threads.get(id)!)
                    : Promise.reject(new ApiError(404, "没有这段提问")),
            ),
        ask: vi
            .spyOn(api, "ask")
            .mockImplementation(({ question, thread_id }) => {
                const id = thread_id || "new";
                const now = threads.get(id) ?? thread(id, [turn(question)]);
                const again = now.turns.at(-1)?.question === question;
                now.turns = [
                    ...(again ? now.turns.slice(0, -1) : now.turns),
                    turn(question, running),
                ];
                threads.set(id, now);
                return copy(now);
            }),
        stop: vi.spyOn(api, "stopAsk").mockImplementation((id) => {
            Object.assign(last(id), { status: "stopped", finished_at: 130 });
            return copy(threads.get(id)!);
        }),
        resume: vi.spyOn(api, "resumeAsk").mockImplementation((id) => {
            Object.assign(last(id), running, { error: "" });
            return copy(threads.get(id)!);
        }),
        remove: vi
            .spyOn(api, "deleteAsk")
            .mockImplementation((id) => move(id, threads, gone)),
        restore: vi
            .spyOn(api, "restoreAsk")
            .mockImplementation((id) => move(id, gone, threads)),
    };
}

const $ = <T extends HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button, a")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
    );
const words = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );
const field = () => $<HTMLTextAreaElement>("textarea");
const type = (text: string) => {
    field().focus();
    field().value = text;
    field().setSelectionRange(text.length, text.length);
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
const sent = (body: Partial<AskRequest>) =>
    expect.objectContaining<Partial<AskRequest>>(body);

/** 什么时候答复、答复什么，由用例自己安排 */
function later<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

async function open(hash = "#/ask") {
    window.location.hash = hash;
    resetRouterForTest();
    mountToBody(() => <AskPage />);
    await flush();
    await flush();
}

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(680);
    vi.spyOn(api, "savedPapers").mockResolvedValue({
        papers: [
            card("arxiv:1", { title: "Agentless: Demystifying Agents" }),
            card("arxiv:2", { title: "Cost-Aware Pretraining" }),
        ],
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearUndo();
    setText("");
    setItem(undefined);
    setPapers([]);
    setWeb(true);
});

describe("发问", () => {
    it("按下回车的同一刻，问题成为标题，发送键换成停止键", async () => {
        const server = serve();
        await open();
        type("为什么要长思考？");
        press("Enter");
        expect(words("h1")).toEqual(["为什么要长思考？"]);
        expect(button(s.stop)).toBeTruthy();
        expect(field().value).toBe("");
        expect(server.ask).toHaveBeenCalledWith({
            question: "为什么要长思考？",
            thread_id: "",
            scope: [],
            web: true,
        });
        await flush();
        expect(location.hash).toBe("#/ask/new");
        expect(words("h1")).toEqual(["为什么要长思考？"]);
    });

    it("换行、输入法选字和空白都不会发出去", async () => {
        const server = serve();
        await open();
        press("Enter");
        type("  ");
        press("Enter");
        type("sikao");
        press("Enter", { shiftKey: true });
        press("Enter", { isComposing: true });
        press("Enter", { keyCode: 229 });
        expect(server.ask).not.toHaveBeenCalled();
    });

    it("每条建议下面写着问的是哪几篇，多了只写第一篇和篇数", async () => {
        serve();
        await open();
        expect(words(".ask-questions small")).toEqual([
            "GRPO",
            "GRPO、PPO",
            "PPO等3篇",
        ]);
    });

    it("点一条建议就只问它说的那几篇，写了一半的字还在", async () => {
        const server = serve();
        await open();
        type("写到一半");
        document
            .querySelectorAll<HTMLElement>(".ask-questions button")[1]
            .click();
        expect(server.ask).toHaveBeenCalledWith(
            sent({
                question: "这两篇差在哪？",
                scope: ["arxiv:3", "arxiv:4"],
            }),
        );
        expect(field().value).toBe("写到一半");
    });

    it("快写满时说还能写几个字，写过了头先不让发，说多了多少", async () => {
        const server = serve();
        await open();
        const send = () => button(s.send) as HTMLButtonElement;
        type("问".repeat(1700));
        expect(document.querySelector(".ask-room")).toBeNull();
        type("问".repeat(1950));
        expect($(".ask-room").textContent).toBe(s.room(50));
        // 指着图上的一项时，替人补上的那句也算在内
        setItem({ title: "通过率", name: "甲", value: "40%" });
        const extra = s.aboutAsk(s.about("通过率", "甲", "40%"), "").length;
        expect($(".ask-room").textContent).toBe(s.room(50 - extra));
        type("问".repeat(1999));
        expect($(".ask-room").textContent).toBe(s.room(1 - extra));
        expect(send().disabled).toBe(true);
        expect(field().getAttribute("aria-invalid")).toBe("true");
        press("Enter");
        expect(server.ask).not.toHaveBeenCalled();
        expect(field().value).toHaveLength(1999);
        setItem(undefined);
        expect(send().disabled).toBe(false);
    });

    it("没送出去时回到首页，把字还回来；已经在写别的就不动", async () => {
        const server = serve();
        server.ask.mockRejectedValue(new Error("连不上"));
        await open();
        type("第一个问题");
        press("Enter");
        await flush();
        expect(words("h1")).toEqual([s.greeting]);
        expect(field().value).toBe("第一个问题");
        press("Enter");
        type("另一个问题");
        await flush();
        expect(field().value).toBe("另一个问题");
    });

    it("还没送到就按停止，送到后马上停下", async () => {
        const server = serve();
        await open();
        type("问题");
        press("Enter");
        button(s.stop)!.click();
        expect(server.stop).not.toHaveBeenCalled();
        await flush();
        await flush();
        expect(server.stop).toHaveBeenCalledWith("new");
        expect(button(s.resume)).toBeUndefined();
        expect(button(s.again)).toBeTruthy();
    });

    it("等答复时去了别处，不会被拉回来", async () => {
        serve();
        await open();
        type("问题");
        press("Enter");
        navigate({ page: "tasks" });
        await flush();
        expect(location.hash).toBe("#/tasks");
    });
});

describe("几段提问之间不串", () => {
    const [first, second] = [
        () => turn("甲的问题", { status: "running", finished_at: null }),
        () => turn("乙的问题", { blocks: [bars] }),
    ];

    it("停止的答复晚到时，已经打开的另一段不动", async () => {
        const server = serve(thread("a", [first()]), thread("b", [second()]));
        const reply = later<AskThread>();
        await open("#/ask/a");
        server.stop.mockReturnValueOnce(reply.promise);
        button(s.stop)!.click();
        navigate({ page: "ask", thread: "b" });
        await flush();
        reply.resolve(thread("a", [turn("甲的问题", { status: "stopped" })]));
        await flush();
        expect(words("h1")).toEqual(["乙的问题"]);
    });

    it("还没送到就按停止再打开另一段，停的是刚发出的那一问", async () => {
        const server = serve(thread("b", [second()]));
        const reply = later<AskThread>();
        await open();
        server.ask.mockReturnValueOnce(reply.promise);
        type("新问题");
        press("Enter");
        button(s.stop)!.click();
        navigate({ page: "ask", thread: "b" });
        await flush();
        // 还没送到的问题不接在别的一段后面
        expect(words("h1, .ask-turn > h2")).toEqual(["乙的问题"]);
        const late = thread("new", [turn("新问题", { status: "running" })]);
        server.threads.set("new", late);
        reply.resolve(late);
        await flush();
        expect(server.stop.mock.calls).toEqual([["new"]]);
        expect(words("h1")).toEqual(["乙的问题"]);
    });
});

describe("接着问", () => {
    const answered = () =>
        thread("a", [
            turn("第一问", { followups: ["旧的追问"] }),
            turn("第二问", { followups: ["新的追问"], blocks: [bars] }),
        ]);

    it("只有最后一问给出追问，点了就问，前面的内容留着", async () => {
        const server = serve(answered());
        await open("#/ask/a");
        expect(words(".ask-questions button")).toEqual(["新的追问"]);
        button("新的追问")!.click();
        expect(words("h1, .ask-turn > h2")).toEqual([
            "第一问",
            "第二问",
            "新的追问",
        ]);
        expect(server.ask).toHaveBeenCalledWith(
            sent({ question: "新的追问", thread_id: "a" }),
        );
    });

    it("点图上的一项只填进输入框，写了话才连同它一起问", async () => {
        const server = serve(answered());
        await open("#/ask/a");
        const plot = $(".bk-plot");
        plot.focus();
        plot.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
        );
        plot.click();
        expect(words(".ask-item")).toEqual(["甲40%"]);
        press("Enter");
        expect(server.ask).not.toHaveBeenCalled();
        type("为什么这么低？");
        press("Enter");
        expect(server.ask).toHaveBeenCalledWith(
            sent({
                question: s.aboutAsk(
                    s.about("通过率", "甲", "40%"),
                    "为什么这么低？",
                ),
            }),
        );
        expect(document.querySelector(".ask-item")).toBeNull();
    });
});

describe("停下与没答完", () => {
    const halted = (over: Partial<AskTurn>) =>
        thread("a", [turn("问题", { blocks: [bars], ...over })]);

    it("接着写时已有的内容留在原处，不重画", async () => {
        const server = serve(halted({ status: "stopped" }));
        await open("#/ask/a");
        const block = $(".block");
        button(s.resume)!.click();
        expect(button(s.stop)).toBeTruthy();
        expect(document.querySelector(".ask-halted")).toBeNull();
        await flush();
        expect(server.resume).toHaveBeenCalledWith("a");
        expect($(".block")).toBe(block);
    });

    it("写明没答完的原因；重新回答就地重来，不多出一问", async () => {
        const server = serve(halted({ status: "error", error: "还没有登录" }));
        await open("#/ask/a");
        expect(words(".ask-halted p")).toEqual(["还没有登录"]);
        button(s.again)!.click();
        expect(document.querySelectorAll(".ask-turn")).toHaveLength(1);
        expect(document.querySelector(".block")).toBeNull();
        await flush();
        expect(server.ask).toHaveBeenCalledWith(
            sent({ question: "问题", thread_id: "a" }),
        );
        expect(document.querySelectorAll(".ask-turn")).toHaveLength(1);
    });

    it("重问较早没答完的一句，它移到最后，答完后照样更新", async () => {
        vi.useFakeTimers();
        const server = serve(
            thread("a", [
                turn("第一问", { status: "error", error: "额度用完了" }),
                turn("第二问", { blocks: [bars] }),
            ]),
        );
        window.location.hash = "#/ask/a";
        resetRouterForTest();
        mountToBody(() => <AskPage />);
        await vi.advanceTimersByTimeAsync(20);
        // 服务把重问的一句留在原处，答完之前最后一问是答好了的
        server.ask.mockImplementationOnce(() => {
            const now = server.threads.get("a")!;
            now.turns[0] = turn("第一问", { status: "running" });
            return Promise.resolve(structuredClone(now));
        });
        type("第一问");
        press("Enter");
        expect(words("h1, .ask-turn > h2")).toEqual(["第二问", "第一问"]);
        await vi.advanceTimersByTimeAsync(20);
        expect(button(s.stop)).toBeTruthy();
        server.threads.get("a")!.turns[0] = turn("第一问", { dropped: 3 });
        await vi.advanceTimersByTimeAsync(5000);
        expect(words(".ask-aside")).toEqual([s.dropped(3)]);
        expect(button(s.stop)).toBeUndefined();
    });

    it("说明有几处没通过核对", async () => {
        serve(thread("a", [turn("问题", { dropped: 2 })]));
        await open("#/ask/a");
        expect($(".ask-aside").textContent).toBe(s.dropped(2));
    });
});

/** 一段只问了一篇论文的提问 */
const limited = () =>
    thread("a", [turn("问题")], {
        scope: ["arxiv:1"],
        papers: { "arxiv:1": card("arxiv:1", { short_zh: "Agentless" }) },
    });

describe("指定论文", () => {
    it("打 @ 选论文，字里不留 @，只问选中的", async () => {
        const server = serve();
        await open();
        type("比较一下 @cost");
        expect(words(".ask-picker strong")).toEqual(["Cost-Aware Pretraining"]);
        press("Enter");
        expect(field().value).toBe("比较一下 ");
        expect(document.querySelectorAll(".ask-paper")).toHaveLength(1);
        expect(words("h1 + p")).toEqual([
            s.reach({ picked: 1, library: 0, web: true }),
        ]);
        press("Enter");
        expect(server.ask).toHaveBeenCalledWith(
            sent({ question: "比较一下", scope: ["arxiv:2"] }),
        );
    });

    it("句末的 @词没有对应的论文时，回车照样发出去，名单也收起来", async () => {
        const server = serve();
        await open();
        type("怎么联系 @作者");
        expect(words(".ask-picker p")).toEqual([s.noPaper("作者")]);
        press("Enter", { shiftKey: true });
        expect(server.ask).not.toHaveBeenCalled();
        press("Enter");
        expect(server.ask).toHaveBeenCalledWith(
            sent({ question: "怎么联系 @作者", scope: [] }),
        );
        expect(document.querySelector(".ask-picker")).toBeNull();
    });

    it("邮箱里的 @ 不算；Esc 收起名单，字还在；退格去掉最后一篇", async () => {
        serve();
        await open();
        type("me@cost");
        expect(document.querySelector(".ask-picker")).toBeNull();
        type("@");
        expect(words(".ask-picker strong")).toHaveLength(2);
        press("Escape");
        expect(document.querySelector(".ask-picker")).toBeNull();
        expect(field().value).toBe("@");
        type("@agentless");
        press("Tab");
        expect(field().value).toBe("");
        expect(document.querySelectorAll(".ask-paper")).toHaveLength(1);
        press("Backspace");
        expect(document.querySelector(".ask-paper")).toBeNull();
    });

    it("回看一段提问时用它当初的范围，再问新的时重新选", async () => {
        serve(limited());
        await open("#/ask/a");
        expect(words(".ask-paper > .paper-face + span")).toEqual(["Agentless"]);
        navigate({ page: "ask" });
        await flush();
        expect(document.querySelector(".ask-paper")).toBeNull();
        expect(document.activeElement).toBe(field());
    });
});

describe("从别处进来", () => {
    it("看过一段限定了论文的提问，去了别的页面再回来，从头选", async () => {
        serve(limited());
        window.location.hash = "#/ask/a";
        resetRouterForTest();
        mountToBody(() => (
            <Show when={route().page === "ask"} fallback={<p>别处</p>}>
                <AskPage />
            </Show>
        ));
        await flush();
        await flush();
        expect(document.querySelectorAll(".ask-paper")).toHaveLength(1);
        navigate({ page: "tasks" });
        navigate({ page: "ask" });
        await flush();
        expect(document.querySelector(".ask-paper")).toBeNull();
    });

    it("带着问题和论文来的直接开始问，返回时不再问一遍", async () => {
        const server = serve();
        const before = history.length;
        await open("#/ask?q=它好在哪&paper=arxiv%3A2");
        expect(server.ask).toHaveBeenCalledExactlyOnceWith(
            sent({ question: "它好在哪", scope: ["arxiv:2"] }),
        );
        expect(location.hash).toBe("#/ask/new");
        expect(history.length).toBe(before + 1);
    });

    it("带来的问题没送到时留在输入框里", async () => {
        const server = serve();
        server.ask.mockRejectedValue(new Error("选的论文已经不在库里"));
        await open("#/ask?q=它好在哪&paper=arxiv%3A2");
        expect(field().value).toBe("它好在哪");
        expect(document.querySelectorAll(".ask-paper")).toHaveLength(1);
    });

    it("只带着论文来的先选好，等人来问", async () => {
        const server = serve();
        await open("#/ask?paper=arxiv%3A2");
        expect(server.ask).not.toHaveBeenCalled();
        expect(document.querySelectorAll(".ask-paper")).toHaveLength(1);
    });

    it("一时读不到的说明原因，可以再试", async () => {
        const server = serve(thread("a", [turn("找回来了")]));
        server.thread.mockRejectedValueOnce(new Error("连不上本机服务"));
        await open("#/ask/a");
        expect(words(".ui-empty h2")).toEqual([s.unread]);
        expect(document.body.textContent).toContain("连不上本机服务");
        button(s.retry)!.click();
        await flush();
        expect(words("h1")).toEqual(["找回来了"]);
    });

    it("已经没有的不劝人再试，去问一个新的", async () => {
        serve();
        await open("#/ask/lost");
        expect(words(".ui-empty h2")).toEqual([s.missing]);
        expect(button(s.retry)).toBeFalsy();
        // 接不上一段没有了的提问，底部的输入框也收起来
        expect(field()).toBeFalsy();
        button(s.another)!.click();
        await flush();
        expect(location.hash).toBe("#/ask");
        expect(document.activeElement).toBe(field());
    });
});

describe("问过的", () => {
    it("没读到时照实说，不说成没有问过，首页和弹出框里都能再试", async () => {
        const server = serve();
        server.asks.mockRejectedValue(new Error("连不上"));
        await open();
        expect($(".ask > .ask-aside").textContent).toContain(s.loadFailed);
        button(s.history)!.click();
        await flush();
        const panel = $(".ask-history");
        expect(panel.textContent).toContain(s.loadFailed);
        expect(panel.textContent).not.toContain(s.nothing);
        server.asks.mockResolvedValue({
            suggestions: [],
            papers: {},
            threads: [],
        });
        panel.querySelector<HTMLButtonElement>(".ui-link")!.click();
        await flush();
        expect(panel.textContent).toContain(s.nothing);
        expect(document.querySelector(".ask-aside")).toBeNull();
    });

    it("断开一次之后自己接着读，答完了就不再写着正在回答", async () => {
        vi.useFakeTimers();
        const server = serve(
            thread("a", [
                turn("长问题", { status: "running", finished_at: null }),
            ]),
        );
        window.location.hash = "#/ask";
        resetRouterForTest();
        mountToBody(() => <AskPage />);
        await vi.advanceTimersByTimeAsync(20);
        const state = () => words(".ask-threads small")[0];
        expect(state()).toBe(s.answering);
        server.asks.mockRejectedValueOnce(new Error("连不上"));
        await vi.advanceTimersByTimeAsync(5000);
        server.threads.get("a")!.turns[0] = turn("长问题");
        await vi.advanceTimersByTimeAsync(5000);
        expect(state()).not.toContain(s.answering);
    });
});

describe("删除正在看的提问", () => {
    const remove = () =>
        commandSets()
            .flatMap(({ commands }) => commands)
            .find(({ id }) => id === "ask.remove")!
            .run();
    const settled = async () => {
        await flush();
        await flush();
    };

    it("回到首页，撤销就回到它", async () => {
        const server = serve(thread("a", [turn("问题")]));
        await open("#/ask/a");
        remove();
        await flush();
        expect(server.remove).toHaveBeenCalledWith("a");
        expect(location.hash).toBe("#/ask");
        expect(words(".ask-threads a")).toEqual([]);
        undo();
        await settled();
        expect(server.restore).toHaveBeenCalledWith("a");
        expect(location.hash).toBe("#/ask/a");
        expect(words("h1")).toEqual(["问题"]);
    });

    it("还没删完就按 ⌘Z，撤的是这次删除", async () => {
        const server = serve(thread("a", [turn("问题")]));
        const gate = later<void>();
        const drop = server.remove.getMockImplementation()!;
        server.remove.mockImplementationOnce((id) =>
            gate.promise.then(() => drop(id)),
        );
        await open("#/ask/a");
        remove();
        await flush();
        expect(location.hash).toBe("#/ask");
        expect(words(".ask-threads a")).toEqual([]);
        expect(undo()).toBe(true);
        gate.resolve();
        await settled();
        expect(server.restore).toHaveBeenCalledWith("a");
        expect(location.hash).toBe("#/ask/a");
    });

    it("没删成时回到它，说明原因，也没有什么可撤销", async () => {
        const server = serve(thread("a", [turn("问题")]));
        server.remove.mockRejectedValueOnce(new ApiError(500, "磁盘写不进去"));
        await open("#/ask/a");
        remove();
        await settled();
        expect(location.hash).toBe("#/ask/a");
        expect(toast.toasts().at(-1)?.text).toBe("磁盘写不进去");
        expect(undo()).toBe(false);
    });
});
