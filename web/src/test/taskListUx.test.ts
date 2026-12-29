// @vitest-environment jsdom
// TaskList 交互约束：
//  - 行内产物下载改交互触发（悬停/聚焦预取 + 折叠钮展开），挂载不再每行
//    发 api.files 突发；点开折叠才可能有请求。
//  - 一单删除在飞时其它行删除钮 disabled（防静默无响应）。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    files: vi.fn(),
    deleteTask: vi.fn(),
}));

vi.mock("../api/client", async (importOriginal) => {
    const mod = await importOriginal<typeof import("../api/client")>();
    return {
        ...mod,
        api: {
            ...mod.api,
            files: mocks.files,
            deleteTask: mocks.deleteTask,
        },
    };
});

import type { TaskSnapshot } from "../api/client";
import { resetTaskListUiState } from "../components/TaskList";
import { snap as fakeSnap } from "./fakes";
import { flush } from "./_taskkit";
import { renderList } from "./_taskdom";
import "./helpers";

let dispose: (() => void) | undefined;

// 下载行语义是 doc 任务——kind 经 fakes.snap 的 over 覆写，其余缺省同源
const snap = (id: string, over: Partial<TaskSnapshot> = {}): TaskSnapshot =>
    fakeSnap(id, { kind: "docx", ...over });

beforeEach(() => {
    resetTaskListUiState();
    mocks.files.mockReset().mockResolvedValue({
        artifacts: {
            zh_docx: {
                bytes: 1,
                sha256: "x",
                created_at: 0,
                url: "/f/zh.docx",
            },
        },
    });
    mocks.deleteTask.mockReset();
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
});

describe("行内产物下载 —— 懒拉时机", () => {
    it("挂载不拉 manifest（无 artifacts 行零请求）", async () => {
        dispose = renderList([snap("t_d1"), snap("t_d2")]);
        await flush();
        expect(mocks.files).not.toHaveBeenCalled();
    });

    it("点开折叠钮 → 恰好一次 api.files，产物链出现", async () => {
        dispose = renderList([snap("t_d1")]);
        const toggle =
            document.body.querySelector<HTMLButtonElement>(".task-dlt");
        expect(toggle).toBeTruthy();
        toggle!.click();
        await flush();

        expect(mocks.files).toHaveBeenCalledTimes(1);
        expect(mocks.files).toHaveBeenCalledWith("t_d1");
        expect(document.body.querySelectorAll(".task-dl").length).toBe(1);
    });

    it("悬停预取后再点开 —— 仍只发一次", async () => {
        dispose = renderList([snap("t_d1")]);
        const toggle = document.body.querySelector<HTMLElement>(".task-dlt")!;
        toggle.dispatchEvent(new Event("pointerenter", { bubbles: true }));
        await flush();
        expect(mocks.files).toHaveBeenCalledTimes(1);

        document.body.querySelector<HTMLButtonElement>(".task-dlt")!.click();
        await flush();
        expect(mocks.files).toHaveBeenCalledTimes(1);
        expect(document.body.querySelectorAll(".task-dl").length).toBe(1);
    });

    it("snapshot.artifacts 已在 → 不拉 manifest 也能展开直链", async () => {
        dispose = renderList([
            snap("t_d1", {
                artifacts: { zh_docx: "/api/files/t_d1/zh.docx" },
            }),
        ]);
        document.body.querySelector<HTMLButtonElement>(".task-dlt")!.click();
        await flush();
        expect(mocks.files).not.toHaveBeenCalled();
        const a = document.body.querySelector<HTMLAnchorElement>(".task-dl");
        expect(a?.href).toContain("zh.docx");
    });
});

describe("在新标签页打开译文 PDF", () => {
    it("按实际产物显示入口，保留直链和独立下载选项", () => {
        const url = "/api/files/t_pdf/zh.pdf?version=7";
        dispose = renderList([
            fakeSnap("t_pdf", {
                status: "partial",
                artifacts: { zh_pdf: url, share_zip: "/f/share.zip" },
            }),
            fakeSnap("t_html", { artifacts: { zh_html: "/f/zh.html" } }),
            fakeSnap("t_src", {
                status: "partial",
                artifacts: { en_pdf: "/f/en.pdf" },
            }),
        ]);
        const links = document.querySelectorAll<HTMLAnchorElement>(".task-pdf");
        expect(links).toHaveLength(1);
        const pdf = links[0];
        expect(pdf.getAttribute("href")).toBe(url);
        expect(pdf.target).toBe("_blank");
        expect(pdf.hasAttribute("download")).toBe(false);
        expect(pdf.closest(".task-row")).toBeNull();
        const row = pdf.closest(".task-wrap")!;
        row.querySelector<HTMLButtonElement>(".task-dlt")!.click();
        const download = row.querySelector<HTMLAnchorElement>(".task-dl");
        expect(download?.getAttribute("href")).toBe(url + "&download=1");
        expect(download?.hasAttribute("download")).toBe(true);
        expect(mocks.files).not.toHaveBeenCalled();
    });

    it("精简行复用下载按钮预取的文件清单", async () => {
        const url = "/api/files/t_pdf/zh.pdf";
        mocks.files.mockResolvedValueOnce({ artifacts: { zh_pdf: { url } } });
        dispose = renderList([fakeSnap("t_pdf")]);
        expect(document.querySelector(".task-pdf")).toBeNull();
        expect(mocks.files).not.toHaveBeenCalled();
        const toggle = document.querySelector<HTMLButtonElement>(".task-dlt")!;
        toggle.focus();
        await flush();
        expect(document.querySelector(".task-pdf")?.getAttribute("href")).toBe(
            url,
        );
        toggle.click();
        expect(mocks.files).toHaveBeenCalledTimes(1);
    });
});

describe("删除互斥", () => {
    it("一单在飞 → 其余行删除钮 disabled", async () => {
        mocks.deleteTask.mockImplementation(() => new Promise(() => {}));
        dispose = renderList([
            snap("t_a", { kind: "arxiv" }),
            snap("t_b", { kind: "arxiv" }),
        ]);
        const dels =
            document.body.querySelectorAll<HTMLButtonElement>(".task-del");
        expect(dels.length).toBe(2);

        // 原生 <ConfirmDialog> 确认删除：第一击打开确认框，点击确认钮后执行
        dels[0].click();
        await flush();
        const confirmBtn = document.body.querySelector<HTMLButtonElement>(
            "dialog.tx-dialog .tx-confirm-foot .btn-primary",
        );
        expect(confirmBtn).toBeTruthy();
        expect(mocks.deleteTask).not.toHaveBeenCalled();

        confirmBtn!.click();
        await flush();
        const after =
            document.body.querySelectorAll<HTMLButtonElement>(".task-del");
        expect(after[0].disabled).toBe(true);
        expect(after[1].disabled).toBe(true);
    });
});
