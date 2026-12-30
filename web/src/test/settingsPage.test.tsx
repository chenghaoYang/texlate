// @vitest-environment jsdom
// 设置页：改了立即生效、没存上就退回并说明；连着远程服务、读不到设置的时候显示什么；
// 怎样在各类之间走动；键盘、高级与关于这几类各自写着什么。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        health: vi.fn(),
        getSettings: vi.fn(),
        putSettings: vi.fn(),
        getChannels: vi.fn(),
        getChannelPresets: vi.fn(),
        channelRuntime: vi.fn(),
        agentTrials: vi.fn(),
        glossary: vi.fn(),
        storage: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import { api, ApiError } from "../api/client";
import Settings from "../pages/Settings";
import { hrefOf, navigate, parseHash, route } from "../router";
import {
    currentSection,
    SECTIONS,
    SETTING_ITEMS,
    settingRoute,
} from "../settings/items";
import Palette from "../shell/palette/Palette";
import { settingsStore } from "../stores/settings";
import { PAPER_THEME_IDS } from "../theme/catalog";
import { applyInterfaceTheme, paperTheme, uiTheme } from "../theme/preferences";
import { openPalette } from "../ui/commands";
import { singleKeys } from "../ui/keys";
import {
    all,
    button,
    choose,
    fill,
    flush,
    lastToast,
    open,
    press,
    q,
    row,
    SAVED,
    serveSettings,
    toggle,
    turnTo,
    type,
} from "./_settingspage";
import { EMPTY_CHANNELS } from "./_homekit";
import { mountToBody } from "./helpers";

beforeEach(() => serveSettings(mocks));

describe("改了立即生效", () => {
    const paragraphs = () =>
        row("concurrency").querySelector<HTMLInputElement>("input")!;

    it("段落数超过上限时夹到 16，小于 1 时夹到 1", async () => {
        await open("advanced");
        fill(paragraphs(), "99");
        await flush();
        expect(mocks.putSettings).toHaveBeenLastCalledWith({ concurrency: 16 });
        expect(paragraphs().value).toBe("16");

        fill(paragraphs(), "0");
        await flush();
        expect(mocks.putSettings).toHaveBeenLastCalledWith({ concurrency: 1 });
        expect(paragraphs().value).toBe("1");
    });

    it("段落数留空或填了别的字就保持原样，什么也不送", async () => {
        await open("advanced");
        for (const text of ["", "很多"]) {
            fill(paragraphs(), text);
            expect(paragraphs().value).toBe("3");
        }
        expect(mocks.putSettings).not.toHaveBeenCalled();
    });

    it("加减按钮与上下键一次改一，到头就不能再点", async () => {
        await open("advanced");
        const [less, more] = row("concurrency").querySelectorAll("button");
        more.click();
        press(paragraphs(), "ArrowUp");
        press(paragraphs(), "ArrowDown");
        await flush();
        expect(mocks.putSettings.mock.calls).toEqual([
            [{ concurrency: 4 }],
            [{ concurrency: 5 }],
            [{ concurrency: 4 }],
        ]);
        fill(paragraphs(), "1");
        await flush();
        expect(less.disabled).toBe(true);
        expect(more.disabled).toBe(false);
    });

    it("每次只送改了的那一项，不会带上端点和密钥", async () => {
        await open("advanced");
        choose(row("engine").querySelector("select")!, "xelatex");
        await flush();
        await turnTo("translation");
        toggle("guidance").click();
        await flush();
        await turnTo("general");
        choose(row("target").querySelector("select")!, "en");
        toggle("daily").click();
        await flush();
        expect(mocks.putSettings.mock.calls).toEqual([
            [{ engine: "xelatex" }],
            [{ context_guidance: false }],
            [{ target_lang: "en" }],
            [{ explore_daily: true }],
        ]);
    });

    it("没存上时退回原来的值，并说出原因", async () => {
        await open("translation");
        mocks.putSettings.mockRejectedValueOnce(new ApiError(500, "磁盘满了"));
        toggle("guidance").click();
        expect(settingsStore.settings()?.context_guidance).toBe(false);
        await flush();
        expect(toggle("guidance").checked).toBe(true);
        expect(lastToast()).toMatchObject({
            kind: "err",
            text: "没有存上：磁盘满了",
        });
    });

    it("服务不认识的设置会点名提醒", async () => {
        await open("translation");
        mocks.putSettings.mockResolvedValueOnce({
            ...SAVED,
            ignored: ["context_guidance"],
        });
        toggle("guidance").click();
        await flush();
        expect(lastToast()?.text).toContain("context_guidance");
    });
});

describe("看不到或改不了的时候", () => {
    it("读不到设置时说明原因、不摆出缺省值，重试后恢复", async () => {
        mocks.getSettings.mockRejectedValue(new Error("down"));
        // 设置在整个应用里只有一份，换一套新模块才是“从来没读到过”
        vi.resetModules();
        const [{ default: Fresh }, { navigate }] = await Promise.all([
            import("../pages/Settings"),
            import("../router"),
        ]);
        navigate({ page: "settings", section: "general" });
        await flush();
        mountToBody(() => <Fresh />);
        await flush();
        await flush();
        expect(q("[role=alert]")?.textContent).toContain("没有读到设置");
        // 只存在这台电脑上的照样能改，由服务保存的一项也不摆
        expect(row("scheme").querySelector("input")).not.toBeNull();
        expect(row("target").querySelector("select")).toBeNull();
        for (const section of ["translation", "storage", "advanced"] as const) {
            navigate({ page: "settings", section });
            await flush();
            expect(q(".set-pane :is(input, select)"), section).toBeNull();
        }

        mocks.getSettings.mockResolvedValue({ ...SAVED });
        button("重试").click();
        await vi.waitFor(() => expect(row("concurrency")).not.toBeNull());
        expect(q("[role=alert]")).toBeNull();
    });

    it("连着远程服务时不去问渠道、助手、术语表与存储，翻译设置只读，纸色仍能换", async () => {
        mocks.health.mockResolvedValue({ ok: true, db: true, queue_depth: 0 });
        // 上一条留下的是本机服务，先认出现在这一个
        await settingsStore.refresh();
        await open("general");
        expect(q("[role=status]")?.textContent).toContain("远程服务");
        expect(row("target").querySelector("select")!.disabled).toBe(true);
        expect(row("assistant")).toBeNull();
        expect(row("daily")).toBeNull();

        for (const section of ["translation", "storage", "advanced"] as const) {
            await turnTo(section);
            const live = all<HTMLInputElement>(
                ".set-pane :is(input, select)",
            ).filter((el) => !el.disabled);
            expect(live, section).toEqual([]);
        }
        for (const asked of [
            mocks.getChannels,
            mocks.getChannelPresets,
            mocks.agentTrials,
            mocks.glossary,
            mocks.storage,
        ])
            expect(asked).not.toHaveBeenCalled();

        await turnTo("reading");
        const before = paperTheme.get();
        q<HTMLInputElement>('.tiles-paper input[value="sepia"]')!.click();
        expect(paperTheme.get()).toBe("sepia");
        paperTheme.set(before);
    });
});

describe("在各类之间走动", () => {
    it("分类只占一个 Tab 位，上下键直接换类，后退不会一类一类地退", async () => {
        await open("general");
        const links = () => all(".set-nav a");
        const stops = () =>
            links().filter((link) => link.getAttribute("tabindex") === "0");
        expect(links()).toHaveLength(SECTIONS.length);
        expect(stops()).toEqual([links()[0]]);

        const steps = history.length;
        press(links()[0], "ArrowDown");
        await vi.waitFor(() => expect(row("floatbar")).not.toBeNull());
        expect(stops()).toEqual([links()[1]]);
        expect(document.activeElement).toBe(links()[1]);
        expect(history.length).toBe(steps);

        press(links()[1], "ArrowUp");
        await flush();
        press(links()[0], "ArrowUp");
        await flush();
        expect(route()).toEqual({ page: "settings", section: "general" });
    });

    it("每一项都有自己的地址，写进链接再读出来不变，在那一类里也找得到", async () => {
        await open("general");
        for (const { id, section } of SETTING_ITEMS) {
            const to = settingRoute(id);
            expect(hrefOf(to)).toBe(`#/settings/${section}/${id}`);
            expect(parseHash(hrefOf(to))).toEqual(to);
            if (currentSection() !== section) await turnTo(section);
            expect(row(id), id).not.toBeNull();
        }
    });

    it("从别处直接去某一项：翻到那一类，焦点落在它的控件上，亮一下就好", async () => {
        const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
        await open("general");
        const steps = history.length;
        navigate(settingRoute("engine"));
        await vi.waitFor(() =>
            expect(document.activeElement).toBe(
                row("engine")?.querySelector("select"),
            ),
        );
        expect(row("engine").dataset.lit).toBe("");
        expect(scroll.mock.contexts).toEqual([row("engine")]);
        // 地址换回这一类：只多一步历史，后退就回到原处
        expect(route()).toEqual({ page: "settings", section: "advanced" });
        expect(history.length).toBe(steps + 1);
        await vi.waitFor(
            () => expect(row("engine").dataset.lit).toBeUndefined(),
            { timeout: 2000 },
        );
    });

    it("焦点落在选着的那一个上，不一定是第一个", async () => {
        const before = uiTheme.get();
        uiTheme.set("dark");
        await open("translation");
        navigate(settingRoute("scheme"));
        await vi.waitFor(() =>
            expect(document.activeElement).toBe(
                row("scheme")?.querySelector('input[value="dark"]'),
            ),
        );
        uiTheme.set(before);
    });

    it("等服务答复才画出来的那一项，画出来以后再指给人看", async () => {
        let answer!: (view: object) => void;
        mocks.getChannels.mockReturnValue(
            new Promise((resolve) => (answer = resolve)),
        );
        // 清单在整个应用里只有一份，换一套新模块才是还没读到过
        vi.resetModules();
        const [{ default: Fresh }, { navigate }] = await Promise.all([
            import("../pages/Settings"),
            import("../router"),
        ]);
        navigate(settingRoute("services"));
        await flush();
        mountToBody(() => <Fresh />);
        await new Promise((done) => setTimeout(done, 80));
        expect(q(".set-nav a[aria-current]")?.textContent).toBe("高级");
        expect(row("services")).toBeNull();
        answer(EMPTY_CHANNELS);
        await vi.waitFor(() => expect(row("services")?.dataset.lit).toBe(""));
    });

    it("那一项现在没有时，停在它那一类，地址也换回来", async () => {
        await open("general");
        navigate({ page: "settings", section: "about", item: "nothing" });
        await vi.waitFor(
            () =>
                expect(route()).toEqual({ page: "settings", section: "about" }),
            { timeout: 3000 },
        );
        expect(q("[data-lit]")).toBeNull();
    });

    it("在命令面板里选一项设置，直接停在那一行", async () => {
        vi.spyOn(api, "asks").mockResolvedValue({
            papers: {},
            threads: [],
            suggestions: [],
        });
        vi.spyOn(api, "discoverSearch").mockResolvedValue([]);
        await turnTo("general");
        mountToBody(() => (
            <>
                <Settings />
                <Palette />
            </>
        ));
        openPalette();
        await flush();
        const field = q<HTMLInputElement>(".palette input")!;
        type(field, "并发");
        await flush();
        press(field, "Enter");
        await vi.waitFor(() =>
            expect(row("concurrency")?.dataset.lit).toBe(""),
        );
        expect(route()).toEqual({ page: "settings", section: "advanced" });
        expect(document.activeElement).toBe(
            row("concurrency").querySelector("input"),
        );
    });
});

describe("阅读", () => {
    it("每种纸色都有小样，“跟随界面”那张随界面颜色变，选了立即用上", async () => {
        const root = document.documentElement;
        const before = [uiTheme.get(), paperTheme.get()] as const;
        await open("reading");
        expect(all(".paper-preview")).toHaveLength(PAPER_THEME_IDS.length);
        const back = (id: string) =>
            q(
                `.tiles-paper [value="${id}"] + .tile-face .paper-preview`,
            )!.style.getPropertyValue("--page-bg-color");
        for (const [scheme, paper, ink] of [
            ["light", "#faf4ed", "#464261"],
            ["dark", "#191724", "#e0def4"],
        ] as const) {
            uiTheme.set(scheme);
            root.style.setProperty("--paper", paper);
            root.style.setProperty("--ink", ink);
            applyInterfaceTheme(root);
            expect(back("auto")).toBe(paper);
            expect(back("none")).toBe("#ffffff");
        }
        q<HTMLInputElement>('.tiles-paper [value="dawn"]')!.click();
        expect(paperTheme.get()).toBe("dawn");
        expect(uiTheme.get()).toBe("dark");
        root.style.removeProperty("--paper");
        root.style.removeProperty("--ink");
        uiTheme.set(before[0]);
        paperTheme.set(before[1]);
    });

    it("选中文字的工具条与句子高亮只是这台电脑上的习惯，不送给服务", async () => {
        await open("reading");
        const kept = () => [
            settingsStore.floatbar(),
            settingsStore.sentAlign(),
        ];
        const [bar, lines] = kept();
        toggle("floatbar").click();
        expect(kept()).toEqual([!bar, lines]);
        toggle("sentences").click();
        expect(kept()).toEqual([!bar, !lines]);
        toggle("floatbar").click();
        toggle("sentences").click();
        await flush();
        expect(mocks.putSettings).not.toHaveBeenCalled();
    });
});

describe("键盘", () => {
    const groups = () => all(".key-list h3").map((h) => h.textContent);

    it("各页的快捷键都列着，能按做什么或按哪个键来找", async () => {
        await open("keyboard");
        expect(groups()).toEqual(
            expect.arrayContaining(["阅读", "论文库", "今日", "提问"]),
        );
        const find = q<HTMLInputElement>(".set-find input")!;
        type(find, "稍后读");
        expect(groups()).toEqual(["论文库", "今日"]);
        type(find, "不存在的操作");
        expect(q(".set-none")?.textContent).toBe("没有对得上的快捷键");
        press(find, "Escape");
        expect(find.value).toBe("");
        expect(groups().length).toBeGreaterThan(4);
    });

    it("关掉单字母快捷键后，列表里的单个字母变灰，带 ⌘ 的不变", async () => {
        await open("keyboard");
        toggle("singleKeys").click();
        expect(singleKeys.get()).toBe("off");
        const off = all(".key-list .off").map((el) => el.textContent);
        expect(off.length).toBeGreaterThan(0);
        expect(off.join()).not.toContain("⌘");
        toggle("singleKeys").click();
        expect(all(".key-list .off")).toEqual([]);
    });
});

it("高级：列出排版工具，缺哪一样、怎么补都写着", async () => {
    await open("advanced");
    expect(
        all("[data-setting=compilers] .set-state").map((el) => el.textContent),
    ).toEqual(["已就绪", "已就绪", "没有安装"]);
    expect(row("compilers").textContent).toContain("texlate doctor");
});

describe("关于", () => {
    it("在浏览器里写服务的版本与提交号，以及它从什么时候起在运行", async () => {
        await open("about");
        expect(q(".set-version")?.textContent).toBe("服务版本1.0（abc）");
        expect(q(".set-pane")!.textContent).toContain("启动，一直在运行");
    });

    it("在 Mac 应用里写应用自己的版本，提交号照旧", async () => {
        const postMessage = vi.fn(async (body: { type: string }) =>
            body.type === "version" ? "0.5.0" : undefined,
        );
        vi.stubGlobal("webkit", {
            messageHandlers: { shell: { postMessage } },
        });
        await open("about");
        expect(q(".set-version")?.textContent).toBe("版本0.5.0（abc）");
    });

    it("服务没有连上时照样有应用的版本，并说出服务不在", async () => {
        mocks.health.mockRejectedValue(new Error("down"));
        vi.stubGlobal("webkit", {
            messageHandlers: { shell: { postMessage: async () => "0.5.0" } },
        });
        await open("about");
        expect(q(".set-version")?.textContent).toBe("版本0.5.0");
        expect(q(".set-row .alert")?.textContent).toBe("没有连上");
    });
});
