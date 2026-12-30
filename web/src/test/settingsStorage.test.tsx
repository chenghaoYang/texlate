// @vitest-environment jsdom
// 设置 › 存储：各占多少、哪些能清、清之前先问，数据放在哪里，以及自动删除开着时看得见、关得掉。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        health: vi.fn(),
        getSettings: vi.fn(),
        putSettings: vi.fn(),
        getChannels: vi.fn(),
        getChannelPresets: vi.fn(),
        tasks: vi.fn(),
        storage: vi.fn(),
        clearDownloads: vi.fn(),
        slimTasks: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import { ApiError, type StorageUsage } from "../api/client";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import {
    all,
    button,
    flush,
    lastToast,
    open,
    q,
    row,
    SAVED,
    serveSettings,
    toggle,
} from "./_settingspage";
import { snap } from "./_taskkit";

const MB = 2 ** 20;
/** 磁盘上现在各占多少 */
let disk: StorageUsage;

beforeEach(async () => {
    serveSettings(mocks);
    disk = { papers: 300 * MB, downloads: 120 * MB, trash: 0, other: 80 * MB };
    mocks.storage.mockImplementation(async () => ({ ...disk }));
    mocks.clearDownloads.mockImplementation(async () => {
        disk = { ...disk, downloads: 0 };
        return { ...disk };
    });
    mocks.slimTasks.mockResolvedValue({ freed_bytes: 0 });
    mocks.tasks.mockResolvedValue([]);
    // 任务与设置在整个应用里各只有一份，先换成这一条测试的
    await Promise.all([taskStore.refresh(), settingsStore.refresh()]);
});

/** 一行一份：名字、说明、大小 */
const part = (name: string) => {
    const found = all(".set-part").find(
        (line) => line.querySelector("span")!.firstChild!.textContent === name,
    )!;
    return {
        note: found.querySelector("small")!.textContent,
        size: found.querySelector("output")!.textContent,
        act: found.querySelector("button"),
    };
};
const dialog = () => q<HTMLDialogElement>("dialog.tx-dialog[open]");
const inDialog = (name: string) =>
    [...dialog()!.querySelectorAll("button")].find(
        (el) => el.textContent === name,
    )!;

describe("占用空间", () => {
    it("写清每一份和一共多少；没有占地方的那一份不在条里出现，其他用中性灰", async () => {
        mocks.tasks.mockImplementation(async (_: unknown, trashed?: boolean) =>
            trashed
                ? []
                : [
                      snap("t1", { arxiv_id: "2401.00001" }),
                      snap("t2", { arxiv_id: "2401.00001" }),
                      snap("t3", { arxiv_id: "2401.00002" }),
                  ],
        );
        await taskStore.refresh();
        await open("storage");
        expect(
            ["论文", "下载的源文件", "最近删除", "其他"].map(
                (name) => part(name).size,
            ),
        ).toEqual(["300 MB", "120 MB", "0 B", "80.0 MB"]);
        expect(row("space").querySelector("header")!.textContent).toBe(
            "占用空间共500\u00a0MB",
        );
        // 同一篇译过两次算一篇
        expect(part("论文").note).toBe("2篇的译文、PDF与阅读记录");
        expect(
            all(".set-bar i").map((piece) => piece.classList.contains("hued")),
        ).toEqual([true, true, false]);
    });

    it("量不出来时说明原因，不写成零；重试后就有", async () => {
        mocks.storage.mockRejectedValueOnce(new ApiError(500, "读不到磁盘"));
        // 量过的大小会留到下次打开，换一套新模块才是“从来没量过”
        vi.resetModules();
        const [{ default: Fresh }, { navigate }, { settingsStore: store }] =
            await Promise.all([
                import("../pages/Settings"),
                import("../router"),
                import("../stores/settings"),
            ]);
        const { mountToBody } = await import("./helpers");
        await store.refresh();
        navigate({ page: "settings", section: "storage" });
        await flush();
        mountToBody(() => <Fresh />);
        await flush();
        expect(q("[role=alert]")?.textContent).toContain(
            "没有量出占用空间：读不到磁盘",
        );
        expect(part("论文").size).toBe("");
        expect(part("下载的源文件").act!.disabled).toBe(true);

        button("重试").click();
        await flush();
        expect(q("[role=alert]")).toBeNull();
        expect(part("论文").size).toBe("300 MB");
    });
});

describe("清理", () => {
    it("清下载的源文件要先问；确认了只清一次，说出腾出多少", async () => {
        let finish!: () => void;
        const clear = mocks.clearDownloads.getMockImplementation()!;
        mocks.clearDownloads.mockImplementation(async () => {
            await new Promise<void>((resolve) => (finish = resolve));
            return clear();
        });
        await open("storage");
        part("下载的源文件").act!.click();
        expect(dialog()?.textContent).toContain("能腾出120\u00a0MB。");
        expect(mocks.clearDownloads).not.toHaveBeenCalled();

        inDialog("清理").click();
        inDialog("清理").click();
        await flush();
        expect(mocks.clearDownloads).toHaveBeenCalledOnce();
        finish();
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(part("下载的源文件").size).toBe("0 B");
        expect(part("下载的源文件").act!.disabled).toBe(true);
        expect(lastToast()?.text).toBe("腾出了120\u00a0MB");
    });

    it("问了又取消就什么也不清", async () => {
        await open("storage");
        part("下载的源文件").act!.click();
        inDialog("取消").click();
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(mocks.clearDownloads).not.toHaveBeenCalled();
    });

    it("有论文正在翻译、清不了的时候说出原因，大小不变", async () => {
        mocks.clearDownloads.mockRejectedValue(
            new ApiError(409, "有论文正在翻译，等它译完再清理"),
        );
        await open("storage");
        part("下载的源文件").act!.click();
        inDialog("清理").click();
        await vi.waitFor(() => expect(dialog()).toBeNull());
        expect(lastToast()).toMatchObject({
            kind: "err",
            text: "有论文正在翻译，等它译完再清理",
        });
        expect(part("下载的源文件").size).toBe("120 MB");
    });

    it("译完用不到的中间文件写在论文那一行，直接清掉并重新量一遍", async () => {
        mocks.slimTasks.mockImplementation(async (ask?: { dry?: boolean }) => {
            const freed_bytes = disk.papers - 200 * MB;
            if (!ask?.dry) disk = { ...disk, papers: 200 * MB };
            return { freed_bytes };
        });
        await open("storage");
        expect(part("论文").note).toContain("其中100\u00a0MB是译完就用不到的");
        button("清理译完就用不到的中间文件").click();
        await flush();
        await flush();
        expect(part("论文").size).toBe("200 MB");
        expect(part("论文").act).toBeNull();
        expect(lastToast()?.text).toContain("100\u00a0MB");
    });

    it("最近删除是空的就不能打开", async () => {
        await open("storage");
        expect(part("最近删除").act!.disabled).toBe(true);
        expect(part("最近删除").note).toBe("没有删除的论文");
    });

    it("最近删除里有论文时写着几篇、什么时候自动清除，可以打开来看", async () => {
        mocks.tasks.mockImplementation(async (_: unknown, trashed?: boolean) =>
            trashed ? [snap("t8"), snap("t9")] : [],
        );
        await open("storage");
        expect(part("最近删除").note).toBe("2篇，删除满30天后自动清除");
        part("最近删除").act!.click();
        await flush();
        expect(q("dialog[open]")!.querySelectorAll("li")).toHaveLength(2);
    });
});

describe("数据文件夹", () => {
    it("在浏览器里复制完整的路径，显示时把用户目录写成 ~", async () => {
        const writeText = vi.fn(async () => {});
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        await open("storage");
        expect(row("folder").querySelector("code")!.textContent).toBe(
            "~/.texlate",
        );
        button("复制路径").click();
        await flush();
        expect(writeText).toHaveBeenCalledWith("/Users/me/.texlate");
    });

    it("在 Mac 应用里到访达中显示；访达里没有时改为复制路径", async () => {
        let found = true;
        const postMessage = vi.fn(async (body: { type: string }) =>
            body.type === "reveal" ? found : undefined,
        );
        const writeText = vi.fn(async () => {});
        vi.stubGlobal("webkit", {
            messageHandlers: { shell: { postMessage } },
        });
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        await open("storage");
        button("在访达中显示").click();
        await flush();
        expect(postMessage).toHaveBeenCalledWith({
            type: "reveal",
            path: "/Users/me/.texlate",
        });
        expect(writeText).not.toHaveBeenCalled();

        found = false;
        button("在访达中显示").click();
        await flush();
        expect(writeText).toHaveBeenCalledWith("/Users/me/.texlate");
    });
});

describe("自动删除旧论文", () => {
    it("没有在配置文件里打开时不出现", async () => {
        await open("storage");
        expect(row("expiry")).toBeNull();
    });

    it("开着时写明删哪些，可以关掉；关掉之后这一行还在", async () => {
        const kept = { ...SAVED, retention_days: 30, retention_max_gb: 5 };
        mocks.getSettings.mockResolvedValue(kept);
        mocks.putSettings.mockImplementation(async (patch: object) => ({
            ...kept,
            ...patch,
        }));
        await settingsStore.refresh();
        await open("storage");
        expect(row("expiry").textContent).toContain(
            "完成超过30天、总量超过5\u00a0GB时最旧的论文会被直接删除",
        );
        expect(toggle("expiry").checked).toBe(true);
        toggle("expiry").click();
        await flush();
        expect(mocks.putSettings).toHaveBeenCalledExactlyOnceWith({
            retention_days: 0,
            retention_max_gb: 0,
        });
        expect(toggle("expiry").checked).toBe(false);
        // 天数已经不知道了，要再打开得回配置文件里写
        expect(toggle("expiry").disabled).toBe(true);
    });
});
