// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        agents: ["claude", "codex", "agy", "zcode"],
        trials: {} as Record<string, unknown>,
        put: vi.fn(),
        ask: vi.fn(),
    };
});
vi.mock("../api/client", async (load) => {
    const real = await load<typeof import("../api/client")>();
    const settings = { explore_agent: "codex" };
    return {
        ...real,
        api: {
            ...real.api,
            health: async () => ({
                ok: true,
                compilers: {},
                agents: mocks.agents,
            }),
            getSettings: async () => ({ ...settings }),
            getChannels: async () => ({ channels: [], service: "missing" }),
            putSettings: mocks.put,
            agentTrials: async () => ({ trials: mocks.trials }),
            tryAgent: mocks.ask,
        },
    };
});

import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { MenuHost } from "../ui/menu";
import SwitchAssistant from "../ui/SwitchAssistant";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const NO_QUOTA = "Codex 额度用完了，1 月 5 日 07:43 恢复";
const works = { at: 1, seconds: 3, error: "" };
const fails = { at: 1, seconds: 3, error: "调用失败" };

const buttons = () =>
    [...document.querySelectorAll("button")].map((b) => b.textContent);
const press = async (label: string) => {
    [...document.querySelectorAll("button")]
        .find((b) => b.textContent === label)!
        .click();
    await flush();
};
const open = async (reason = NO_QUOTA, onRetry = vi.fn()) => {
    mountToBody(() => (
        <>
            <SwitchAssistant reason={reason} agent="codex" onRetry={onRetry} />
            <MenuHost />
        </>
    ));
    await flush();
    return onRetry;
};

beforeEach(async () => {
    mocks.agents = ["claude", "codex", "agy", "zcode"];
    mocks.trials = {};
    mocks.put.mockReset().mockImplementation(async (patch: object) => patch);
    mocks.ask.mockReset();
    await settingsStore.refresh();
});

it("换一个：先存好由谁来写，再重试一次", async () => {
    const retry = await open();
    await press("换Claude Code写");
    expect(mocks.put).toHaveBeenCalledExactlyOnceWith({
        explore_agent: "claude",
    });
    expect(retry).toHaveBeenCalledOnce();
    expect(settingsStore.settings()?.explore_agent).toBe("claude");
    expect(toast.toasts().at(-1)).toMatchObject({
        text: "以后由Claude Code来写",
        action: { href: "#/settings/general/assistant" },
    });
});

it("没有存上就不重试，仍由原来的来写", async () => {
    mocks.put.mockRejectedValue(new Error("磁盘满了"));
    const retry = await open();
    await press("换Claude Code写");
    expect(retry).not.toHaveBeenCalled();
    expect(settingsStore.settings()?.explore_agent).toBe("codex");
    expect(toast.toasts().at(-1)).toMatchObject({
        kind: "err",
        text: "磁盘满了",
    });
});

it("推荐试过能用的，上次没成功的只留在菜单里并注明", async () => {
    mocks.trials = { claude: fails, agy: works };
    const retry = await open();
    expect(buttons()).toEqual(["换Antigravity写", "其他助手…"]);
    await press("其他助手…");
    expect(buttons().slice(-2)).toEqual([
        "Claude Code（上次没有成功）",
        "ZCode",
    ]);
    await press("ZCode");
    expect(mocks.put).toHaveBeenCalledWith({ explore_agent: "zcode" });
    expect(retry).toHaveBeenCalledOnce();
});

it("其余的上次都没成功时不推荐哪一个", async () => {
    mocks.agents = ["codex", "zcode"];
    await settingsStore.refresh();
    mocks.trials = { zcode: fails };
    await open();
    expect(buttons()).toEqual(["换个助手…"]);
});

it("不是助手的问题，或没有别的可换，就什么都不画", async () => {
    await open("找不到原文 PDF，重新翻译这篇后再试");
    expect(buttons()).toEqual([]);
    mocks.agents = ["codex"];
    await settingsStore.refresh();
    await open();
    expect(buttons()).toEqual([]);
});

it("已经改由别的助手来写时不再给按钮，说明这次由它来写", async () => {
    await open();
    await settingsStore.save({ explore_agent: "claude" });
    expect(buttons()).toEqual([]);
    expect(document.body.textContent).toBe("这次由Claude Code来写");
});

it("换过了也不乱说：不是助手的问题，或不知道是谁没写成", async () => {
    await settingsStore.save({ explore_agent: "claude" });
    await open("找不到原文 PDF，重新翻译这篇后再试");
    expect(document.body.textContent).toBe("");
    mountToBody(() => (
        <SwitchAssistant reason="写到一半停了" agent="" onRetry={vi.fn()} />
    ));
    await flush();
    expect(document.body.textContent).toBe("");
});

it("只看上次的结果，从不自己去试", async () => {
    await open();
    expect(mocks.ask).not.toHaveBeenCalled();
});
