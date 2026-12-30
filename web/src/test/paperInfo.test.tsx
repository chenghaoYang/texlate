// @vitest-environment jsdom
// 论文简介：要点、摘要、章节、译本与这次翻译用了什么，都收在这里。
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { filed, group } from "./_librarykit";
import {
    $$,
    choose,
    click,
    here,
    lastToast,
    listed,
    openLibrary,
    press,
    text,
    type,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => vi.restoreAllMocks());

const info = () => $$(".lib-info")[0];
const open = async (
    paper: Parameters<typeof filed>[1] = {},
    task: Parameters<typeof openLibrary>[0]["tasks"][string] = {},
) => {
    const server = await openLibrary({
        groups: [group("g1", "视频理解")],
        tasks: {
            a: { title: "Image First", ...task, paper: filed("g1", paper) },
            b: {},
        },
    });
    click("a");
    press("i", { metaKey: true });
    await flush();
    return server;
};

it("摘要先给译文，点一下看英文原文", async () => {
    await open({ abstract: "我们提出……", abstract_original: "We propose…" });
    expect(text(info())).toContain("我们提出……");
    expect(text(info())).not.toContain("We propose…");
    await choose("英文原文", info());
    expect(text(info())).toContain("We propose…");
});

it("几个译本写明各是哪一版、用什么译的；可以只删一个，这篇还在", async () => {
    const server = await openLibrary({
        tasks: {
            old: {
                arxiv_id: "2612.00001v1",
                created_at: 1_700_000_000,
            },
            web: {
                arxiv_id: "2612.00001v2",
                kind: "arxiv_html",
                published_engine: "html",
                created_at: 1_700_000_100,
            },
            xe: {
                arxiv_id: "2612.00001",
                published_engine: "xelatex",
                created_at: 1_700_000_200,
            },
        },
    });
    click("old");
    press("i", { metaKey: true });
    await flush();
    const rows = () => $$(".lib-editions a").map(text);
    const remove = () => $$(".lib-editions li button");
    const [xe, web, old] = rows();
    expect(xe).toContain("XeLaTeX");
    expect(web).toContain("第2版 · HTML");
    expect(old).toContain("第1版");
    remove()[1].click();
    await flush();
    expect(server.trash).toHaveBeenCalledWith(["web"], true);
    expect(rows()).toEqual([xe, old]);
    expect(listed()).toEqual(["old"]);
    expect(lastToast()).toBe("《XE》的一个译本移到「最近删除」");
});

it("章节可以查找，有正文的点了就跳过去，没有的只列出名字", async () => {
    await open({
        sections: [
            { title: "方法", original: "Method", level: 1, seq: 12 },
            { title: "损失函数", original: "Loss", level: 2, seq: 15 },
            { title: "附录", original: "Appendix", level: 1, seq: null },
        ],
    });
    await type(".lib-info-find", "loss");
    expect($$(".lib-info-sections li").map(text)).toEqual(["损失函数Loss"]);
    await type(".lib-info-find", "附录");
    expect($$(".lib-info-sections a")).toHaveLength(0);
    await type(".lib-info-find", "loss");
    $$(".lib-info-sections a")[0].click();
    expect(here()).toEqual({ page: "reader", taskId: "a", seq: 15 });
});

it("点关键词就用它搜索论文库", async () => {
    await open({ keywords: ["视频编码"] });
    await choose("视频编码", info());
    await flush();
    expect(listed()).toEqual(["a"]);
    expect($$<HTMLInputElement>(".ui-search input")[0].value).toBe("视频编码");
});

it("提炼要点会用掉额度，说明之后点了才发请求", async () => {
    const { edits } = await open({ abstract_original: "We propose…" });
    await choose("提炼要点", info());
    expect(edits).toEqual([]);
    const dialog = $$("[role=alertdialog]").at(-1)!;
    expect(text(dialog)).toContain("用掉它的少量额度");
    await choose("提炼要点", dialog);
    expect(edits).toEqual([{ action: "enrich", task_id: "a" }]);
});

it("「下载…」的菜单贴着这个按钮弹出，不管焦点在哪", async () => {
    await open({}, { status: "done", published_rev: 1 });
    vi.spyOn(api, "files").mockResolvedValue({
        artifacts: { "zh.pdf": { url: "/zh.pdf" } },
    } as never);
    const button = [...info().querySelectorAll("button")].find(
        (el) => text(el) === "下载…",
    )!;
    vi.spyOn(button, "getBoundingClientRect").mockReturnValue(
        new DOMRect(700, 500, 60, 20),
    );
    // WebKit 点按钮不给焦点，焦点仍在面板的正文上
    expect(document.activeElement).not.toBe(button);
    button.click();
    await flush();
    const menu = $$<HTMLElement>(".ui-menu")[0];
    expect([menu.style.left, menu.style.top]).toEqual(["700px", "524px"]);
    expect(menu.closest("dialog")).toBe(button.closest("dialog"));
});

it("没译成的在这里写明原因，并给出下一步", async () => {
    await open(
        {},
        {
            status: "fault",
            published_rev: 0,
            arxiv_id: "2612.00001",
            error: { code: "no_latex_source", message: "404" },
        },
    );
    const trouble = $$(".lib-info-trouble")[0];
    expect(text(trouble)).toContain("作者没有在arXiv提供LaTeX源码");
    const translate = vi.spyOn(api, "translate").mockResolvedValue({
        task_id: "html",
    } as never);
    vi.spyOn(api, "snapshot").mockResolvedValue({} as never);
    await choose("改用网页版翻译", trouble);
    expect(translate.mock.calls[0][1]?.options).toEqual({ source: "html" });
});

it("从简介里弹出的菜单贴着点的那个按钮，不管焦点在哪里", async () => {
    await open();
    vi.spyOn(api, "files").mockResolvedValue({
        artifacts: { zh_pdf: { url: "/api/files/a/zh.pdf" } },
    } as never);
    const button = $$(".lib-info-files button").find(
        (el) => text(el) === "下载…",
    )!;
    button.getBoundingClientRect = () =>
        ({ left: 300, top: 500, bottom: 520 }) as DOMRect;
    // 与 WebKit 一样，点了按钮焦点也不在它身上
    expect(document.activeElement).not.toBe(button);
    await choose("下载…", info());
    const { left, top } = $$(".ui-menu")[0].style;
    expect([left, top]).toEqual(["300px", "524px"]);
});
