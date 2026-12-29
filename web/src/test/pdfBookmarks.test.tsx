// @vitest-environment jsdom
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, expect, it, vi } from "vitest";
import { fmt, t } from "../i18n";
import PdfBookmarks from "../reader/panes/PdfBookmarks";
import type { PdfSession } from "../reader/pdf/pdfSession";

let dispose: () => void;
afterEach(() => {
    dispose();
    vi.restoreAllMocks();
    localStorage.clear();
});

function mount(url: string) {
    const [pageNumber, setPage] = createSignal(12);
    const gotoPage = vi.fn((n: number) => setPage(n));
    const session = {
        url,
        gotoPage,
        loaded: () => true,
    } as unknown as PdfSession;
    dispose = render(
        () => <PdfBookmarks session={session} page={pageNumber()} />,
        document.body,
    );
    const toggle = () =>
        document.querySelector<HTMLButtonElement>(".rd-bookmark")!.click();
    const rows = () => [
        ...document.querySelectorAll<HTMLButtonElement>(".rd-list button"),
    ];
    return { toggle, rows, setPage, gotoPage };
}

const translated = "/api/files/t_1/zh.pdf?version=1";

it("记下的几页按页码列出，重开后还在，可以跳过去，也可以取消", () => {
    const first = mount(translated);
    first.toggle();
    first.setPage(3);
    first.toggle();
    dispose();
    const second = mount(translated);
    expect(second.rows().map((item) => item.textContent)).toEqual(
        [3, 12].map((n) => fmt(t.pane.bookmarkPage, { n })),
    );
    second.rows()[0].click();
    expect(second.gotoPage).toHaveBeenCalledWith(3);
    expect(second.rows()[0].getAttribute("aria-current")).toBe("page");
    second.toggle();
    dispose();
    const third = mount(translated);
    expect(third.rows()).toHaveLength(1);
    expect(third.rows()[0].textContent).toBe(
        fmt(t.pane.bookmarkPage, { n: 12 }),
    );
});

it("原文、其他任务与重新编译的译文不沿用旧页码", () => {
    const initial = mount(translated);
    initial.toggle();
    for (const url of [
        "/api/files/t_1/en.pdf?version=1",
        "/api/files/t_2/zh.pdf?version=1",
        "/api/files/t_1/zh.pdf?version=2",
    ]) {
        dispose();
        const other = mount(url);
        expect(other.rows()).toHaveLength(0);
    }
});

it("浏览器拒绝存储时提示失败，不显示未保存的页码", () => {
    const panel = mount(translated);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Quota exceeded");
    });
    panel.toggle();
    expect(panel.rows()).toHaveLength(0);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        t.pane.bookmarkError,
    );
});
