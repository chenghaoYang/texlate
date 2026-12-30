// 模型写给人看的名字。

import { expect, it, vi } from "vitest";

vi.hoisted(() => {
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => (key === "texlate-lang" ? "zh" : null),
        setItem: () => {},
    });
});

import { modelName, serviceName, wireName } from "../modelName";

const at = (preset: string) => (model: string) => modelName({ preset }, model);

it("本机助手写出模型和替它跑的程序", () => {
    const name = at("local-agent");
    expect(name("gemini-helium-high")).toBe("Gemini Helium（Antigravity）");
    expect(name("gpt-6.3-astra")).toBe("GPT-6.3 Astra（Codex）");
    expect(name("claude-local")).toBe("Claude Code");
    // 不认识的照一般的写法来
    expect(name("codex-next")).toBe("Codex Next");
});

it.each([
    ["deepseek-chat", "DeepSeek Chat"],
    ["deepseek-v3.2", "DeepSeek V3.2"],
    ["gpt-4o-mini", "GPT-4o Mini"],
    ["gpt-4o-2024-08-06", "GPT-4o"],
    ["claude-haiku-4-5", "Claude Haiku 4.5"],
    ["claude-sonnet-4-5-20250929", "Claude Sonnet 4.5"],
    ["anthropic/claude-sonnet-4.5", "Claude Sonnet 4.5"],
    ["qwen/qwen3-coder:free", "Qwen3 Coder Free"],
    ["qwen2.5-vl-72b-instruct", "Qwen2.5 VL 72B Instruct"],
    ["qwen3-235b-a22b", "Qwen3 235B A22B"],
    ["glm-4.6", "GLM-4.6"],
    ["swe-2-medium", "SWE-2 Medium"],
    ["o3-mini", "o3 Mini"],
    ["hy-mt3-1.8b", "Hy Mt3 1.8B"],
])("接口里的 %s 写成 %s", (model, name) => {
    expect(at("custom")(model)).toBe(name);
});

it("人起的名字照写，不去改大小写", () => {
    for (const name of ["我的快模型", "DeepSeek-V3", "Fast one"])
        expect(at("custom")(name)).toBe(name);
});

it("服务没有改过名字时用界面上的叫法，改过的照写", () => {
    expect(serviceName("本机 Agent")).toBe("本机助手");
    expect(serviceName("Local Gateway")).toBe("本机网关");
    for (const name of ["DeepSeek", "书房那台", "本机 Agent 2"])
        expect(serviceName(name)).toBe(name);
});

it("发给服务的是改名之前的名字", () => {
    const entry = {
        model: "fast",
        redirect_model: "deepseek-chat",
        enabled: true,
        max_concurrency: null,
        reasoning_effort: "",
    };
    expect(wireName(entry)).toBe("deepseek-chat");
    expect(wireName({ ...entry, redirect_model: "" })).toBe("fast");
});
