// @vitest-environment jsdom
// 问哪几篇：在提问框里指定、从别处带进来、库外的论文，以及跟着它们换的建议。
import { Show } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import AskPage from "../explore/ask/AskPage";
import { s } from "../explore/ask/strings";
import { navigate, resetRouterForTest, route } from "../router";
import {
    $,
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
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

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
            s.reach({ picked: 1, outside: 1, library: 0, web: true }),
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
        expect(words(".ui-empty h2")).toEqual([s.unopened]);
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

describe("库外的论文", () => {
    it("问之前就说清楚只读得到摘要", () => {
        const from = (picked: number, outside: number, web = true) =>
            s.reach({ picked, outside, library: 9, web });
        expect([
            from(1, 1),
            from(2, 2, false),
            from(3, 1),
            from(3, 1, false),
            from(2, 0, false),
        ]).toEqual([
            "选中的这篇不在库里，只读摘要，再联网找新论文",
            "选中的 2 篇不在库里，只读摘要",
            "先看选中的 3 篇，不在库里的 1 篇只读摘要，再联网找新论文",
            "只看选中的 3 篇，不在库里的 1 篇只读摘要",
            "只看选中的 2 篇，不联网",
        ]);
    });

    it("一时取不到名片也照样选得上，先写编号", async () => {
        const server = serve();
        await open("#/ask?paper=arxiv%3A2612.45079&paper=task%3At_gone");
        // 库里的取不到就是删掉了，不留
        expect(words(".ask-paper > .paper-face + span")).toEqual([
            "arXiv:2612.45079",
        ]);
        type("它好在哪？");
        press("Enter");
        expect(server.ask).toHaveBeenCalledWith(
            sent({ scope: ["arxiv:2612.45079"] }),
        );
    });

    it("选了却没用上的逐篇写明原因；叫不出名字的说有几篇", async () => {
        serve(
            thread(
                "a",
                [
                    turn("问题", {
                        missing: ["arxiv:9", "task:t_1", "arxiv:2612.45354"],
                    }),
                    turn("追问", { missing: ["task:t_1", "task:t_2"] }),
                ],
                {
                    papers: {
                        "arxiv:9": card("arxiv:9", { short_zh: "LEND" }),
                        "task:t_1": card("task:t_1", { short_zh: "GRPO" }),
                    },
                },
            ),
        );
        await open("#/ask/a");
        expect(words(".ask-aside")).toEqual([
            "没用上《GRPO》：已经不在论文库里。",
            "没用上《LEND》《arXiv:2612.45354》：没取到摘要，联网后可以再问一次。",
            "有 2 篇没用上：已经不在论文库里。",
        ]);
    });

    it("打 @ 时，这段提问谈到的排在最前；从库里删掉的不再列", async () => {
        serve(
            thread("a", [turn("问题")], {
                papers: {
                    "arxiv:2": card("arxiv:2", { title: "Cost-Aware" }),
                    "arxiv:7": card("arxiv:7", { title: "LEND" }),
                    "task:t_gone": card("task:t_gone", { title: "删掉的" }),
                },
            }),
        );
        await open("#/ask/a");
        type("@");
        expect(words(".ask-picker strong")).toEqual([
            "Cost-Aware",
            "LEND",
            "Agentless: Demystifying Agents",
        ]);
    });
});

describe("可以从这些问起", () => {
    /** 眼前能点的几条；隐在下面占地方的不算 */
    const shown = () =>
        words(".ask-ideas > :not([data-away]) button > span > :first-child");
    const about = (...questions: string[]) => ({
        suggestions: questions.map((question) => ({
            question,
            papers: ["arxiv:2", "arxiv:8"],
        })),
        papers: { "arxiv:8": card("arxiv:8", { short_zh: "DSparse" }) },
    });

    it("选了论文就换成围着它问的，去掉又变回来", async () => {
        const server = serve();
        server.ideas.mockResolvedValue(about("它和对方差在哪？"));
        await open("#/ask?paper=arxiv%3A2");
        expect(server.ideas).toHaveBeenCalledWith(["arxiv:2"]);
        expect(shown()).toEqual(["它和对方差在哪？"]);
        // 原来的几条还占着高度，下面的内容不跳
        expect(
            document.querySelectorAll(".ask-ideas > [data-away] li"),
        ).toHaveLength(3);
        $(".ask-paper").click();
        expect(shown()).toHaveLength(3);
        expect(document.querySelector("[data-away]")).toBeNull();
    });

    it("点了就只问它说到的那几篇，选着的那篇也认得", async () => {
        const server = serve();
        server.ideas.mockResolvedValue(about("它和对方差在哪？"));
        await open("#/ask?paper=arxiv%3A2");
        $(".ask-ideas > :not([data-away]) button").click();
        expect(server.ask).toHaveBeenCalledWith(
            sent({
                question: "它和对方差在哪？",
                scope: ["arxiv:2", "arxiv:8"],
            }),
        );
    });

    it("没有围着它可问的，或者取不到时，仍列论文库的", async () => {
        const server = serve();
        await open("#/ask?paper=arxiv%3A2");
        expect(shown()).toHaveLength(3);
        server.ideas.mockRejectedValue(new Error("连不上"));
        type("@agentless");
        press("Enter");
        await flush();
        expect(server.ideas).toHaveBeenLastCalledWith(["arxiv:2", "arxiv:1"]);
        expect(shown()).toHaveLength(3);
    });

    it("连着换论文时，晚到的旧答复不算", async () => {
        const server = serve();
        const slow = later<ReturnType<typeof about>>();
        server.ideas.mockReturnValueOnce(slow.promise);
        await open("#/ask?paper=arxiv%3A2");
        server.ideas.mockResolvedValue(about("新的"));
        type("@agentless");
        press("Enter");
        await flush();
        slow.resolve(about("旧的"));
        await flush();
        expect(shown()).toEqual(["新的"]);
    });
});
