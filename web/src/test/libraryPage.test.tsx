// @vitest-environment jsdom
// 论文库页：清单、搜索与筛选、选中与键盘、删除与找回、分组建议。
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "../api/client";
import { closePeek, peek } from "../explore/papers";
import { PAGE_KEYS } from "../shell/pageKeys";
import Tasks from "../pages/Tasks";
import { taskStore } from "../stores/tasks";
import { redo, undo } from "../stores/undo";
import { closePalette, commandSets, palette } from "../ui/commands";
import { singleKeys } from "../ui/keys";
import { unbound, unlisted } from "./_keys";
import { mountToBody, unmountLast } from "./helpers";
import { filed, group, paper } from "./_librarykit";
import {
    $$,
    choose,
    click,
    doubleClick,
    here,
    item,
    lastToast,
    list,
    listed,
    menu,
    menuGroups,
    openLibrary,
    picked,
    press,
    rightClick,
    text,
    type,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => {
    closePalette();
    vi.restoreAllMocks();
});

const at = (minute: number) => 1_700_000_000 + minute * 60;
const reading = (section = "方法", fraction = 0.4) => ({
    reading: "reading" as const,
    pages: 20,
    place: { page: 8, fraction, section },
});
const search = ".ui-search input";
const chip = (name: string) => choose(name, $$(".lib-chips")[0]);
const chips = () => $$(".lib-chip").map(text);
/** 描着焦点环的那一篇 */
const current = () =>
    $$('.lib-list:not([data-quiet]) [data-cursor][aria-selected="false"]').map(
        (el) => el.dataset.paper,
    );

describe("清单", () => {
    it("正在翻译的在最前，排队的按先来后到，其余新的在前", async () => {
        await openLibrary({
            tasks: {
                old: { created_at: at(1) },
                second: { status: "queued", created_at: at(5) },
                first: { status: "queued", created_at: at(3) },
                now: { status: "translating", created_at: at(2) },
                fresh: { created_at: at(9) },
            },
        });
        expect(listed()).toEqual(["now", "first", "second", "fresh", "old"]);
    });

    it("同一篇的几个译本合成一项，双击接着读最近读过的那个", async () => {
        await openLibrary({
            tasks: {
                a: {
                    arxiv_id: "2612.00001v1",
                    created_at: at(1),
                    last_read_at: at(8),
                },
                b: { arxiv_id: "2612.00001", created_at: at(5) },
                c: { arxiv_id: "2612.00002", created_at: at(3) },
            },
        });
        expect(listed()).toEqual(["a", "c"]);
        expect(item("a").getAttribute("aria-label")).toContain("2个译本");
        doubleClick(item("a"));
        expect(here()).toEqual({ page: "reader", taskId: "a" });
    });

    it("封面和列表都只写发表年月与页数，要留意的状态写在前面", async () => {
        await openLibrary({
            tasks: {
                upload: { kind: "upload_tex", paper: { pages: 1 } },
                partly: {
                    kind: "upload_pdf",
                    status: "partial",
                    paper: { pages: 27 },
                },
                begun: {
                    arxiv_id: "2603.00001",
                    paper: { ...reading(""), pages: 24 },
                },
                running: {
                    arxiv_id: "2610.00001",
                    status: "translating",
                    progress: 40,
                },
                waiting: { arxiv_id: "2610.00002", status: "queued" },
                broken: {
                    arxiv_id: "2508.00001",
                    status: "fault",
                    published_rev: 0,
                },
            },
        });
        const notes = () =>
            Object.fromEntries(
                listed().map((id) => [
                    id,
                    text(item(id!).querySelector(".lib-cover-note > span")),
                ]),
            );
        expect(notes()).toEqual({
            upload: "1页",
            partly: "部分译文 · 27页",
            begun: "2026年3月 · 24页",
            running: "正在翻译40% · 2026年10月",
            waiting: "2026年10月",
            broken: "翻译失败 · 2025年8月",
        });

        await choose("列表");
        const cells = (id: string) =>
            [".lib-row-date", ".lib-row-pages", ".lib-row-state"].map((css) =>
                text(item(id).querySelector(css)),
            );
        expect(cells("upload")).toEqual(["", "1页", ""]);
        expect(cells("partly")).toEqual(["", "27页", "部分译文"]);
        expect(cells("begun")).toEqual(["2026.03", "24页", ""]);
        expect(cells("running")).toEqual(["2026.10", "", "正在翻译40%"]);
        expect(cells("waiting")).toEqual(["2026.10", "", "排队中"]);
    });

    it("引擎名与模型名不出现在清单里，简介里才有", async () => {
        await openLibrary({
            tasks: {
                a: {
                    model: "deepseek-chat",
                    published_engine: "hjfy-pdflatex",
                },
            },
        });
        await choose("列表");
        expect(text(list())).not.toMatch(/deepseek|pdflatex/i);
        click("a");
        press("i", { metaKey: true });
        await flush();
        const info = text($$(".lib-info-facts")[0]);
        expect(info).toContain("deepseek-chat");
        expect(info).toContain("pdfLaTeX");
    });

    it("没译成的写明卡在哪里，菜单里给出办法", async () => {
        await openLibrary({
            tasks: {
                a: {
                    status: "fault",
                    published_rev: 0,
                    arxiv_id: "2612.00001",
                    error: { code: "compile", message: "! Undefined control" },
                },
            },
        });
        expect(text(item("a").querySelector(".lib-cover-note"))).toContain(
            "没能排成PDF",
        );
        item("a").querySelector<HTMLElement>("[data-menu]")!.click();
        expect(menu()).toEqual(
            expect.arrayContaining(["查看原因", "接着翻译", "换个排版引擎…"]),
        );
        expect(menu()).not.toContain("标为已读");
    });

    it("右键只列常用的三组和删除，其余在条目的「更多」里", async () => {
        await openLibrary({ tasks: { a: { arxiv_id: "2612.00001" }, b: {} } });
        const usual = [
            ["打开", "速览", "AI精读", "就这篇提问"],
            ["稍后读", "标为已读"],
            ["移到分组…", "复制链接", "复制引用", "在访达中显示"],
            ["删除"],
        ];
        rightClick("a");
        expect(menuGroups()).toEqual(usual);

        await choose("《A》的更多操作", item("a"));
        const extra = "在星图中查看、显示简介、复制题目、下载…、另译一版…";
        expect(menu()).toEqual(
            expect.arrayContaining([...usual.flat(), ...extra.split("、")]),
        );
    });

    it("上传的文件没有链接也没有引用，一起选中时不算在内", async () => {
        await openLibrary({
            tasks: {
                a: { arxiv_id: "2612.00001" },
                b: { arxiv_id: "2612.00002" },
                mine: { kind: "upload_pdf" },
            },
        });
        rightClick("mine");
        expect(menuGroups()[2]).toEqual(["移到分组…", "在访达中显示"]);
        for (const id of ["a", "b"]) click(id, { metaKey: true });
        rightClick("a");
        expect(menuGroups()[2]).toEqual([
            "移到分组…",
            "复制2个链接",
            "复制2篇的引用",
        ]);
    });
});

describe("继续阅读", () => {
    it("只有读到一半的论文，最近读的在最前，点一下回到那里", async () => {
        await openLibrary({
            tasks: {
                a: { last_read_at: at(1), paper: reading("引言") },
                b: { last_read_at: at(9), paper: reading("实验结果") },
                done: {
                    last_read_at: at(8),
                    paper: { ...reading(), reading: "finished" },
                },
                never: {},
            },
        });
        const hero = $$(".lib-hero")[0];
        expect(text(hero)).toContain("实验结果");
        expect($$(".lib-again")).toHaveLength(1);
        hero.click();
        expect(here()).toEqual({ page: "reader", taskId: "b" });
    });

    it("封面下只写读到哪一节，没有章节名就写第几页，不重复百分比", async () => {
        await openLibrary({
            tasks: {
                a: { last_read_at: at(9), paper: reading("引言") },
                b: { last_read_at: at(5), paper: reading("实验结果") },
                c: { last_read_at: at(1), paper: reading("") },
            },
        });
        const notes = $$(".lib-again > span:last-child").map(text);
        expect(notes).toEqual(["实验结果", "第8页"]);
    });

    it("打开看了一眼的也列在这里，在清单里仍算未读", async () => {
        await openLibrary({
            tasks: {
                begun: { last_read_at: at(1), paper: reading("引言") },
                peeped: { last_read_at: at(9), paper: { reading: "glanced" } },
                never: { paper: { reading: "unopened" } },
            },
        });
        expect(text(document.querySelector(".lib-hero"))).toContain("第1页");
        expect(document.querySelectorAll(".lib-again")).toHaveLength(1);
        expect(chips()).toEqual(["在读1", "未读2"]);
        await chip("未读2");
        expect([...listed()].sort()).toEqual(["never", "peeped"]);
    });

    it("读了一阵回来，读到哪里跟着变", async () => {
        const { data, read } = await openLibrary({
            tasks: { a: { last_read_at: at(1), paper: reading("引言") } },
        });
        const hero = () => text(document.querySelector(".lib-hero"));
        const comeBack = async () => {
            unmountLast();
            mountToBody(() => <Tasks />);
            await flush();
        };
        read.mockClear();
        await comeBack();
        expect(read).not.toHaveBeenCalled();
        // 阅读页打开时记下时间，离开之前把位置存好
        taskStore.patch("a", { last_read_at: Date.now() / 1000 + 1 });
        data.papers.a.place = reading("实验结果").place;
        await comeBack();
        expect(read).toHaveBeenCalledOnce();
        expect(hero()).toContain("实验结果");
    });

    it("没有在读的就不出现，筛选时也让出位置", async () => {
        await openLibrary({ tasks: { a: { paper: reading() }, b: {} } });
        expect($$(".lib-resume")).toHaveLength(1);
        await type(search, "b");
        expect($$(".lib-resume")).toHaveLength(0);
    });
});

describe("搜索与筛选", () => {
    const tasks = {
        spec: {
            title: "Fast Inference",
            paper: {
                title_zh: "投机解码",
                sections: [
                    {
                        title: "接受率分析",
                        original: "Acceptance Rate",
                        level: 1,
                        seq: 42,
                    },
                    {
                        title: "附录",
                        original: "Appendix",
                        level: 1,
                        seq: null,
                    },
                ],
            },
        },
        video: {
            title: "Video Understanding",
            paper: { keywords: ["视频"], ...reading() },
        },
        broken: { status: "fault" as const, published_rev: 0 },
    };

    it("译名、原文章节名和关键词都搜得到，命中的章节可以直接跳过去", async () => {
        await openLibrary({ tasks });
        await type(search, "acceptance");
        expect(listed()).toEqual(["spec"]);
        const hit = item("spec").querySelector<HTMLElement>(".lib-hits a")!;
        expect(text(hit)).toBe("接受率分析");
        hit.click();
        expect(here()).toEqual({ page: "reader", taskId: "spec", seq: 42 });
    });

    it("拼音没选完字时清单不跟着跳", async () => {
        await openLibrary({ tasks });
        const input = $$<HTMLInputElement>(search)[0];
        input.value = "shi'p";
        input.dispatchEvent(
            new InputEvent("input", { bubbles: true, isComposing: true }),
        );
        await flush();
        expect(listed()).toHaveLength(3);
        input.value = "视频";
        input.dispatchEvent(
            new CompositionEvent("compositionend", { bubbles: true }),
        );
        await flush();
        expect(listed()).toEqual(["video"]);
    });

    it("数量为零的筛选不显示，几种状态之间是或", async () => {
        await openLibrary({ tasks });
        expect(chips()).toEqual(["在读1", "未读1", "没有译成1"]);
        await chip("在读1");
        expect(listed()).toEqual(["video"]);
        await chip("未读1");
        expect(listed().sort()).toEqual(["spec", "video"]);
    });

    it("筛光了就写明条件，一键清除之后还能撤销回来", async () => {
        await openLibrary({ tasks });
        await chip("在读1");
        await type(search, "投机");
        expect(listed()).toEqual([]);
        expect(text($$(".ui-empty")[0])).toContain("搜索“投机”、在读");
        await choose("清除条件");
        expect(listed()).toHaveLength(3);
        undo();
        await flush();
        expect(listed()).toEqual([]);
        expect($$<HTMLInputElement>(search)[0].value).toBe("投机");
    });

    it("搜的是一个编号而库里没有，就给出翻译它的入口", async () => {
        await openLibrary({
            tasks: { ...tasks, one: { arxiv_id: "2612.00001v2" } },
        });
        await type(search, "https://arxiv.org/abs/2612.00001v1");
        expect(listed()).toEqual(["one"]);
        await type(search, "arXiv:2612.00009v3");
        expect(listed()).toEqual([]);
        expect(text($$(".ui-empty h2")[0])).toBe("论文库里还没有这篇");
        await choose("翻译arXiv:2612.00009v3");
        expect(here()).toEqual({ page: "home", arxivId: "2612.00009v3" });
    });

    it("读完回来筛选还在；从别处带着新的搜索词过来就从头开始", async () => {
        await openLibrary({ tasks });
        await chip("在读1");
        window.location.hash = "#/tasks?q=fast";
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await flush();
        expect(listed()).toEqual(["spec"]);
        expect($$('.lib-chip[aria-pressed="true"]')).toHaveLength(0);
    });

    it("输完马上回车，搜索词当场记进地址，读完一篇退回来还在", async () => {
        await openLibrary({ tasks });
        await type(search, "投机");
        expect(here()).not.toMatchObject({ query: "投机" });
        press("Enter");
        expect(here()).toMatchObject({ page: "tasks", query: "投机" });
    });

    it("Esc 先清空搜索，再回到清单", async () => {
        await openLibrary({ tasks });
        press("f", { metaKey: true });
        expect(document.activeElement).toBe($$(search)[0]);
        await type(search, "投机");
        press("Escape");
        await flush();
        expect(listed()).toHaveLength(3);
        press("Escape");
        expect(document.activeElement).toBe(list());
    });
});

describe("排序", () => {
    it("按分组或发表时间排时分段，段名写清楚", async () => {
        await openLibrary({
            groups: [group("g1", "视频理解"), group("g2", "强化学习", 45)],
            tasks: {
                a: { arxiv_id: "2611.00001", paper: filed("g2") },
                b: { arxiv_id: "2612.00002", paper: filed("g1") },
                c: { arxiv_id: "2612.00003" },
            },
        });
        const heads = () => $$(".lib-section-head").map(text);
        $$(".lib-sort")[0].click();
        await choose("分组", $$(".ui-menu")[0]);
        expect(heads()).toEqual(["视频理解1", "强化学习1", "未分组1"]);
        $$(".lib-sort")[0].click();
        await choose("发表时间");
        expect(heads()).toEqual(["2026年12月2", "2026年11月1"]);
    });
});

describe("选中与键盘", () => {
    const four = {
        a: { created_at: at(4) },
        b: { created_at: at(3) },
        c: { created_at: at(2) },
        d: { created_at: at(1) },
    };

    it("单击只选一篇，⇧ 选到那里，⌘ 逐篇增减", async () => {
        await openLibrary({ tasks: four });
        click("a");
        click("c", { shiftKey: true });
        expect(picked()).toEqual(["a", "b", "c"]);
        click("b", { metaKey: true });
        expect(picked()).toEqual(["a", "c"]);
        click("d");
        expect(picked()).toEqual(["d"]);
    });

    it("方向键移动，X 勾选，⌘A 全选，Esc 取消", async () => {
        await openLibrary({ tasks: four });
        press("ArrowRight");
        expect(picked()).toEqual(["a"]);
        press("ArrowRight");
        press("ArrowRight", { shiftKey: true });
        expect(picked()).toEqual(["b", "c"]);
        press("Escape");
        expect(picked()).toEqual([]);
        press("x");
        expect(picked()).toEqual(["c"]);
        press("a", { metaKey: true });
        expect(picked()).toHaveLength(4);
    });

    it("关掉单字母快捷键之后，X 也不起作用", async () => {
        await openLibrary({ tasks: four });
        singleKeys.set("off");
        click("a");
        press("x");
        expect(picked()).toEqual(["a"]);
        singleKeys.set("on");
        press("x");
        expect(picked()).toEqual([]);
    });

    it("选中两篇以上出现操作条，一篇时不打扰", async () => {
        await openLibrary({ tasks: four });
        click("a");
        expect($$(".lib-bar")).toHaveLength(0);
        click("b", { metaKey: true });
        const bar = $$(".lib-bar")[0];
        expect(text(bar.querySelector(".lib-bar-count"))).toBe("已选2篇");
        expect([...bar.querySelectorAll("button > span")].map(text)).toEqual([
            "移到分组",
            "稍后读",
            "对比",
            "提问",
        ]);
        await choose("对比", bar);
        const now = here();
        expect(now.page === "ask" && now.scope).toEqual(["task:a", "task:b"]);
        expect(now.page === "ask" && now.question).toContain("对比这几篇");
    });

    it("命令面板知道选中的是哪几篇，从那里提问只看它们", async () => {
        await openLibrary({ tasks: four });
        click("a");
        click("c", { metaKey: true });
        const set = commandSets().find(({ subject }) => subject);
        expect(set?.subject).toBe("已选2篇");
        expect(set?.papers).toEqual(["task:a", "task:c"]);
    });

    it("能按的键都列在设置里", async () => {
        await openLibrary({ tasks: four });
        click("a");
        expect(unlisted("library")).toEqual([]);
        expect(unbound(PAGE_KEYS.library.commands)).toEqual([]);
    });

    it("空格速览选中的那篇，方向键换篇时选中跟着走", async () => {
        await openLibrary({
            tasks: { ...four, b: { ...four.b, status: "translating" } },
        });
        click("a");
        press(" ");
        expect(peek()?.paper.task_id).toBe("a");
        // 正在翻译的没有内容可看，跳过它
        const step = peek()!.step!;
        expect(step.near?.().map((paper) => paper.task_id)).toEqual(["c", "d"]);
        expect(picked()).toEqual(["a"]);
        expect(step("ArrowRight")?.paper.task_id).toBe("c");
        expect(picked()).toEqual(["c"]);
    });

    it("S 加入稍后读，E 标为已读，都能撤销", async () => {
        const { data, saved } = await openLibrary({
            tasks: { a: { paper: reading() }, b: {} },
        });
        click("a");
        press("s");
        await flush();
        expect(saved()).toEqual(["task:a"]);
        expect(lastToast()).toBe("《A》加入稍后读");
        rightClick("a");
        expect(menuGroups()[1]).toContain("移出稍后读");
        press("Escape");
        press("e");
        await flush();
        expect(data.papers.a.reading).toBe("finished");
        undo();
        await flush();
        expect(data.papers.a.reading).toBe("reading");
        expect(data.papers.a.place?.section).toBe("方法");
        expect(saved()).toEqual(["task:a"]);
        undo();
        await flush();
        expect(saved()).toEqual([]);
    });

    it("G 打开分组名单，所在的组打着勾，选一个就移过去", async () => {
        const { data } = await openLibrary({
            groups: [group("g1", "视频理解"), group("g2", "强化学习", 45)],
            tasks: { a: { paper: filed("g1") }, b: { paper: filed("g1") } },
        });
        click("a");
        press("g");
        const groups = await palette()!.at!.children!();
        expect(groups.map((each) => each.label)).toEqual([
            "视频理解",
            "强化学习",
            "不分组",
            "新建分组…",
        ]);
        expect(groups.filter((each) => each.checked)).toEqual([groups[0]]);
        groups[1].run();
        await flush();
        expect(data.papers.a.group_id).toBe("g2");
        expect(data.papers.b.group_id).toBe("g1");
        undo();
        await flush();
        expect(data.papers.a.group_id).toBe("g1");
    });

    it("一篇没选时，空格、S、E、G 和删除作用于描着边的当前项", async () => {
        const { data, saved, trashed } = await openLibrary({
            groups: [group("g1", "视频理解")],
            tasks: four,
        });
        click("b");
        press("Escape");
        expect(picked()).toEqual([]);
        expect(current()).toEqual(["b"]);

        press(" ");
        expect(peek()?.paper.task_id).toBe("b");
        closePeek();
        press("s");
        await flush();
        expect(saved()).toEqual(["task:b"]);
        press("e");
        await flush();
        expect(data.papers.b.reading).toBe("finished");
        press("g");
        (await palette()!.at!.children!())[0].run();
        closePalette();
        await flush();
        expect(data.papers.b.group_id).toBe("g1");
        press("Backspace", { metaKey: true });
        await flush();
        expect([...trashed]).toEqual(["b"]);
        // 删掉之后当前项落到下一篇，可以接着按
        expect(current()).toEqual(["c"]);
        press("Backspace");
        await flush();
        expect([...trashed]).toEqual(["b", "c"]);
        press("Enter");
        await flush();
        const now = here();
        expect(now.page === "reader" && now.taskId).toBe("d");
    });

    it("点空白处之后没有当前项，快捷键不动任何一篇，方向键接着走", async () => {
        const { trashed } = await openLibrary({ tasks: four });
        click("b");
        const page = $$("main.lib")[0];
        // jsdom 没有布局，不写宽度会当成按在滚动条上
        Object.defineProperty(page, "clientWidth", { value: 800 });
        for (const type of ["pointerdown", "pointerup"])
            page.dispatchEvent(
                new PointerEvent(type, { bubbles: true, pointerType: "mouse" }),
            );
        expect([picked(), current()]).toEqual([[], []]);
        press(" ");
        press("Backspace");
        await flush();
        expect(peek()).toBeUndefined();
        expect(trashed.size).toBe(0);
        press("ArrowRight");
        expect(picked()).toEqual(["c"]);
    });

    it("点过工具栏上的按钮、没有控件拿着焦点时，按键仍归清单", async () => {
        await openLibrary({ tasks: four });
        click("a");
        list().blur();
        expect(document.activeElement).toBe(document.body);
        press("ArrowRight");
        expect(picked()).toEqual(["b"]);
        expect(document.activeElement).toBe(list());
    });

    it("焦点离开清单后，选中变灰而不丢", async () => {
        await openLibrary({ tasks: four });
        click("a");
        expect(list().dataset.quiet).toBeUndefined();
        $$(search)[0].focus();
        expect(list().dataset.quiet).toBe("");
        expect(picked()).toEqual(["a"]);
    });
});

describe("删除", () => {
    it("马上从清单里消失，撤销后连同所有译本一起回来", async () => {
        const { trashed } = await openLibrary({
            tasks: {
                a: { arxiv_id: "2612.00001", created_at: at(1) },
                a2: { arxiv_id: "2612.00001", created_at: at(2) },
                b: { arxiv_id: "2612.00002", created_at: at(3) },
            },
        });
        click("a");
        press("Backspace");
        await flush();
        await flush();
        expect([...trashed].sort()).toEqual(["a", "a2"]);
        expect(listed()).toEqual(["b"]);
        expect(lastToast()).toBe("《A2》移到「最近删除」");
        undo();
        await vi.waitFor(() => expect(listed()).toEqual(["b", "a"]));
        expect(trashed.size).toBe(0);
        redo();
        await vi.waitFor(() => expect(listed()).toEqual(["b"]));
    });

    it("写不进去时论文留在原处，并说明原因", async () => {
        const { trash } = await openLibrary({ tasks: { a: {}, b: {} } });
        trash.mockRejectedValueOnce(new ApiError(500, "磁盘已满"));
        click("a");
        press("Backspace");
        await flush();
        expect(listed().sort()).toEqual(["a", "b"]);
        expect(lastToast()).toContain("磁盘已满");
    });

    it("正在翻译的不能删，菜单里也是灰的", async () => {
        const { trash } = await openLibrary({
            tasks: { a: { status: "translating" } },
        });
        click("a");
        press("Backspace");
        await flush();
        expect(trash).not.toHaveBeenCalled();
        item("a").querySelector<HTMLElement>("[data-menu]")!.click();
        const remove = $$<HTMLButtonElement>(".ui-menu button").find((el) =>
            text(el).startsWith("删除"),
        );
        expect(remove?.disabled).toBe(true);
    });

    it("选中的里面有正在翻译的，删掉其余几篇，数字按真正删掉的写", async () => {
        const { trashed } = await openLibrary({
            tasks: { a: {}, b: {}, c: {}, z: { status: "translating" } },
        });
        press("a", { metaKey: true });
        expect(picked()).toHaveLength(4);
        rightClick("a");
        expect(menuGroups().at(-1)).toEqual(["删除3篇"]);
        press("Escape");
        list().focus();
        press("Backspace", { metaKey: true });
        await flush();
        expect([...trashed].sort()).toEqual(["a", "b", "c"]);
        expect(lastToast()).toBe("3篇移到「最近删除」");
        press("Backspace", { metaKey: true });
        await flush();
        expect(lastToast()).toContain("先停止再删除");
    });

    it("一次删掉没有译成的几篇，只动它们", async () => {
        const { trashed } = await openLibrary({
            tasks: {
                a: { status: "fault", published_rev: 0 },
                b: { status: "cancelled", published_rev: 0 },
                c: {},
            },
        });
        await choose("更多");
        await choose("删除没有译成的2篇");
        expect([...trashed].sort()).toEqual(["a", "b"]);
        expect(listed()).toEqual(["c"]);
    });

    it("最近删除里能放回，立即删除要先确认", async () => {
        const { trashed } = await openLibrary({ tasks: { a: {}, b: {} } });
        const erase = vi.spyOn(api, "deleteTask").mockResolvedValue(undefined);
        click("a");
        press("Backspace");
        await flush();
        await choose("更多");
        await choose("最近删除（1）");
        const sheet = () => $$(".lib-trash")[0];
        await vi.waitFor(() => expect(text(sheet())).toContain("A"));
        await choose("立即删除", sheet());
        expect(erase).not.toHaveBeenCalled();
        await choose("取消");
        await choose("放回", sheet());
        expect(trashed.size).toBe(0);
        await vi.waitFor(() => expect(text(sheet())).toContain("这里是空的"));
    });
});

describe("分组建议", () => {
    const given = {
        groups: [group("g1", "视频理解"), group("g2", "强化学习", 45)],
        tasks: {
            a: { paper: filed("g1") },
            b: {
                title: "Reward Model",
                paper: paper({
                    suggestion: {
                        name: "强化学习",
                        group_id: "g2",
                        reason: "都在讲奖励模型",
                    },
                }),
            },
        },
    };

    it("出现在标题旁边，一键收入，撤销后建议还在", async () => {
        const { data } = await openLibrary(given);
        const offer = $$(".lib-suggest")[0];
        expect(text(offer)).toContain("Reward Model");
        expect(offer.querySelector("[title]")?.getAttribute("title")).toBe(
            "依据：都在讲奖励模型",
        );
        await choose("收入", offer);
        expect(data.papers.b.group_id).toBe("g2");
        expect($$(".lib-suggest")).toHaveLength(0);
        undo();
        await flush();
        await flush();
        expect(data.papers.b).toMatchObject({ group_id: null, decided: false });
    });

    it("看着某一组时，只提适合这一组的", async () => {
        await openLibrary({ ...given, at: "#/tasks?group=g1" });
        expect($$(".lib-suggest")).toHaveLength(0);
    });

    it("待确认页里每篇跟着自己的建议，可以换一个或不要", async () => {
        const { data } = await openLibrary({
            ...given,
            at: "#/tasks?group=review",
        });
        expect(listed()).toEqual(["b"]);
        await choose("换一个", item("b"));
        expect(menu()).toEqual([
            "视频理解",
            "强化学习",
            "不分组",
            "新建分组…",
            "不用",
        ]);
        await choose("不用", $$(".ui-menu")[0]);
        expect(data.papers.b).toMatchObject({ group_id: null, decided: true });
        expect(text($$(".ui-empty")[0])).toContain("没有等你确认的论文");
    });
});

describe("没有内容时", () => {
    it("从来没有论文，指路去翻译或看榜单", async () => {
        await openLibrary({ tasks: {} });
        const empty = $$(".today-plaque")[0];
        expect(text(empty)).toContain("论文库还是空的");
        const ways = [...empty.querySelectorAll("a")];
        expect(ways.map((a) => [text(a), a.getAttribute("href")])).toEqual([
            ["翻译一篇论文", "#/"],
            ["看看榜单", "#/charts"],
        ]);
    });

    it("空的分组说明怎么把论文放进来", async () => {
        await openLibrary({
            groups: [group("g1", "视频理解")],
            tasks: { a: {} },
            at: "#/tasks?group=g1",
        });
        expect(text($$(".ui-empty")[0])).toContain("「视频理解」里还没有论文");
    });
});
