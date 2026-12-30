// @vitest-environment jsdom
// 命令面板：在真的论文库页上用键盘走一遍。匹配与排序见 paletteMatch.test.ts。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type DiscoverHit } from "../api/client";
import { peek } from "../explore/papers";
import { route } from "../router";
import { provideGlobalCommands } from "../shell/globals";
import { resetHabits } from "../shell/palette/frecency";
import Palette from "../shell/palette/Palette";
import { provideReadingPaper } from "../shell/reading";
import { undo } from "../stores/undo";
import { closePalette, palette, provideCommands } from "../ui/commands";
import { mountToBody } from "./helpers";
import { directionServer } from "./_directionkit";
import { filed, group } from "./_librarykit";
import {
    $$,
    choose,
    click,
    here,
    list,
    menu,
    openLibrary,
    press,
    text,
    type,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
Element.prototype.scrollTo ??= () => {};

const field = () => $$<HTMLInputElement>(".palette input")[0]!;
const nameOf = (row: Element) =>
    text(row.querySelector(".palette-name, .palette-more"));
const rows = () => $$(".palette-row").map(nameOf);
const active = () => nameOf($$('.palette-row[aria-selected="true"]')[0]!);
const heads = () => $$(".palette h3").map(text);
const write = (value: string) => type(".palette input", value);
/** 打开面板；默认从论文库、没有选中任何论文开始 */
const summon = async () => {
    press("k", { metaKey: true });
    await flush();
};
const go = async (key: string, held: KeyboardEventInit = {}) => {
    press(key, held);
    await flush();
};

const at = (minute: number) => 1_700_000_000 + minute * 60;
const search = vi.fn<(q: string) => Promise<DiscoverHit[]>>();

const open = async (
    tasks: Parameters<typeof openLibrary>[0]["tasks"] = {
        video: {
            title: "Video Models Are Learners",
            arxiv_id: "2612.00001v1",
            last_read_at: at(9),
            paper: filed("vlm", {
                title_zh: "视频模型是学习器",
                sections: [
                    { level: 1, title: "推理", original: "Inference", seq: 3 },
                    {
                        level: 1,
                        title: "附录",
                        original: "Appendix",
                        seq: null,
                    },
                ],
            }),
        },
        drafter: {
            title: "Speculative Decoding",
            last_read_at: at(5),
            paper: filed("fast", { title_zh: "投机解码" }),
        },
        fresh: { title: "Untouched" },
    },
    rest: Partial<Parameters<typeof openLibrary>[0]> = {},
) => {
    const server = await openLibrary({
        tasks,
        groups: [group("vlm", "VLM 与视频理解"), group("fast", "高效推理")],
        ...rest,
    });
    mountToBody(() => {
        provideGlobalCommands();
        provideReadingPaper();
        return <Palette />;
    });
    await flush();
    return server;
};

beforeEach(() => {
    localStorage.removeItem("texlate-palette-uses");
    resetHabits();
    search.mockReset().mockResolvedValue([]);
    vi.spyOn(api, "discoverSearch").mockImplementation(search);
    vi.spyOn(api, "asks").mockResolvedValue({ threads: [] } as never);
});
afterEach(() => {
    closePalette();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("开合", () => {
    it("⌘K 打开就能打字，再按一次收起，焦点回到原处", async () => {
        await open();
        list().focus();
        await summon();
        expect(document.activeElement).toBe(field());
        await summon();
        expect($$(".palette")).toHaveLength(0);
        expect(document.activeElement).toBe(list());
    });

    it("没输入时先给最近读过的论文，再是各页与这一页能做的事", async () => {
        await open();
        await summon();
        expect(heads()).toEqual(["最近打开", "前往", "操作"]);
        expect(rows().slice(0, 3)).toEqual([
            "视频模型是学习器",
            "投机解码",
            "今日",
        ]);
        expect(rows()).toContain("搜索论文库");
        // 没读过的论文、少用的命令和面板自己都不占地方
        expect(rows()).not.toContain("Untouched");
        expect(rows()).not.toContain("撤销");
        expect(rows()).not.toContain("搜索…");
    });

    it("开着时按别的组合键：收起面板，照常执行", async () => {
        await open();
        await summon();
        await go("2", { metaKey: true });
        expect(palette()).toBeUndefined();
        expect(here()).toEqual({ page: "atlas" });
    });
});

describe("选中与执行", () => {
    it("回车打开论文；→ 列出能对它做的事，退回来还停在这一篇", async () => {
        await open();
        await summon();
        await go("ArrowDown");
        await go("ArrowRight");
        expect(text($$(".palette-level")[0])).toBe("投机解码");
        expect(rows()).toContain("标为已读");
        await go("Backspace");
        expect($$(".palette-level")).toHaveLength(0);
        expect(active()).toBe("投机解码");
        await go("Enter");
        expect(palette()).toBeUndefined();
        expect(here()).toMatchObject({ page: "reader", taskId: "drafter" });
    });

    it("Tab、⌘↩ 也能进下一层，⇧Tab 与 ← 也能退回", async () => {
        await open();
        for (const [into, back] of [
            [["Tab"], ["Tab", { shiftKey: true }]],
            [["Enter", { metaKey: true }], ["ArrowLeft"]],
        ] as [Parameters<typeof go>, Parameters<typeof go>][]) {
            await summon();
            await go(...into);
            expect($$(".palette-level")).toHaveLength(1);
            await go(...back);
            expect($$(".palette-level")).toHaveLength(0);
            expect(palette()).toBeDefined();
            closePalette();
            await flush();
        }
    });

    it("打了字以后 → 先移动光标，到了末尾才进下一层", async () => {
        await open();
        await summon();
        await write("video");
        field().setSelectionRange(0, 0);
        await go("ArrowRight");
        expect($$(".palette-level")).toHaveLength(0);
        field().setSelectionRange(5, 5);
        await go("ArrowRight");
        expect($$(".palette-level")).toHaveLength(1);
    });

    it("单次 ↑↓ 首尾相接，按住不放到头就停", async () => {
        await open();
        await summon();
        const [first] = rows();
        const last = rows().at(-1);
        await go("ArrowUp");
        expect(active()).toBe(last);
        await go("ArrowDown");
        expect(active()).toBe(first);
        await go("ArrowUp", { repeat: true });
        expect(active()).toBe(first);
        await go("p", { ctrlKey: true });
        expect(active()).toBe(last);
    });

    it("⌘↓ 跳到下一组，⌘↑ 先回到本组开头", async () => {
        await open();
        await summon();
        await go("ArrowDown", { metaKey: true });
        expect(active()).toBe("今日");
        await go("ArrowDown");
        await go("ArrowUp", { metaKey: true });
        expect(active()).toBe("今日");
        await go("ArrowUp", { metaKey: true });
        expect(active()).toBe("视频模型是学习器");
    });

    it("先收起面板再执行，动作里要焦点、要开别的浮层都不冲突", async () => {
        await open();
        const during: unknown[] = [];
        mountToBody(() => {
            provideCommands(() => ({
                commands: [
                    {
                        id: "probe",
                        label: "看一眼现场",
                        run: () =>
                            during.push(
                                palette(),
                                document.activeElement === list(),
                            ),
                    },
                ],
            }));
            return null;
        });
        list().focus();
        await summon();
        await write("看一眼");
        await go("Enter");
        expect(during).toEqual([undefined, true]);
    });

    it("鼠标停着不动时列表滚过去不算，真的移动了才跟着走", async () => {
        await open();
        await summon();
        const over = (row: Element, x: number) =>
            row.dispatchEvent(
                new MouseEvent("pointermove", { bubbles: true, clientX: x }),
            );
        const [first, second, third] = $$(".palette-row");
        over(second!, 10);
        over(third!, 10);
        expect(active()).toBe(nameOf(first!));
        over(third!, 12);
        expect(active()).toBe(nameOf(third!));
    });
});

describe("从当前对象开始", () => {
    it("选中了论文就先列能对它做的事，⌫ 放下它", async () => {
        await open();
        click("drafter");
        await summon();
        expect(text($$(".palette-subject")[0])).toBe("投机解码");
        expect(active()).toBe("打开");
        await write("已读");
        expect(active()).toBe("标为已读");
        await write("");
        await go("Backspace");
        expect($$(".palette-subject")).toHaveLength(0);
        expect(active()).toBe("视频模型是学习器");
    });

    it("读论文时对象就是这一篇；提问只看它，左右同步仍归 S", async () => {
        await open(undefined, { at: "#/reader/drafter" });
        await summon();
        expect(text($$(".palette-subject")[0])).toBe("投机解码");
        const keep = $$(".palette-row").find((row) => nameOf(row) === "稍后读");
        expect(keep!.querySelector("kbd")).toBeNull();
        await write("为什么更快");
        await go("ArrowUp");
        while (!active().startsWith("就这篇论文提问")) await go("ArrowUp");
        await go("Enter");
        expect(here()).toMatchObject({
            page: "ask",
            question: "为什么更快",
            scope: ["task:drafter"],
        });
    });
});

describe("下一层", () => {
    it("按 G 直接进分组那一层，按数字就选定", async () => {
        const { data } = await open();
        click("fresh");
        await go("g");
        expect(text($$(".palette-level")[0])).toBe("移到分组");
        expect(rows().slice(0, 2)).toEqual(["VLM与视频理解", "高效推理"]);
        await go("2");
        await flush();
        expect(palette()).toBeUndefined();
        expect(data.papers.fresh!.group_id).toBe("fast");
    });

    it("打一个还没有的名字，末尾给出用它新建", async () => {
        const { data } = await open();
        click("fresh");
        await go("g");
        await write("视频");
        expect(rows()).toEqual(["VLM与视频理解", "新建分组「视频」"]);
        await go("ArrowDown");
        await go("Enter");
        await flush();
        const made = data.groups.find(({ name }) => name === "视频");
        expect(data.papers.fresh!.group_id).toBe(made!.id);
    });

    it("行尾写着快捷键的那层不编号，数字照常打进筛选框", async () => {
        await open();
        await summon();
        await go("ArrowRight");
        expect($$(".palette-row kbd").map(text)).not.toContain("1");
        await go("1");
        expect(palette()).toBeDefined();
        closePalette();
        await summon();
        await write("配色");
        await go("Enter");
        expect($$(".palette-row kbd").map(text).slice(0, 2)).toEqual([
            "1",
            "2",
        ]);
    });

    it("名单里的选项不用进去也搜得到，写明在哪一项下面", async () => {
        await open();
        await summon();
        await write("深色");
        expect(rows()).toContain("外观深色");
    });
});

describe("搜索", () => {
    it("拼音、英文原题、章节和分组都搜得到", async () => {
        await open();
        await summon();
        await write("shipin");
        expect(rows()).toEqual(
            expect.arrayContaining(["视频模型是学习器", "VLM与视频理解"]),
        );
        await write("learners");
        expect(active()).toBe("视频模型是学习器");
        await write("inference");
        await go("Enter");
        expect(route()).toEqual({ page: "reader", taskId: "video", seq: 3 });
    });

    it("名字里手打的空格不显示，照着看到的打、多打一个空格都搜得到", async () => {
        await open({
            report: {
                title: "INTELLECT-4: Technical Report",
                paper: filed("vlm", {
                    title_zh: "INTELLECT-4 技术报告",
                    sections: [
                        {
                            level: 1,
                            title: "用 vLLM 推理",
                            original: "Inference with vLLM",
                            seq: 5,
                        },
                    ],
                }),
            },
        });
        vi.spyOn(api, "asks").mockResolvedValue({
            papers: {},
            threads: [
                {
                    id: "a",
                    title: "MoE 有哪些做法",
                    status: "done",
                    turns: 1,
                    updated_at: 0,
                },
            ],
            suggestions: [],
        });
        await summon();
        for (const typed of ["4技术报告", "4 技术报告"]) {
            await write(typed);
            expect(rows()[0]).toBe("INTELLECT-4技术报告");
        }
        for (const [typed, shown] of [
            ["vlm与视频", "VLM与视频理解"],
            ["用vllm推理", "用vLLM推理"],
            ["moe有哪些", "MoE有哪些做法"],
        ]) {
            await write(typed);
            expect(rows()[0]).toBe(shown);
        }
    });

    it("输入法组字时不搜半截拼音，回车和方向键留给输入法", async () => {
        await open();
        await summon();
        const before = rows();
        field().value = "shi pin";
        field().dispatchEvent(
            new InputEvent("input", { bubbles: true, isComposing: true }),
        );
        await go("ArrowDown", { isComposing: true });
        await go("Enter", { isComposing: true });
        expect(rows()).toEqual(before);
        expect(active()).toBe(before[0]);
        field().value = "视频";
        field().dispatchEvent(
            new CompositionEvent("compositionend", { bubbles: true }),
        );
        await flush();
        expect(active()).toBe("视频模型是学习器");
    });

    it("什么都没找到时说清楚，给出提问、去网站搜和关注三条路", async () => {
        const { data, actions } = directionServer();
        await open();
        await summon();
        await write("量子引力");
        expect(text($$(".palette-none")[0])).toBe("没有匹配“量子引力”的结果");
        expect(rows()).toEqual([
            "提问：量子引力",
            "在arXiv网站搜“量子引力”",
            "关注“量子引力”这个方向",
        ]);
        await go("ArrowUp");
        await go("Enter");
        await flush();
        expect(actions).toEqual([{ action: "add", name: "量子引力" }]);
        undo();
        await flush();
        expect(data.themes).toEqual([]);
    });

    it("贴进 arXiv 编号：库里有就打开它，没有就去翻译", async () => {
        await open();
        await summon();
        await write("https://arxiv.org/abs/2612.00001");
        expect(active()).toBe("视频模型是学习器");
        await write("2612.00009");
        expect(active()).toBe("翻译arXiv 2612.00009");
        await go("Enter");
        expect(here()).toEqual({ page: "home", arxivId: "2612.00009" });
    });

    it("arXiv 的结果接在末尾，不动已经列出的；没连上时说一声", async () => {
        await open();
        await summon();
        vi.useFakeTimers();
        let answer!: (hits: DiscoverHit[]) => void;
        search.mockReturnValueOnce(new Promise((done) => (answer = done)));
        field().value = "speculative";
        field().dispatchEvent(new Event("input", { bubbles: true }));
        const before = rows();
        expect(text($$(".palette-busy")[0])).toContain("正在搜arXiv");
        await vi.advanceTimersByTimeAsync(400);
        press("ArrowDown");
        const chosen = active();
        answer([
            { paperId: "2211.17192v2", title: "Fast  Inference" },
            { paperId: "2612.00001", title: "Already Here" },
            { paperId: "slug-only", title: "Not a Paper" },
        ] as DiscoverHit[]);
        await vi.advanceTimersByTimeAsync(1);
        expect(rows()).toEqual([...before, "Fast Inference"]);
        expect(active()).toBe(chosen);
        press("ArrowUp");
        press("ArrowUp");
        press("Enter");
        expect(peek()?.paper).toMatchObject({ arxiv_id: "2211.17192v2" });

        // 拼音和中文都不拿去搜英文
        press("k", { metaKey: true });
        const asked = search.mock.calls.length;
        for (const typed of ["shipin", "视频模型"]) {
            field().value = typed;
            field().dispatchEvent(new Event("input", { bubbles: true }));
            await vi.advanceTimersByTimeAsync(400);
        }
        expect(search).toHaveBeenCalledTimes(asked);

        search.mockRejectedValueOnce(new Error("offline"));
        field().value = "speculative d";
        field().dispatchEvent(new Event("input", { bubbles: true }));
        await vi.advanceTimersByTimeAsync(400);
        expect(text($$(".palette-busy")[0])).toBe("没连上arXiv搜索");
    });

    it("多出来的收在一行里，点开后高亮落在新露出的第一条", async () => {
        await open(
            Object.fromEntries(
                Array.from({ length: 9 }, (_, i) => [
                    `p${i}`,
                    { title: `Video ${i}`, created_at: at(i) },
                ]),
            ),
        );
        await summon();
        await write("video");
        const shown = rows();
        expect(shown[6]).toBe("再显示3个");
        await go("ArrowUp", { metaKey: true });
        for (let i = 0; i < 6; i++) await go("ArrowDown");
        await go("Enter");
        expect(rows().slice(0, 6)).toEqual(shown.slice(0, 6));
        expect(rows()).toHaveLength(shown.length + 2);
        expect(active()).toBe(rows()[6]);
    });

    it("常选的会排到前面，右键可以让它忘掉", async () => {
        await open();
        for (let i = 0; i < 3; i++) {
            await summon();
            await write("shipin");
            while (active() !== "VLM与视频理解") await go("ArrowDown");
            await go("Enter");
        }
        await summon();
        await write("shipin");
        expect(active()).toBe("VLM与视频理解");
        $$('.palette-row[aria-selected="true"]')[0]!.dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
        await flush();
        expect(menu()).toEqual(["重置排序"]);
        await choose("重置排序");
        await write("shipi");
        await write("shipin");
        expect(active()).toBe("视频模型是学习器");
    });
});
