// 编辑模型服务时的规矩：换服务商带来什么、送出去的是什么、拿哪个密钥去试；
// 以及试出来的结果怎样写给人看。

import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => (key === "texlate-lang" ? "zh" : null),
        setItem: () => {},
    });
});

import {
    access,
    asSaved,
    atMost,
    bareName,
    basis,
    draftModel,
    draftOf,
    keyGoesTo,
    keyless,
    newDraft,
    problem,
    switchPreset,
    toEntry,
    toWrite,
    type Draft,
} from "../channels/draft";
import { lastOutcome, outcomeOf, pace, record } from "../channels/outcome";
import { answer, entry, helper, PRESETS, report, service } from "./_channels";

const pickedNames = (draft: Partial<Draft>) =>
    draft.models?.map(({ model }) => model);

describe("换服务商", () => {
    it("新加一个时，地址、名称、接口格式和模型都照它的样板填好", () => {
        const draft = newDraft(PRESETS, "deepseek");
        expect(draft).toMatchObject({
            id: "",
            name: "DeepSeek",
            base_url: "https://api.deepseek.com",
            protocol: "openai",
            keyFrom: "typed",
        });
        expect(pickedNames(draft)).toEqual(["deepseek-chat"]);
    });

    it("环境变量里已经有这家的密钥，就不要人再填一次", () => {
        expect(newDraft(PRESETS, "openai")).toMatchObject({
            keyFrom: "env",
            key_env: "OPENAI_API_KEY",
        });
    });

    it("再换一家时，没动过的跟着换，人改过的留着", () => {
        const draft = {
            ...newDraft(PRESETS, "deepseek"),
            name: "我的密钥",
            models: [draftModel({ model: "自己加的" })],
        };
        const change = switchPreset(draft, PRESETS, "openai");
        expect(change.base_url).toBe("https://api.openai.com/v1");
        expect(change).not.toHaveProperty("name");
        expect(change).not.toHaveProperty("models");
        const proxied = { ...draft, base_url: "https://proxy.test/v1" };
        expect(switchPreset(proxied, PRESETS, "openai")).not.toHaveProperty(
            "base_url",
        );
    });

    it("已经存过的，换服务商不动它的模型和密钥从哪里来", () => {
        const change = switchPreset(draftOf(service("p1")), PRESETS, "openai");
        expect(change).not.toHaveProperty("models");
        expect(change).not.toHaveProperty("keyFrom");
    });
});

describe("送出去的样子", () => {
    it("前后的空格去掉，没有名称的模型不送", () => {
        const draft = {
            ...newDraft(PRESETS),
            name: " 试验 ",
            base_url: " https://x.test/v1 ",
            models: [draftModel({ model: " a " }), draftModel()],
        };
        const row = toWrite(draft);
        expect(row).toMatchObject({
            name: "试验",
            base_url: "https://x.test/v1",
        });
        expect(row.models).toEqual([entry("a")]);
        expect(row.id).toBeUndefined();
    });

    it("只填了发送时用的名称，就用它当名称；两个一样时只留一个", () => {
        expect(toEntry(draftModel({ redirect_model: "m" }))).toEqual(
            entry("m"),
        );
        expect(
            toEntry(draftModel({ model: "m", redirect_model: "m" })),
        ).toEqual(entry("m"));
        expect(
            toEntry(draftModel({ model: "快", redirect_model: "m" })),
        ).toEqual(entry("快", { redirect_model: "m" }));
    });

    it.each([
        ["直接填写时只送密钥", { api_key: " sk-1 " }, "sk-1", ""],
        [
            "用环境变量时只送变量名",
            { keyFrom: "env" as const, api_key: "sk-1", key_env: "MY_KEY" },
            "",
            "MY_KEY",
        ],
        [
            "清除时两样都不送",
            { api_key: "sk-1", key_env: "MY_KEY", clear_credentials: true },
            "",
            "",
        ],
    ])("%s", (_, change, api_key, key_env) => {
        const row = toWrite({ ...draftOf(service("p1")), ...change });
        expect(row).toMatchObject({ api_key, key_env });
        expect(!!row.clear_credentials).toBe("clear_credentials" in change);
    });

    it("还不能存时说出缺什么", () => {
        const draft = newDraft(PRESETS, "deepseek");
        expect(problem(draft)).toBe("");
        expect(problem({ ...draft, base_url: " " })).toBe("还差地址");
        expect(
            problem({
                ...draft,
                models: [
                    draftModel({ model: "a" }),
                    draftModel({ redirect_model: "a" }),
                ],
            }),
        ).toBe("有两个模型都叫“a”");
    });

    it.each([
        ["", null],
        ["0", null],
        ["很多", null],
        ["5", 5],
        ["999", 64],
    ])("同时请求数填“%s”得到 %s", (raw, value) => {
        expect(atMost(raw)).toBe(value);
    });

    it("去掉名称里斜杠前面的部分", () => {
        expect(bareName("openai/gpt-6-mini")).toBe("gpt-6-mini");
        expect(bareName("gpt-6-mini")).toBe("gpt-6-mini");
    });
});

describe("拿什么密钥去试", () => {
    const saved = service("p1");
    const from = (change: Partial<Draft> = {}) =>
        access({ ...draftOf(saved), ...change }, saved);

    it("什么也没改时，用服务存着的；刚输入了新的就用新的", () => {
        expect(from()).toEqual({ saved });
        expect(from({ api_key: " sk-new " })).toEqual({ key: "sk-new" });
    });

    it("换了地址或要清除密钥，存着的就不能用了", () => {
        expect(from({ base_url: "https://elsewhere.test" })).toBeUndefined();
        expect(from({ protocol: "anthropic" })).toBeUndefined();
        expect(from({ clear_credentials: true })).toBeUndefined();
        expect(from({ keyFrom: "env", key_env: "OTHER_KEY" })).toBeUndefined();
    });

    it("存着的密钥会跟着去新地址时，说出是哪台主机；另填、清掉或改用环境变量就不会", () => {
        const goes = (change: Partial<Draft>) =>
            keyGoesTo({ ...draftOf(saved), ...change }, saved);
        const base_url = "https://elsewhere.test/v1";
        expect(goes({ base_url })).toBe("elsewhere.test");
        expect(goes({})).toBe("");
        expect(goes({ base_url: `${saved.base_url}/v1/` })).toBe("");
        expect(goes({ base_url: "还没写完" })).toBe("");
        expect(goes({ base_url, api_key: "sk-new" })).toBe("");
        expect(goes({ base_url, clear_credentials: true })).toBe("");
        expect(goes({ base_url, keyFrom: "env", key_env: "K" })).toBe("");
        const draft = { ...draftOf(saved), base_url };
        expect(keyGoesTo(draft, { ...saved, has_api_key: false })).toBe("");
        expect(keyGoesTo(draft)).toBe("");
    });

    it("本机的服务不填密钥也能试，送的和翻译时一样；内建网关要先填", () => {
        const base_url = "http://127.0.0.1:8000/v1";
        expect(from({ base_url })).toEqual({ key: "not-needed" });
        expect(from({ base_url, preset: "gateway" })).toBeUndefined();
    });

    it.each([
        ["http://localhost:1234", true],
        ["http://127.0.0.1:8000/v1", true],
        ["http://[::1]:8000", true],
        ["http://100.101.2.3:8000", true],
        ["https://box.tail1234.ts.net", true],
        ["http://100.200.2.3:8000", false],
        ["https://api.deepseek.com", false],
        ["还没写完", false],
    ])("%s 多半不看密钥：%s", (base_url, free) => {
        expect(keyless({ preset: "custom", base_url })).toBe(free);
    });

    it("模型改过发送时用的名称或思考强度，按存着的去试就不作数", () => {
        const [row] = draftOf(saved).models;
        expect(asSaved({ ...row, enabled: false }, saved)).toBe(true);
        expect(asSaved({ ...row, redirect_model: "x" }, saved)).toBe(false);
        expect(asSaved({ ...row, reasoning_effort: "high" }, saved)).toBe(
            false,
        );
    });

    it("只有影响回答的设置改了，之前试的结果才作废", () => {
        const draft = draftOf(saved);
        const before = basis(draft, entry("a"));
        const same = (change: Partial<Draft>, its = entry("a")) =>
            basis({ ...draft, ...change }, its) === before;
        expect(same({ name: "改了名", max_concurrency: 2 })).toBe(true);
        expect(same({}, entry("快", { redirect_model: "a" }))).toBe(true);
        expect(same({ api_key: "sk-2" })).toBe(false);
        expect(same({ base_url: "https://x.test" })).toBe(false);
        expect(same({}, entry("a", { reasoning_effort: "low" }))).toBe(false);
    });
});

describe("结果写给人看", () => {
    const why = (
        verdict: Parameters<typeof answer>[0],
        preset = "deepseek",
        stage1 = {},
    ) => outcomeOf(answer(verdict), report({}, stage1).stage1, { preset }).why;

    it.each([
        ["auth_failed", "", "密钥不对，或者没有权限。"],
        ["timeout", "", "等了25秒没有等到回答。"],
        ["placeholder_lost", "", "译文丢了公式或引文的位置，不适合翻译论文。"],
        ["http_error", "HTTP 402: {}", "余额不足。"],
        [
            "http_error",
            "HTTP 429: {}",
            "请求太多，或者额度用完了，过一会儿再试。",
        ],
        [
            "http_error",
            'HTTP 404: {"error":{"message":"no such model: x"}}',
            "服务里没有这个模型，检查它的名称。服务的回答：no such model: x",
        ],
        ["http_error", "HTTP 400: {}", "服务拒绝了请求（HTTP\u00a0400）。"],
        ["http_error", "HTTP 503: <html>", "服务出错了（HTTP\u00a0503）。"],
    ] as const)("%s %s", (verdict, detail, text) => {
        expect(why({ verdict, detail })).toBe(text);
    });

    it("服务的回答只取写给人看的那一句，截断了也能读，太长就收短", () => {
        const said = (message: string) =>
            why({
                verdict: "http_error",
                detail: `HTTP 500: {"error":{"message":"${message}`,
            }).split("服务的回答：")[1];
        expect(said("模型正在加\\u8f7d，请稍")).toBe("模型正在加载，请稍");
        expect(said("模型正在加载\\u8f")).toBe("模型正在加载");
        expect(said("写法不合规矩的 \\x41")).toBe("写法不合规矩的 \\x41");
        const long = `HTTP 500: {"message":"${"很长".repeat(200)}"}`;
        expect(why({ verdict: "http_error", detail: long }).endsWith("…")).toBe(
            true,
        );
    });

    it("连服务都没连上时，每个模型都写那一步的原因", () => {
        expect(
            why({ verdict: "skipped" }, "deepseek", { verdict: "unreachable" }),
        ).toBe("没有连上，检查地址和网络。");
    });

    it("本机助手的原因照它说的写，去掉开头的命令名", () => {
        expect(
            why(
                {
                    verdict: "http_error",
                    detail: 'HTTP 502: {"error":{"message":"codex 额度用完了，1 月 5 日恢复"}}',
                },
                "local-agent",
            ),
        ).toBe("额度用完了，1月5日恢复");
        expect(why({ verdict: "unreachable" }, "local-agent")).toBe(
            "没有连上，这台Mac上负责转交的程序没有在运行。",
        );
    });

    it("译出来的那句话里，记号换回公式和引文", () => {
        const { sample, ok } = outcomeOf(
            answer({
                sample: "[[MATH_1]] 范数满足 [[MATH_2]] \\le 1；参见 [[CITE_1]]。",
            }),
            undefined,
            { preset: "deepseek" },
        );
        expect(ok).toBe(true);
        expect(sample).toBe("ℓ₂ 范数满足 ‖x‖ ≤ 1；参见 [1]。");
    });

    it("存着的结果按模型的名称取，没有试过的为空", () => {
        const channel = helper({
            last_probe: report({ "claude-local": answer({ latency_s: 2.3 }) }),
        });
        expect(lastOutcome(channel, "claude-local")?.seconds).toBe(2.3);
        expect(lastOutcome(channel, "gemini-helium-high")).toBeUndefined();
        // 与对象自带的属性同名也不会认错
        expect(lastOutcome(channel, "constructor")).toBeUndefined();
    });

    it.each([
        [0.02, "0.1秒一句"],
        [1.24, "1.2秒一句"],
        [9.96, "10秒一句"],
        [12.4, "12秒一句"],
    ])("%s 秒写成 %s", (seconds, text) => {
        expect(pace(seconds)).toBe(text);
    });

    it("真实翻译的记录写篇数、快慢，有失败的才提", () => {
        const past = {
            channel_id: "mac",
            model: "m",
            tasks: 17,
            readable: 17,
            failed: 0,
            avg_duration_s: 236,
            calls: 0,
            retries: 0,
            truncated_calls: 0,
            last_success_at: null,
            last_failure_at: null,
        };
        expect(record(past)).toBe("最近17篇，平均4分钟一篇");
        expect(record({ ...past, avg_duration_s: 20, failed: 2 })).toBe(
            "最近17篇，平均不到1分钟一篇，2篇没有译成",
        );
    });
});
