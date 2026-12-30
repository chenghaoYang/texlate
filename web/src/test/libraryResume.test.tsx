// @vitest-environment jsdom
// 论文库里没有译成的论文怎么接着译：封面下的说明、右键菜单、简介，以及几篇一起选中时。
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type TaskSnapshot } from "../api/client";
import { settingRoute } from "../settings/items";
import { settingsStore } from "../stores/settings";
import {
    $$,
    choose,
    click,
    here,
    item,
    menu,
    openLibrary,
    press,
    rightClick,
    text,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => void vi.restoreAllMocks());

const broken = (code: string) => ({
    status: "fault" as const,
    published_rev: 0,
    error: { code, message: "" } as TaskSnapshot["error"],
});
const keyless = { status: "needs_auth" as const, published_rev: 0 };
const stopped = { status: "cancelled" as const, published_rev: 0 };
const NO_MODEL = { service: "missing" as const };

const note = (id: string) => text(item(id).querySelector(".lib-cover-note"));
const bar = () => $$(".lib-bar > button > span").map(text);
const selectAll = async () => {
    press("a", { metaKey: true });
    await flush();
};
/** 操作条上的「更多」，全部列出的那一份 */
const everything = async () => {
    await choose("更多", $$(".lib-bar")[0]);
    return menu();
};
/** 服务收下「接着译」，把那一篇排进队列；返回收到过哪几篇 */
const resumable = (rows: TaskSnapshot[]) => {
    const retry = vi.spyOn(api, "retry").mockImplementation((task_id) => {
        rows.find((row) => row.task_id === task_id)!.status = "queued";
        return Promise.resolve({ task_id } as never);
    });
    return () => retry.mock.calls.map(([id]) => id).sort();
};

describe("贴进来时还没有模型的论文", () => {
    it("还没有配好时，说明、菜单和简介都指向设置", async () => {
        await openLibrary({ tasks: { a: keyless }, channels: NO_MODEL });
        expect(note("a")).toBe("需要密钥");
        click("a");
        press("i", { metaKey: true });
        await flush();
        expect(text($$(".lib-info-trouble button")[0])).toBe("去设置填写密钥");
        rightClick("a");
        expect(menu()).not.toContain("接着翻译");
        await choose("去设置填写密钥", $$(".ui-menu")[0]);
        expect(here()).toEqual(settingRoute("services"));
    });

    it("配好之后直接接着译，不必再去设置", async () => {
        const { rows } = await openLibrary({ tasks: { a: keyless } });
        const sent = resumable(rows);
        expect(note("a")).toBe("可以接着译");
        expect(item("a").querySelector(".lib-wrong")).toBeNull();
        rightClick("a");
        expect(menu()).toContain("接着翻译");
        expect(menu()).not.toContain("去设置填写密钥");
        // 从没译过，谈不上换引擎
        await choose("《A》的更多操作", item("a"));
        expect(menu()).not.toContain("换个排版引擎…");
        await choose("接着翻译", $$(".ui-menu")[0]);
        await flush();
        expect(sent()).toEqual(["a"]);
        expect(note("a")).not.toContain("可以接着译");
    });

    it("从没译过的不写用了哪个模型，接着译时用的是现在的", async () => {
        const model = "some-model";
        await openLibrary({
            tasks: { a: { ...keyless, model }, b: { ...stopped, model } },
        });
        const toggle = async () => {
            press("i", { metaKey: true });
            await flush();
        };
        click("b");
        await toggle();
        expect(text($$(".lib-info-facts")[0])).toContain(model);
        await toggle();
        click("a");
        await toggle();
        expect(text($$(".lib-info-facts")[0])).not.toContain(model);
    });

    it("在设置里配好之后，说明当即跟着变", async () => {
        await openLibrary({ tasks: { a: keyless }, channels: NO_MODEL });
        expect(note("a")).toBe("需要密钥");
        vi.spyOn(api, "putChannels").mockResolvedValue({
            ...(await api.getChannels()),
            service: "ready",
        });
        await settingsStore.saveChannels([]);
        await flush();
        expect(note("a")).toBe("可以接着译");
    });
});

describe("选中几篇一起接着译", () => {
    it("缺密钥的也算上，按的是底部那一个按钮", async () => {
        const { rows } = await openLibrary({
            tasks: { a: keyless, b: keyless, c: stopped },
        });
        const sent = resumable(rows);
        await selectAll();
        expect(bar()).toEqual(["接着翻译", "移到分组"]);
        expect(await everything()).toContain("接着翻译3篇");
        await choose("接着翻译", $$(".lib-bar")[0]);
        await flush();
        expect(sent()).toEqual(["a", "b", "c"]);
    });

    it("再来一次也译不成的不算在内，菜单里写明是其中几篇", async () => {
        const { rows } = await openLibrary({
            tasks: { a: keyless, b: broken("scanned_pdf"), c: stopped },
        });
        const sent = resumable(rows);
        await selectAll();
        expect(await everything()).toContain("接着翻译其中2篇");
        await choose("接着翻译其中2篇", $$(".ui-menu")[0]);
        await flush();
        expect(sent()).toEqual(["a", "c"]);
    });

    it("还没有模型时指向设置，只有几篇缺密钥也看得见", async () => {
        await openLibrary({
            tasks: { a: keyless, b: keyless, c: {} },
            channels: NO_MODEL,
        });
        await selectAll();
        expect(bar()[0]).toBe("去设置填写密钥");
        await choose("去设置填写密钥", $$(".lib-bar")[0]);
        expect(here()).toEqual(settingRoute("services"));
    });

    it("都能读、只是有几段没译成时，操作条照旧，放在「更多」里", async () => {
        await openLibrary({ tasks: { a: { status: "partial" }, b: {} } });
        await selectAll();
        expect(bar()).toEqual(["移到分组", "稍后读", "对比", "提问"]);
        expect(await everything()).toContain("接着翻译其中1篇");
    });

    it("正在翻译的几篇能一起停下", async () => {
        const cancel = vi.spyOn(api, "cancel").mockResolvedValue(undefined);
        await openLibrary({
            tasks: { a: { status: "translating" }, b: { status: "queued" } },
        });
        await selectAll();
        expect(await everything()).toContain("停止翻译2篇");
        await choose("停止翻译2篇", $$(".ui-menu")[0]);
        await flush();
        expect(cancel).toHaveBeenCalledTimes(2);
    });
});
