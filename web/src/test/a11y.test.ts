// @vitest-environment jsdom
// 文档信息弹层的无障碍属性与关闭方式。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    files: vi.fn(),
    deleteTask: vi.fn(),
}));

// vi.mock 提升限制——工厂体内再引 _homekit（顶层 import 进不了 hoisted 作用域）
vi.mock("../api/client", async (importOriginal) =>
    (await import("./_homekit")).buildApiModule(
        await importOriginal<typeof import("../api/client")>(),
        mocks,
    ),
);

import { render } from "solid-js/web";
import { DocInfo } from "../reader/panes/PdfChrome";
import { flush, resetHomeMocks } from "./_homekit";

// 本文件直挂 DocInfo（非经 mountHome）——dispose/afterEach 仍自留；
// _homekit 顶层 afterEach 只摘 mountHome 的件并清 body，与本件互补
let dispose: (() => void) | undefined;

beforeEach(() => {
    resetHomeMocks(mocks);
    mocks.files.mockResolvedValue({ artifacts: {} });
    mocks.deleteTask.mockResolvedValue(undefined);
});

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
});

describe("DocInfo 文档信息弹层", () => {
    const meta = { filename: "a.pdf", title: "Demo Paper" };

    it("渲染 dialog 与文档元数据，点击关闭钮触发 onClose（Esc 由统一 EscStack 托管）", async () => {
        const onClose = vi.fn();
        dispose = render(
            () => DocInfo({ meta, numPages: 5, onClose }),
            document.body,
        );
        await flush();
        expect(document.body.querySelector("[role='dialog']")).not.toBeNull();
        expect(document.body.textContent).toContain("a.pdf");
        expect(document.body.textContent).toContain("5");
        // 不挂独立 document Escape 监听（Esc 归全局 EscStack）
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(onClose).not.toHaveBeenCalled();
        document.body
            .querySelector<HTMLButtonElement>(".docinfo .fb-btn")
            ?.click();
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
