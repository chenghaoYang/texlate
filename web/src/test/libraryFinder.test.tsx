// @vitest-environment jsdom
// 「在访达中显示」：程序在这台 Mac 上运行、这一篇又有文件时才列出来。
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { HEALTHY } from "./_homekit";
import {
    choose,
    click,
    lastToast,
    menu,
    openLibrary,
    rightClick,
} from "./_librarypage";
import { card } from "./_papers";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => vi.restoreAllMocks());

const SHOW = "在访达中显示";
const offered = (id: string) => {
    rightClick(id);
    return menu().includes(SHOW);
};

// 这一条要排在最前面：别的页面都没打开过，得由论文库自己去问服务
it("在电脑上找得到文件的才有这一项：译好的、没译成的都算", async () => {
    await openLibrary({
        tasks: {
            done: {},
            failed: { status: "fault", published_rev: 0 },
            running: { status: "translating", published_rev: 0 },
        },
        saved: [card("arxiv:2612.00009", { arxiv_id: "2612.00009" })],
    });
    expect(offered("done")).toBe(true);
    expect(offered("failed")).toBe(true);
    expect(offered("running")).toBe(false);
    await choose("稍后读1");
    expect(offered("arxiv:2612.00009")).toBe(false);
});

it("一次只显示一篇，选中几篇时不列", async () => {
    await openLibrary({ tasks: { a: {}, b: {} } });
    for (const id of ["a", "b"]) click(id, { metaKey: true });
    expect(offered("a")).toBe(false);
});

it("服务不在这台 Mac 上时没有访达，也就没有这一项", async () => {
    const away = [
        { ...HEALTHY, finder: false },
        { ok: true, db: true, queue_depth: 0 },
    ];
    for (const health of away) {
        await openLibrary({ tasks: { a: {} }, health });
        expect(offered("a")).toBe(false);
    }
});

it("选了就请本机服务去打开，打不开时说明原因", async () => {
    const reveal = vi.spyOn(api, "reveal").mockResolvedValue(undefined);
    await openLibrary({ tasks: { a: {} } });
    rightClick("a");
    await choose(SHOW);
    expect(reveal).toHaveBeenCalledWith("a");
    expect(lastToast()).toBeUndefined();

    reveal.mockRejectedValue(new Error("offline"));
    rightClick("a");
    await choose(SHOW);
    await flush();
    expect(lastToast()).toBe("没能在访达中显示，文件可能已经移走了");
});
