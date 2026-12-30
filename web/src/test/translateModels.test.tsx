// @vitest-environment jsdom
// 设置 › 高级 › 翻译模型：一行一个模型，选中立即生效；试一下只在点了以后才发生；
// 每个服务的先后、启停与删除；选着的用不了时说清楚现在用的是哪个。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        getChannels: vi.fn(),
        putChannels: vi.fn(),
        setChannelRoute: vi.fn(),
        getChannelPresets: vi.fn(),
        probeChannel: vi.fn(),
        channelRuntime: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import {
    ApiError,
    type Channel,
    type ChannelRoute,
    type ProbeModelReport,
} from "../api/client";
import Models from "../channels/Models";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import {
    answer,
    entry,
    helper,
    report,
    serve,
    service,
    type Fake,
} from "./_channels";
import { all, button, lastToast, q, waiting } from "./_settingspage";
import { flush } from "./_taskkit";
import {
    command,
    dialog,
    last,
    menu,
    more,
    names,
    open,
    option,
    picked,
    radio,
    settle,
    under,
} from "./_translatemodels";
import { mountToBody } from "./helpers";

const tryIt = (name: string) => option(name).querySelector("button")!;
const heads = () => all(".mod-head h3").map((el) => el.textContent);
const warned = () => q(".set-alert")?.textContent;
const press = async (el: Element, key: string) => {
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, altKey: true, bubbles: true }),
    );
    await settle();
};

const openai = (over: Partial<Channel> = {}) =>
    service("p2", {
        name: "OpenAI",
        preset: "openai",
        base_url: "https://api.openai.com/v1",
        models: [entry("gpt-6-mini"), entry("gpt-6")],
        priority: 5,
        ...over,
    });

let fake: Fake;
const start = async (
    channels: Channel[],
    route?: ChannelRoute,
    before?: Partial<Fake>,
) => {
    fake = await open(mocks, channels, route, before);
};
beforeEach(() => void vi.resetAllMocks());

describe("清单", () => {
    it("只列启用的模型，写人看得懂的名称，原名、思考强度和真实翻译的快慢在下面", async () => {
        await start(
            [
                helper({
                    models: [
                        entry("gemini-helium-high"),
                        entry("gpt-6.3-astra", { reasoning_effort: "high" }),
                        entry("claude-local", { enabled: false }),
                    ],
                }),
            ],
            { channel_id: "mac", model: "gemini-helium-high" },
        );
        expect(names()).toEqual([
            "Gemini Helium（Antigravity）",
            "GPT-6.3 Astra（Codex）",
        ]);
        expect(under("Gemini Helium（Antigravity）")[0]).toBe(
            "gemini-helium-high",
        );
        expect(under("GPT-6.3 Astra（Codex）")[0]).toBe(
            "gpt-6.3-astra · 思考强度高",
        );
        expect(picked()).toEqual(["Gemini Helium（Antigravity）"]);
        expect(warned()).toBeUndefined();
    });

    it("选着的出错时会换用别的，说明里写明；选着本机助手、没有别的可换时不写", async () => {
        const note = () => q(".set-note")!.textContent;
        const words = "它出错时可能临时换用别的";
        const off = entry("deepseek-reasoner", { enabled: false });
        await start(
            [
                helper(),
                service("p1", { models: [entry("deepseek-chat"), off] }),
            ],
            { channel_id: "p1", model: "deepseek-chat" },
        );
        expect(note()).not.toContain(words);
        await start([helper(), service("p1"), openai()], {
            channel_id: "p1",
            model: "deepseek-chat",
        });
        expect(note()).toContain(words);
        radio("Claude Code").click();
        await settle();
        expect(note()).not.toContain(words);
    });

    it("译过论文的写出最近的篇数和快慢", async () => {
        const past = {
            channel_id: "p1",
            model: "deepseek-chat",
            tasks: 17,
            readable: 16,
            failed: 1,
            avg_duration_s: 236,
            calls: 900,
            retries: 3,
            truncated_calls: 0,
            last_success_at: null,
            last_failure_at: null,
        };
        await start([service("p1")], undefined, { history: [past] });
        expect(under("DeepSeek Chat")[0]).toBe(
            "deepseek-chat · 最近17篇，平均4分钟一篇，1篇没有译成",
        );
    });

    it("右边写上次试的快慢和时间，没有试过、没有通过的也照实写", async () => {
        await start([
            openai({
                last_probe: report({
                    "gpt-6-mini": answer({ latency_s: 0.84 }),
                    "gpt-6": answer({
                        verdict: "http_error",
                        detail: "HTTP 402: {}",
                    }),
                }),
                models: [entry("gpt-6-mini"), entry("gpt-6"), entry("o3")],
            }),
        ]);
        expect(last("GPT-6 Mini")).toBe("0.8秒一句刚刚");
        expect(last("o3")).toBe("还没试过");
        expect(last("GPT-6")).toBe("没有通过刚刚");
        expect(under("GPT-6")).toEqual(["gpt-6", "余额不足。"]);
    });

    it("服务按先后排；自动选择只在有它能用的服务时出现", async () => {
        await start([openai(), helper({ priority: 20 }), service("p1")], {
            channel_id: "mac",
            model: "claude-local",
        });
        expect(heads()).toEqual(["本机助手", "DeepSeek", "OpenAI"]);
        expect(names()[0]).toBe("自动选择");
        expect(under("自动选择")).toEqual([
            "从上往下，用第一个能用的；“本机助手”不参加",
        ]);

        await command(more("DeepSeek"), "停用");
        await command(more("OpenAI"), "停用");
        expect(names()).not.toContain("自动选择");
    });

    it("改过名字的服务，各处都用改过的那个名字", async () => {
        await start([openai(), helper({ name: "书房那台", priority: 20 })]);
        expect(heads()).toEqual(["书房那台", "OpenAI"]);
        expect(under("自动选择")[0]).toBe(
            "从上往下，用第一个能用的；“书房那台”不参加",
        );
        await command(more("书房那台"), "停用");
        expect(lastToast()?.text).toBe("停用了“书房那台”");
        // 已经停用的，不用再说它不参加
        expect(under("自动选择")[0]).toBe("从上往下，用第一个能用的");
    });
});

describe("选一个", () => {
    const pinned = { channel_id: "p2", model: "gpt-6-mini" };

    it("点一下马上选中，存进设置", async () => {
        await start([openai()], pinned);
        radio("GPT-6").click();
        expect(picked()).toEqual(["GPT-6"]);
        await settle();
        expect(fake.route).toEqual({ channel_id: "p2", model: "gpt-6" });
        expect(picked()).toEqual(["GPT-6"]);
    });

    it("等服务答复时，不说刚选的这个不能用", async () => {
        await start([openai()], pinned);
        radio("GPT-6").click();
        expect(warned()).toBeUndefined();
        expect(last("GPT-6")).toBe("还没试过");
        await settle();
        radio("自动选择").click();
        expect(under("自动选择")).toHaveLength(1);
        await settle();
        expect(under("自动选择")[1]).toBe("现在是GPT-6 Mini");
    });

    it("没有存上时退回原来的，并说出原因", async () => {
        await start([openai()], pinned);
        mocks.setChannelRoute.mockRejectedValueOnce(
            new ApiError(500, "磁盘满了"),
        );
        radio("GPT-6").click();
        await settle();
        expect(picked()).toEqual(["GPT-6 Mini"]);
        expect(lastToast()).toMatchObject({
            kind: "err",
            text: "没有存上：磁盘满了",
        });
    });

    it("连着换两次，中间不会跳回去，最后存的是后一次", async () => {
        await start([openai(), service("p1")], pinned);
        const save = mocks.setChannelRoute.getMockImplementation()!;
        let go!: () => void;
        const held = new Promise<void>((resolve) => (go = resolve));
        mocks.setChannelRoute.mockImplementationOnce(async (route) => {
            await held;
            return save(route);
        });
        radio("GPT-6").click();
        radio("DeepSeek Chat").click();
        go();
        for (let i = 0; i < 6; i++) {
            expect(picked()).toEqual(["DeepSeek Chat"]);
            await flush();
        }
        expect(fake.route.channel_id).toBe("p1");
    });

    it("自动选择时写出现在用的是哪一个", async () => {
        await start([openai(), service("p1")], pinned);
        radio("自动选择").click();
        await settle();
        expect(fake.route.channel_id).toBe("auto");
        expect(under("自动选择")).toContain("现在是DeepSeek Chat");
    });
});

describe("选着的用不了时", () => {
    const pinned = { channel_id: "p2", model: "gpt-6" };

    it.each([
        [
            "模型停用了",
            {
                models: [
                    entry("gpt-6", { enabled: false }),
                    entry("gpt-6-mini"),
                ],
            },
            "选着的“GPT-6”已经停用或删掉了。现在用的是GPT-6 Mini。",
        ],
        [
            "整个服务停用了",
            { enabled: false },
            "选着的“GPT-6”已经停用或删掉了。请在下面选一个。",
        ],
    ])("%s", async (_, over, text) => {
        await start([openai(over)], pinned);
        expect(warned()).toBe(text);
    });

    const quick = {
        last_probe: report({
            "gpt-6-mini": answer({ latency_s: 0.8 }),
            "gpt-6": answer({ latency_s: 1.8 }),
        }),
    };

    it("连着出错停几分钟时，这个服务的模型都写暂停中，试一下能用就马上恢复", async () => {
        await start([openai(quick), service("p1")], pinned, {
            cooling: ["p2"],
        });
        expect(warned()).toBe(
            "GPT-6刚才连着出错，先停几分钟。试一下能用的话，马上恢复。",
        );
        expect(["GPT-6", "GPT-6 Mini", "DeepSeek Chat"].map(last)).toEqual([
            "暂停中刚刚试过",
            "暂停中刚刚试过",
            "还没试过",
        ]);

        tryIt("GPT-6").click();
        expect(last("GPT-6")).toBe("正在试…");
        await settle();
        expect(warned()).toBeUndefined();
        expect(last("GPT-6")).toBe("1.2秒一句刚刚");
        expect(last("GPT-6 Mini")).toBe("0.8秒一句刚刚");
    });

    it("停着的又试一次还是不行，写出原因，仍是暂停中", async () => {
        await start([openai(quick)], pinned, { cooling: ["p2"] });
        fake.answers["gpt-6"] = answer({
            verdict: "http_error",
            detail: "HTTP 402: {}",
        });
        tryIt("GPT-6").click();
        await settle();
        expect(last("GPT-6")).toBe("暂停中刚刚试过");
        expect(under("GPT-6").at(-1)).toBe("余额不足。");
    });

    it("只有选着的这一个模型出错时，只有它写暂停中，并说明现在改用哪个", async () => {
        await start([openai(quick)], pinned, { stuck: ["gpt-6"] });
        expect(warned()).toBe("GPT-6暂时不能用。现在用的是GPT-6 Mini。");
        expect(last("GPT-6")).toBe("暂停中刚刚试过");
        expect(last("GPT-6 Mini")).toBe("0.8秒一句刚刚");
    });

    it("自动选择找不到能用的，说明新的翻译会失败", async () => {
        await start([helper()]);
        expect(warned()).toBe("没有能自动选的模型，新的翻译会失败。");
    });
});

describe("试一下", () => {
    it("打开时不会自己去试；点了才试，结果写在这一行", async () => {
        await start([service("p1")]);
        expect(mocks.probeChannel).not.toHaveBeenCalled();

        let reply!: (its: ProbeModelReport) => void;
        fake.answers["deepseek-chat"] = new Promise((r) => (reply = r));
        tryIt("DeepSeek Chat").click();
        expect(last("DeepSeek Chat")).toBe("正在试…");
        expect(waiting(tryIt("DeepSeek Chat"))).toBe(true);
        tryIt("DeepSeek Chat").click();
        expect(mocks.probeChannel).toHaveBeenCalledOnce();
        reply(answer({ latency_s: 2.34 }));
        await settle();
        expect(last("DeepSeek Chat")).toBe("2.3秒一句刚刚");
        expect(waiting(tryIt("DeepSeek Chat"))).toBe(false);
    });

    it("全部试一下时一个个分开问，先答完的先显示，慢的不拖着别的", async () => {
        const slow = new Promise<ProbeModelReport>(() => {});
        await start([openai()]);
        fake.answers["gpt-6"] = slow;
        await command(more("OpenAI"), "全部试一下");
        expect(last("GPT-6 Mini")).toBe("1.2秒一句刚刚");
        expect(last("GPT-6")).toBe("正在试…");
        expect(
            mocks.probeChannel.mock.calls.map(([ask]) => ask.models),
        ).toEqual([["gpt-6-mini"], ["gpt-6"]]);
    });

    it("模型再多，同时也只问三个，答完一个再问下一个；正在试的不重复问", async () => {
        const five = ["o1", "o2", "o3", "o4", "o5"];
        await start([openai({ models: five.map((name) => entry(name)) })]);
        const replies = new Map<string, (its: ProbeModelReport) => void>();
        for (const name of five)
            fake.answers[name] = new Promise((r) => replies.set(name, r));
        const asked = () =>
            mocks.probeChannel.mock.calls.map(([ask]) => ask.models[0]);
        tryIt("o2").click();
        await command(more("OpenAI"), "全部试一下");
        expect(asked()).toEqual(["o2", "o1", "o3", "o4"]);
        expect(last("o5")).toBe("正在试…");
        replies.get("o3")!(answer());
        await settle();
        expect(asked()).toEqual(["o2", "o1", "o3", "o4", "o5"]);
    });

    it("问不到服务时说出原因，这一行恢复原样", async () => {
        await start([service("p1")]);
        mocks.probeChannel.mockRejectedValueOnce(new ApiError(500, "坏了"));
        tryIt("DeepSeek Chat").click();
        await settle();
        expect(lastToast()?.text).toBe("没有试成：坏了");
        expect(last("DeepSeek Chat")).toBe("还没试过");
    });
});

describe("一个服务", () => {
    it.each([
        ["停用了", { enabled: false }, "已停用", "启用"],
        ["没有密钥", { has_api_key: false }, "还没有填密钥", "填写…"],
        ["没有模型", { models: [] }, "没有启用的模型", "选模型…"],
    ])("%s：名称后面写一件要处理的事", async (_, over, text, act) => {
        await start([service("p1", over)]);
        const head = q(".mod-head")!;
        expect(head.querySelector("[role=status]")!.textContent).toBe(text);
        expect(head.querySelector(".ui-pill")!.textContent).toBe(act);
    });

    it("没有密钥的那个轮到了也译不成，所以不说现在用的是它；空着试通了，提醒就没有了", async () => {
        const bare = { has_api_key: false };
        await start([service("p1", bare), helper(bare)]);
        const reminders = () =>
            all(".mod-head [role=status]").map((el) => el.textContent);
        expect(reminders()).toEqual(["还没有填密钥"]);
        expect(warned()).toBe("没有能自动选的模型，新的翻译会失败。");
        expect(under("自动选择")).toHaveLength(1);

        tryIt("DeepSeek Chat").click();
        await settle();
        expect(reminders()).toEqual([]);
        expect(warned()).toBeUndefined();
        expect(under("自动选择")[1]).toBe("现在是DeepSeek Chat");
    });

    it("停用后模型收起来，能撤销", async () => {
        await start([service("p1"), openai()]);
        await command(more("OpenAI"), "停用");
        expect(names()).not.toContain("GPT-6");
        expect(fake.channels.map(({ enabled }) => enabled)).toEqual([
            true,
            false,
        ]);
        expect(lastToast()?.text).toBe("停用了“OpenAI”");
        toast.act(lastToast()!.id);
        await settle();
        expect(names()).toContain("GPT-6");
    });

    it("按「启用」以后这个按钮就不见了，焦点停在旁边的「…」上", async () => {
        await start([service("p1", { enabled: false }), openai()]);
        button("启用").focus();
        button("启用").click();
        await settle();
        expect(fake.channels[0].enabled).toBe(true);
        expect(document.activeElement).toBe(more("DeepSeek"));
    });

    it("上移下移改先后；用键盘挪时焦点跟着走，到头就不动", async () => {
        await start([service("p1"), openai()]);
        more("OpenAI").focus();
        await press(more("OpenAI"), "ArrowUp");
        expect(heads()).toEqual(["OpenAI", "DeepSeek"]);
        expect(document.activeElement).toBe(more("OpenAI"));
        const saves = mocks.putChannels.mock.calls.length;
        await press(more("OpenAI"), "ArrowUp");
        expect(mocks.putChannels).toHaveBeenCalledTimes(saves);

        await command(more("OpenAI"), "下移");
        expect(heads()).toEqual(["DeepSeek", "OpenAI"]);
        // 紧接着做的合成一步，一次就回到最初的先后
        toast.act(lastToast()!.id);
        await settle();
        expect(heads()).toEqual(["DeepSeek", "OpenAI"]);
    });

    it("只有一个服务时，菜单里没有上移和下移", async () => {
        await start([service("p1")]);
        more("DeepSeek").click();
        await settle();
        expect(menu()).toEqual(["编辑…", "全部试一下", "停用", "删除…"]);
    });

    it("改先后、停用都不碰密钥和别的设置", async () => {
        await start([service("p1", { max_concurrency: 7 }), openai()]);
        await command(more("DeepSeek"), "下移");
        const [rows] = mocks.putChannels.mock.calls[0];
        for (const row of rows) {
            expect(row).not.toHaveProperty("api_key");
            expect(row).not.toHaveProperty("clear_credentials");
        }
        expect(fake.channels.find(({ id }) => id === "p1")).toMatchObject({
            max_concurrency: 7,
            has_api_key: true,
        });
    });
});

describe("删除", () => {
    const ask = async (name: string) => {
        await command(more(name), "删除…");
        return dialog();
    };

    it("先问一遍；选着的在里面时提醒之后要另选", async () => {
        await start([service("p1"), openai()], {
            channel_id: "p2",
            model: "gpt-6",
        });
        expect((await ask("DeepSeek")).textContent).toContain(
            "删除“DeepSeek”？",
        );
        expect(q("dialog")!.textContent).not.toContain("现在选着的");
        button("取消").click();
        await settle();
        expect(q("dialog")).toBeNull();
        expect(fake.channels).toHaveLength(2);

        expect((await ask("OpenAI")).textContent).toContain(
            "现在选着的“GPT-6”也在里面，删掉以后请另选一个。",
        );
        button("删除").click();
        await settle();
        expect(heads()).toEqual(["DeepSeek"]);
        expect(q("dialog")).toBeNull();
    });

    it("删掉以后，焦点停在后面那个服务上", async () => {
        await start([service("p1"), openai()]);
        more("DeepSeek").focus();
        await ask("DeepSeek");
        button("删除").click();
        await settle();
        expect(heads()).toEqual(["OpenAI"]);
        expect(document.activeElement).toBe(more("OpenAI"));
    });

    it("没有删掉时，原因写在对话框里，可以再试", async () => {
        await start([service("p1")]);
        const asked = await ask("DeepSeek");
        mocks.putChannels.mockRejectedValueOnce(new ApiError(500, "磁盘满了"));
        button("删除").click();
        await settle();
        expect(asked.querySelector("[role=alert]")!.textContent).toBe(
            "没有删掉：磁盘满了",
        );
        button("删除").click();
        await settle();
        expect(q("dialog")).toBeNull();
        expect(fake.channels).toEqual([]);
    });
});

describe("没有清单时", () => {
    it("一个服务都没有：列出服务商，点一个就开始添加", async () => {
        await start([]);
        expect(q(".set-none")!.textContent).toContain("还没有能用来翻译的模型");
        // 填上密钥就能用的在前，要先在本机装好东西的在后
        expect(
            all(".set-links button").map((each) => each.textContent),
        ).toEqual(["DeepSeek", "OpenAI", "本机助手", "本机网关", "其他"]);
        button("DeepSeek").click();
        await settle();
        expect(dialog().getAttribute("aria-label")).toBe("添加模型服务");
        expect(
            dialog().querySelector<HTMLInputElement>("[aria-label=地址]")!
                .value,
        ).toBe("https://api.deepseek.com");
    });

    it("没有读到：说明并能重试", async () => {
        vi.resetModules();
        const [{ default: Fresh }, { settingsStore: store }] =
            await Promise.all([
                import("../channels/Models"),
                import("../stores/settings"),
            ]);
        serve(mocks, [service("p1")]);
        mocks.getChannels.mockRejectedValueOnce(new Error("down"));
        await store.refreshChannels().catch(() => {});
        mountToBody(() => <Fresh />);
        expect(q("[role=alert]")!.textContent).toContain("没有读到模型清单");
        button("重试").click();
        await settle();
        expect(names()).toContain("DeepSeek Chat");
    });

    it("连着远程服务：这一块不显示", async () => {
        serve(mocks);
        mocks.getChannels.mockRejectedValue(new ApiError(403, "forbidden"));
        await settingsStore.refreshChannels();
        const root = mountToBody(() => <Models />);
        expect(root.textContent).toBe("");
    });
});
