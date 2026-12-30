// @vitest-environment jsdom
// 设置 › 通用：外观与配色怎么选、由哪个助手来写、什么时候发通知。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        health: vi.fn(),
        getSettings: vi.fn(),
        putSettings: vi.fn(),
        getChannels: vi.fn(),
        getChannelPresets: vi.fn(),
        agentTrials: vi.fn(),
        tryAgent: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import { ApiError } from "../api/client";
import { notices } from "../stores/announce";
import { tryAssistant } from "../stores/assistants";
import { settingsStore } from "../stores/settings";
import { paperTheme, uiPalette, uiTheme } from "../theme/preferences";
import {
    all,
    button,
    flush,
    lastToast,
    LOCAL,
    open,
    q,
    row,
    SAVED,
    serveSettings,
    toggle,
    waiting,
} from "./_settingspage";

beforeEach(async () => {
    serveSettings(mocks);
    notices.set("on");
    // 设置在整个应用里只有一份，上一条留下的先换成这一条的
    await settingsStore.refresh();
});

/** 换一份装了哪些助手、选着哪一个的本机服务 */
async function installed(agents: string[], explore_agent = "claude") {
    mocks.health.mockResolvedValue({ ...LOCAL, agents });
    mocks.getSettings.mockImplementation(async () => ({
        ...SAVED,
        explore_agent,
    }));
    await settingsStore.refresh();
}

describe("由谁来写", () => {
    const options = () => all(".set-option");
    const names = () =>
        options().map(
            (option) =>
                option.querySelector("label > span")!.firstChild!.textContent,
        );
    const state = (at: number) =>
        options()[at].querySelector("[role=status]")!.textContent;
    const note = () => row("assistant").querySelector(".set-note")!.textContent;
    const seconds = (ago: number) => Date.now() / 1000 - ago;

    it("只列装了的，打开页面时不去试；上次试的结果和时间还在", async () => {
        mocks.agentTrials.mockResolvedValue({
            trials: {
                codex: {
                    at: seconds(3 * 3600),
                    seconds: 4,
                    error: "Codex 额度用完了，1 月 5 日 07:43 恢复",
                },
            },
        });
        await open("general");
        expect(names()).toEqual(["Claude Code", "Codex"]);
        expect(state(0)).toBe("还没试过");
        expect(state(1)).toBe("额度用完了，1月5日07:43恢复（3小时前试过）");
        expect(mocks.tryAgent).not.toHaveBeenCalled();
    });

    it("试一下只问一次，等的时候不能再点，结果写在它自己那一行", async () => {
        let answer!: (trial: object) => void;
        mocks.tryAgent.mockImplementation(
            () => new Promise((resolve) => (answer = resolve)),
        );
        await open("general");
        const ask = options()[0].querySelector("button")!;
        ask.click();
        ask.click();
        void tryAssistant("claude");
        expect(mocks.tryAgent).toHaveBeenCalledExactlyOnceWith("claude");
        expect(waiting(ask)).toBe(true);
        expect(state(0)).toContain("正在等它回答");
        expect(waiting(options()[1].querySelector("button")!)).toBe(false);

        answer({ at: seconds(0), seconds: 2.3, error: "" });
        await flush();
        expect(state(0)).toBe("能用，约2秒就有回答（刚刚试过）");
        expect(state(1)).toBe("还没试过");
        expect(waiting(ask)).toBe(false);
    });

    it("服务没有回话时说出原因，那一行恢复原样，还能再试", async () => {
        mocks.tryAgent.mockRejectedValue(new ApiError(502, "服务没有答复"));
        await open("general");
        button("让Codex回答一句话，看能不能用").click();
        await flush();
        expect(lastToast()).toMatchObject({
            kind: "err",
            text: "服务没有答复",
        });
        expect(state(1)).toBe("还没试过");
        expect(waiting(options()[1].querySelector("button")!)).toBe(false);
    });

    it("选中另一个就由它来写，只送这一项", async () => {
        await open("general");
        options()[1].querySelector("input")!.click();
        await flush();
        expect(mocks.putSettings).toHaveBeenCalledExactlyOnceWith({
            explore_agent: "codex",
        });
        expect(options()[1].querySelector("input")!.checked).toBe(true);
    });

    it("选着的试过不能用，那一行标成要处理；没选的不标", async () => {
        const failed = { at: seconds(60), seconds: 1, error: "Codex 没有登录" };
        mocks.agentTrials.mockResolvedValue({
            trials: { claude: failed, codex: failed },
        });
        await open("general");
        const marked = options().map((option) =>
            option.querySelector("[role=status]")!.classList.contains("alert"),
        );
        expect(marked).toEqual([true, false]);
    });

    it("只对核实过的助手说读不到别的文件；Antigravity 会留下对话，也说清楚", async () => {
        await installed(["claude", "agy", "zcode"]);
        await open("general");
        expect(note()).toContain("别的文件它读不到。");
        const kept = options().map((option) =>
            option.textContent.includes("它自己的历史里会留一条对话"),
        );
        expect(kept).toEqual([false, true, false]);

        options()[2].querySelector("input")!.click();
        await flush();
        expect(note()).not.toContain("别的文件它读不到");
        expect(note()).toContain("还没有核实过它是否照做");
    });

    it("选着的那个已经不在这台电脑上，就说出它的名字，请人另选", async () => {
        await installed(["claude", "codex"], "agy");
        await open("general");
        expect(q(".set-alert")?.textContent).toBe(
            "现在选的是Antigravity，这台Mac上已经没有它了。请选一个装了的。",
        );
        expect(q(".set-option input:checked")).toBeNull();
    });

    it("一个都没装时给出安装办法，也不能打开每天撰写", async () => {
        await installed([]);
        await open("general");
        expect(options()).toEqual([]);
        const links = [...row("assistant").querySelectorAll("a")];
        expect(links.map((link) => link.textContent)).toEqual([
            "安装Claude Code",
            "安装Codex",
            "安装Antigravity",
            "安装ZCode",
        ]);
        for (const link of links) {
            expect(link.href).toMatch(/^https:/);
            expect(link.rel).toContain("noopener");
        }
        expect(toggle("daily").disabled).toBe(true);
    });

    it("每天撰写已经开着时，助手没了也能关掉", async () => {
        await installed([]);
        mocks.getSettings.mockResolvedValue({ ...SAVED, explore_daily: true });
        await settingsStore.refresh();
        await open("general");
        expect(toggle("daily").disabled).toBe(false);
        toggle("daily").click();
        await flush();
        expect(mocks.putSettings).toHaveBeenCalledExactlyOnceWith({
            explore_daily: false,
        });
    });
});

describe("翻译完成时通知", () => {
    /** 浏览器的通知权限：现在是什么，问了会变成什么 */
    const browser = (permission: string, answer = "granted") => {
        const requestPermission = vi.fn(async () => {
            now.permission = answer;
        });
        const now = { permission, requestPermission };
        vi.stubGlobal("Notification", now);
        return requestPermission;
    };

    it("在浏览器里，点了才请求权限；允许之后就算打开，再点一下关掉", async () => {
        const ask = browser("default");
        await open("general");
        expect(toggle("notify").checked).toBe(false);
        expect(ask).not.toHaveBeenCalled();
        toggle("notify").click();
        await flush();
        expect(ask).toHaveBeenCalledOnce();
        expect(toggle("notify").checked).toBe(true);
        toggle("notify").click();
        await flush();
        expect(notices.get()).toBe("off");
        expect(toggle("notify").checked).toBe(false);
    });

    it("点了却没有允许，开关退回关着，并说明去哪里改", async () => {
        browser("default", "denied");
        await open("general");
        toggle("notify").click();
        await flush();
        expect(toggle("notify").checked).toBe(false);
        expect(toggle("notify").disabled).toBe(true);
        expect(row("notify").textContent).toContain("浏览器拒绝了");
    });

    it("在Mac应用里被系统关掉时，给出打开系统设置的按钮；改好回来开关就恢复", async () => {
        let permission = "denied";
        const postMessage = vi.fn(async (body: { type: string }) =>
            body.type === "permission" ? permission : undefined,
        );
        vi.stubGlobal("webkit", {
            messageHandlers: { shell: { postMessage } },
        });
        await open("general");
        expect(row("notify").textContent).toContain("系统设置里关掉了");
        expect(toggle("notify").disabled).toBe(true);
        button("打开系统设置").click();
        expect(postMessage).toHaveBeenLastCalledWith({
            type: "notificationSettings",
        });

        permission = "granted";
        window.dispatchEvent(new Event("focus"));
        await flush();
        expect(toggle("notify").checked).toBe(true);
        expect(toggle("notify").disabled).toBe(false);
    });
});

it("外观三选一、配色八选一，选了立即换，配色小样跟着深浅走；阅读器的纸色不受影响", async () => {
    const before = [uiTheme.get(), uiPalette.get(), paperTheme.get()] as const;
    await open("general");
    expect(all(".tiles-scheme .tile")).toHaveLength(3);
    expect(all(".tiles-palette .tile")).toHaveLength(8);
    for (const scheme of ["dark", "light"] as const) {
        q<HTMLInputElement>(`.tiles-scheme [value="${scheme}"]`)!.click();
        expect(uiTheme.get()).toBe(scheme);
        expect(
            all(".set-palette").map((sample) => sample.dataset.theme),
        ).toEqual(Array(8).fill(scheme));
    }
    q<HTMLInputElement>('.tiles-palette [value="flexoki"]')!.click();
    expect(uiPalette.get()).toBe("flexoki");
    expect(paperTheme.get()).toBe(before[2]);
    uiTheme.set(before[0]);
    uiPalette.set(before[1]);
});
