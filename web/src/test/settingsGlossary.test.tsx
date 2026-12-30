// @vitest-environment jsdom
// 设置 › 翻译里的术语表：像表格一样添加、粘贴、直接改，每一步都能撤销，没存上就退回。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        health: vi.fn(),
        getSettings: vi.fn(),
        putSettings: vi.fn(),
        getChannels: vi.fn(),
        getChannelPresets: vi.fn(),
        glossary: vi.fn(),
        putGlossary: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import { ApiError } from "../api/client";
import { parseTerms, type Term } from "../settings/terms";
import { undo } from "../stores/undo";
import {
    all,
    button,
    fill,
    flush,
    lastToast,
    open,
    press,
    q,
    serveSettings,
    type,
} from "./_settingspage";
import { unmountLast } from "./helpers";

/** 磁盘上的那份术语表 */
let file: Term[] = [];
const term = (source: string, target = ""): Term => ({ source, target });
const many = (n: number) =>
    Array.from({ length: n }, (_, i) => term(`word ${i}`, `词${i}`));

beforeEach(() => {
    serveSettings(mocks);
    file = [term("token", "词元"), term("agent", "智能体")];
    mocks.glossary.mockImplementation(async () => ({ terms: file }));
    mocks.putGlossary.mockImplementation(async (table: { terms: Term[] }) => {
        file = table.terms;
        return table;
    });
});

/** 表格里现在写着什么，一行两格 */
const table = () =>
    all(".set-terms li").map((line) =>
        [...line.querySelectorAll("input")].map((input) => input.value),
    );
const cell = (line: number, field: keyof Term) =>
    all<HTMLInputElement>(`.set-terms [data-field=${field}]`)[line];
/** 用来添加的那一行 */
const fresh = () => all<HTMLInputElement>(".set-term-new input");
const enter = () => q<HTMLFormElement>(".set-term-new")!.requestSubmit();
const paste = (input: HTMLInputElement, text: string): Event => {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { getData: () => text } });
    input.dispatchEvent(event);
    return event;
};

describe("添加", () => {
    it("左边按回车去填右边，右边按回车才添加；新词排在最前，光标回到左边接着写", async () => {
        await open("translation");
        const [left, right] = fresh();
        left.focus();
        type(left, " world model ");
        enter();
        expect(document.activeElement).toBe(right);
        expect(mocks.putGlossary).not.toHaveBeenCalled();

        type(right, "世界模型");
        enter();
        expect(document.activeElement).toBe(left);
        expect([left.value, right.value]).toEqual(["", ""]);
        await flush();
        expect(table()).toEqual([
            ["world model", "世界模型"],
            ["token", "词元"],
            ["agent", "智能体"],
        ]);
        expect(file[0]).toEqual(term("world model", "世界模型"));
        expect(lastToast()?.text).toBe("添加了“world model”");
    });

    it("右边留空也能添加，表示保留原文；左边空着什么也不做", async () => {
        await open("translation");
        const [left, right] = fresh();
        expect(button("添加").disabled).toBe(true);
        right.focus();
        enter();
        expect(document.activeElement).toBe(left);

        type(left, "MoE");
        right.focus();
        enter();
        await flush();
        expect(table()[0]).toEqual(["MoE", ""]);
        expect(cell(0, "target").placeholder).toBe("保留原文");
        expect(mocks.putGlossary).toHaveBeenCalledOnce();
    });

    it("表里已有的词再加一次，只换译法，位置不变；译法也一样就不用存", async () => {
        await open("translation");
        const [left, right] = fresh();
        for (const target of ["代理", "代理"]) {
            type(left, "agent");
            type(right, target);
            enter();
            await flush();
        }
        expect(table()).toEqual([
            ["token", "词元"],
            ["agent", "代理"],
        ]);
        expect(mocks.putGlossary).toHaveBeenCalledOnce();
        expect(lastToast()?.text).toBe("改了“agent”");
    });

    it("粘贴“原文 = 译法”就分别填好；粘贴许多行一次加进来；别的文字照常粘贴", async () => {
        await open("translation");
        const [left, right] = fresh();
        expect(paste(left, "diffusion").defaultPrevented).toBe(false);

        expect(paste(left, "diffusion = 扩散").defaultPrevented).toBe(true);
        expect([left.value, right.value]).toEqual(["diffusion", "扩散"]);
        expect(document.activeElement).toBe(right);
        expect(mocks.putGlossary).not.toHaveBeenCalled();

        paste(left, "# 常用\nprior：先验\ntoken\t令牌\n\nprior: 先验分布");
        await flush();
        expect(table()).toEqual([
            ["prior", "先验分布"],
            ["token", "令牌"],
            ["agent", "智能体"],
        ]);
        expect(lastToast()?.text).toBe("添加了2条术语");
    });

    it("没存上时表格退回文件里的内容，刚打的字还在，可以直接再试", async () => {
        await open("translation");
        mocks.putGlossary.mockRejectedValueOnce(new ApiError(500, "磁盘满了"));
        const [left, right] = fresh();
        type(left, "prior");
        type(right, "先验");
        enter();
        expect(table()).toHaveLength(3);
        await flush();
        await flush();
        expect(table()).toHaveLength(2);
        expect([left.value, right.value]).toEqual(["prior", "先验"]);
        expect(lastToast()).toMatchObject({
            kind: "err",
            text: "没有存上：磁盘满了",
        });

        enter();
        await flush();
        expect(table()[0]).toEqual(["prior", "先验"]);
    });
});

describe("直接改", () => {
    it("离开那一格就存下；没有改、把原文清空都不算改", async () => {
        await open("translation");
        fill(cell(0, "target"), "令牌");
        await flush();
        expect(file[0]).toEqual(term("token", "令牌"));
        fill(cell(0, "target"), " 令牌 ");
        fill(cell(0, "source"), "");
        await flush();
        expect(cell(0, "source").value).toBe("token");
        expect(mocks.putGlossary).toHaveBeenCalledOnce();
    });

    it("按 Esc 放弃这一格的改动", async () => {
        await open("translation");
        type(cell(1, "target"), "代");
        press(cell(1, "target"), "Escape");
        expect(cell(1, "target").value).toBe("智能体");
        expect(mocks.putGlossary).not.toHaveBeenCalled();
    });

    it("把原文改成表里另一个词，那一条就由它取代", async () => {
        await open("translation");
        fill(cell(1, "source"), "token");
        await flush();
        expect(table()).toEqual([["token", "智能体"]]);
    });

    it("上下键和回车到上一行、下一行的同一格，最后一行按回车就离开", async () => {
        await open("translation");
        const here = () => document.activeElement;
        cell(0, "target").focus();
        press(cell(0, "target"), "ArrowDown");
        expect(here()).toBe(cell(1, "target"));
        press(cell(1, "target"), "ArrowDown");
        expect(here()).toBe(cell(1, "target"));
        press(cell(1, "target"), "ArrowUp");
        expect(here()).toBe(cell(0, "target"));
        press(cell(0, "target"), "Enter");
        press(cell(1, "target"), "Enter");
        expect(here()).toBe(document.body);
    });
});

it("撤销只退回那一步，这期间从别处写进来的词还在", async () => {
    await open("translation");
    button("删除“token”").click();
    await flush();
    expect(table()).toEqual([["agent", "智能体"]]);

    file = [...file, term("prior", "先验")];
    unmountLast();
    await open("translation");
    undo();
    await flush();
    expect(table()).toEqual([
        ["token", "词元"],
        ["agent", "智能体"],
        ["prior", "先验"],
    ]);
    expect(file).toHaveLength(3);
});

it("文件里有读不懂的一行时说出原因，不摆出空表，免得一存就盖掉原来的；改好后重试就有", async () => {
    mocks.glossary.mockRejectedValueOnce(new ApiError(500, "第3行读不懂"));
    await open("translation");
    expect(q("[role=alert]")?.textContent).toContain("第3行读不懂");
    expect(q(".set-term-new")).toBeNull();
    button("重试").click();
    await flush();
    expect(q("[role=alert]")).toBeNull();
    expect(table()).toHaveLength(2);
});

describe("词多的时候", () => {
    it("到十三条才有查找；按原文或译法找，Esc 清空", async () => {
        file = many(12);
        await open("translation");
        expect(q(".set-find")).toBeNull();
        type(fresh()[0], "Prior");
        type(fresh()[1], "先验");
        enter();
        await flush();

        const find = q<HTMLInputElement>(".set-find input")!;
        type(find, "prior");
        expect(table()).toEqual([["Prior", "先验"]]);
        type(find, "词7");
        expect(table()).toEqual([["word 7", "词7"]]);
        type(find, "没有");
        expect(q(".set-none")?.textContent).toBe("没有找到这个词。");
        press(find, "Escape");
        expect(table()).toHaveLength(13);
    });

    it("一次最多列二百条，说清楚还有多少，仍然找得到", async () => {
        file = many(230);
        await open("translation");
        expect(table()).toHaveLength(200);
        expect(q(".set-none")?.textContent).toContain("还有30条");
        type(q<HTMLInputElement>(".set-find input")!, "word 229");
        expect(table()).toEqual([["word 229", "词229"]]);
        expect(q(".set-none")).toBeNull();
    });

    it("一条也没有时告诉人可以怎样加", async () => {
        file = [];
        await open("translation");
        expect(q(".set-none")?.textContent).toContain("还没有术语");
    });
});

it.each([
    ["world model = 世界模型", term("world model", "世界模型")],
    ["token\t词元", term("token", "词元")],
    ["prior → 先验", term("prior", "先验")],
    ["prior -> 先验", term("prior", "先验")],
    ["prior => 先验", term("prior", "先验")],
    ["prior：先验", term("prior", "先验")],
    ["prior: 先验", term("prior", "先验")],
    ['"prior" = "先验"', term("prior", "先验")],
    ["k = v = w", term("k", "v = w")],
    ["Mixture-of-Experts", term("Mixture-of-Experts")],
    [
        "https://arxiv.org/abs/1706.03762",
        term("https://arxiv.org/abs/1706.03762"),
    ],
])("粘贴的一行“%s”认得出原文和译法", (line, expected) => {
    expect(parseTerms(line)).toEqual([expected]);
});
