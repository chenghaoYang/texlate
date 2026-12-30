// @vitest-environment jsdom
// 提问页：发问、追问、停下、重答与接着写，回看问过的，删除与撤销。
import { describe, expect, it, vi } from "vitest";
import { api, ApiError, type AskThread, type AskTurn } from "../api/client";
import AskPage from "../explore/ask/AskPage";
import { setItem } from "../explore/ask/draft";
import { s } from "../explore/ask/strings";
import { navigate, resetRouterForTest } from "../router";
import { PAGE_KEYS } from "../shell/pageKeys";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { undo } from "../stores/undo";
import { ty } from "../typography/strings";
import { commandSets } from "../ui/commands";
import {
    $,
    bars,
    button,
    field,
    later,
    open,
    press,
    sent,
    serve,
    thread,
    turn,
    type,
    words,
} from "./_askkit";
import { unbound, unlisted } from "./_keys";
import { flush } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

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

    it("问题里已经写出论文的名字，下面就不再写一遍", async () => {
        const { suggestions, ...rest } = await serve().asks();
        vi.mocked(api.asks).mockResolvedValue({
            ...rest,
            suggestions: [
                { ...suggestions[1], question: "GRPO和《PPO》差在哪？" },
                { ...suggestions[1], question: "GRPO比它好在哪？" },
            ],
        });
        await open();
        expect(
            [...document.querySelectorAll(".ask-questions li")].map(
                (li) => li.querySelector("small")?.textContent,
            ),
        ).toEqual([undefined, "GRPO、PPO"]);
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
        () => turn("乙的问题", { blocks: [bars()] }),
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

it("换到另一段提问，或者回到首页，都从头看起", async () => {
    serve(
        thread("a", [turn("甲的问题", { blocks: [bars()] })]),
        thread("b", [turn("乙的问题", { blocks: [bars()] })]),
    );
    await open("#/ask/a");
    const page = $("main");
    page.scrollTop = 800;
    navigate({ page: "ask", thread: "b" });
    await flush();
    expect(page.scrollTop).toBe(0);
    page.scrollTop = 800;
    navigate({ page: "ask" });
    await flush();
    expect(page.scrollTop).toBe(0);
});

describe("看回答", () => {
    it("看着一段回答时才有调字体的“Aa”，首页没有", async () => {
        serve(thread("a", [turn("先看哪篇？", { blocks: [bars()] })]));
        await open();
        expect(button(ty.title)).toBeUndefined();
        navigate({ page: "ask", thread: "a" });
        await flush();
        await flush();
        expect(words("h1")).toEqual(["先看哪篇？"]);
        expect(button(ty.title)).toBeTruthy();
    });
});

describe("接着问", () => {
    const answered = () =>
        thread("a", [
            turn("第一问", { followups: ["旧的追问"] }),
            turn("第二问", { followups: ["新的追问"], blocks: [bars()] }),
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
        thread("a", [turn("问题", { blocks: [bars()], ...over })]);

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
        expect(document.querySelector(".ask-halted")).toBeNull();
        await flush();
        expect(server.ask).toHaveBeenCalledWith(
            sent({ question: "问题", thread_id: "a" }),
        );
        expect(document.querySelectorAll(".ask-turn")).toHaveLength(1);
    });

    describe("重新回答", () => {
        const old = () => document.querySelector(".ask-turn[data-former]");
        const titles = () => words(".block .ui-headline");
        /** 服务那边有了变化，等页面来读 */
        const change = async (
            server: ReturnType<typeof serve>,
            over: Partial<AskTurn>,
        ) => {
            Object.assign(server.threads.get("a")!.turns.at(-1)!, over);
            await vi.advanceTimersByTimeAsync(1100);
        };
        const again = async () => {
            vi.useFakeTimers();
            const server = serve(halted({ status: "error", error: "断了" }));
            window.location.hash = "#/ask/a";
            resetRouterForTest();
            mountToBody(() => <AskPage />);
            await vi.advanceTimersByTimeAsync(20);
            const block = $(".block");
            button(s.again)!.click();
            // 上一次的半份还在原处，过程那一行开始走
            expect($(".block")).toBe(block);
            expect(old()).toBeTruthy();
            expect(document.querySelector(".ask-process time")).toBeTruthy();
            expect(document.querySelector(".ask-growing")).toBeNull();
            await vi.advanceTimersByTimeAsync(20);
            expect($(".block")).toBe(block);
            return { server, block };
        };

        it("先留着上一次的半份，新的写出第一块才换下", async () => {
            const { server, block } = await again();
            await change(server, { blocks: [bars("新写的")] });
            expect(old()).toBeNull();
            expect(titles()).toEqual(["新写的"]);
            expect($(".block")).not.toBe(block);
            expect(document.querySelector(".ask-growing")).toBeTruthy();
        });

        it("什么也没写成时，上一次的半份照原样放回来", async () => {
            const { server, block } = await again();
            await change(server, { status: "error", error: "又断了" });
            expect(old()).toBeNull();
            expect($(".block")).toBe(block);
            expect(words(".ask-halted p")).toEqual(["又断了"]);
            // 接着写是在它后面加，不是重来
            button(s.resume)!.click();
            expect(old()).toBeNull();
        });

        it("去了别处再回来，也认得出哪些是上一次的", async () => {
            vi.useRealTimers();
            serve(halted({ status: "stopped" }));
            await open("#/ask/a");
            button(s.again)!.click();
            await flush();
            unmountLast();
            await open("#/ask/a");
            expect(old()).toBeTruthy();
        });
    });

    describe("换一个助手", () => {
        const switchable = (over: Partial<AskTurn>) => {
            const server = serve(
                thread("a", [turn("问题", { status: "error", ...over })]),
            );
            vi.spyOn(settingsStore, "loaded").mockReturnValue(true);
            vi.spyOn(settingsStore, "agents").mockReturnValue([
                "claude",
                "codex",
            ]);
            vi.spyOn(api, "agentTrials").mockResolvedValue({ trials: {} });
            const save = vi
                .spyOn(settingsStore, "save")
                .mockImplementation((patch) => Promise.resolve(patch));
            return { server, save };
        };
        const use = async () => {
            await open("#/ask/a");
            button("换Codex写")!.click();
            await flush();
        };

        it("写了一半的接着写，已有的内容不丢", async () => {
            const { server, save } = switchable({
                error: "Claude Code 额度用完了",
                blocks: [bars()],
            });
            await use();
            expect(save).toHaveBeenCalledWith({ explore_agent: "codex" });
            expect(server.resume).toHaveBeenCalledWith("a");
            expect(server.ask).not.toHaveBeenCalled();
        });

        it("还没动笔的从头问一遍", async () => {
            const { server } = switchable({ error: "Claude Code 还没有登录" });
            await use();
            expect(server.ask).toHaveBeenCalledWith(
                sent({ question: "问题", thread_id: "a" }),
            );
        });

        it("不是助手的问题就不劝人换", async () => {
            switchable({ error: "你库里的论文都没有谈到这个问题" });
            await open("#/ask/a");
            expect(button(s.again)).toBeTruthy();
            expect(button("换Codex写")).toBeUndefined();
        });
    });

    it("重问较早没答完的一句，它移到最后，答完后照样更新", async () => {
        vi.useFakeTimers();
        const server = serve(
            thread("a", [
                turn("第一问", { status: "error", error: "额度用完了" }),
                turn("第二问", { blocks: [bars()] }),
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

    it("没通过核对的和格式不对的分开说，不混成一个数", async () => {
        serve(thread("a", [turn("问题", { dropped: 2, garbled: 1 })]));
        await open("#/ask/a");
        expect(words(".ask-aside")).toEqual([s.dropped(2), s.garbled(1)]);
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

    describe("存档读不出来的一段", () => {
        const why = "没有读取它的权限。存档没有动过";
        const torn = () => {
            const server = serve(thread("torn", [turn("问题")]));
            server.thread.mockRejectedValueOnce(new ApiError(500, why));
            server.asks.mockResolvedValue({
                suggestions: [],
                papers: {},
                threads: [
                    {
                        id: "torn",
                        title: "",
                        turns: 0,
                        status: "unreadable",
                        updated_at: 0,
                    },
                ],
            });
        };

        it("列表里照实写，右键不给删除", async () => {
            torn();
            await open();
            const link = $(".ask-threads a");
            expect(link.textContent).toContain(s.unreadable);
            link.dispatchEvent(
                new MouseEvent("contextmenu", { bubbles: true }),
            );
            expect(document.querySelector("[role=menu]")).toBeNull();
        });

        it("打开后说明原因，只能再试；读得出来就照常打开", async () => {
            torn();
            await open("#/ask/torn");
            const usable = () =>
                commandSets()
                    .flatMap(({ commands }) => commands)
                    .filter(({ disabled }) => !disabled)
                    .map(({ id }) => id);
            expect($(".ui-empty").textContent).toContain(why);
            expect(field()).toBeNull();
            expect(button(s.more)).toBeUndefined();
            expect(usable()).toEqual(["ask.new"]);
            button(s.retry)!.click();
            await flush();
            expect(words("h1")).toEqual(["问题"]);
            expect(field()).not.toBeNull();
            expect(usable()).toContain("ask.remove");
        });
    });
});

it("能按的键都列在设置里", async () => {
    // 有回答可读时才有调字号的键
    serve(thread("a", [turn("问题", { blocks: [bars()] })]));
    await open("#/ask/a");
    expect(unlisted("ask")).toEqual([]);
    expect(unbound(PAGE_KEYS.ask.commands)).toEqual([]);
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
