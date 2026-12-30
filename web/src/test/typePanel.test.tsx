// @vitest-environment jsdom
// 「Aa」面板、设置页里的平铺版和对应的命令：改的是同一份设置。

import { beforeEach, describe, expect, it, vi } from "vitest";

import TypeButton from "../reader/type/TypeButton";
import { menuSummary } from "../shell/menubar";
import { registerFaces } from "../typography/faces";
import {
    changed,
    focusMode,
    look,
    preset,
    provideLongText,
    refreshType,
    swapping,
    tune,
    view,
    type LongText,
} from "../typography/settings";
import { ty } from "../typography/strings";
import TypeSettings from "../typography/TypeSettings";
import { bindCommandKeys, commandSets, type Command } from "../ui/commands";
import { $$, choose, press, text } from "./_dom";
import { mountToBody } from "./helpers";

const settled = () => vi.waitFor(() => expect(swapping()).toBe(false));
const button = (name: string) =>
    $$("button").find((each) => text(each) === name);
const command = (id: string) =>
    commandSets()
        .flatMap((set) => set.commands)
        .find((each) => each.id === id)!;
const within = (id: string) => command(id).children!() as Command[];

/** 一页正在看的长文 */
const showPage = (able: Partial<LongText>) =>
    mountToBody(() => {
        provideLongText({
            text: () => "",
            hold: (change) => change(),
            ...able,
        });
        return null;
    });
/** 面板里有没有这个控件 */
const offers = (label: string) =>
    $$('[role="radiogroup"], input').some(
        (each) =>
            each.getAttribute("aria-label") === label ||
            text(each.closest("label")).startsWith(label),
    );

beforeEach(() => {
    localStorage.clear();
    refreshType();
});

describe("「Aa」面板", () => {
    const open = async () => {
        mountToBody(() => <TypeButton />);
        await choose(ty.title);
    };

    it("点一张卡片就换成那套预设", async () => {
        await open();
        const card = $$<HTMLInputElement>(".ty-presets input").find(
            (each) => each.value === "journal",
        )!;
        card.click();
        await settled();
        expect(preset()).toBe("journal");
        const picked = $$<HTMLInputElement>(".ty-presets :checked");
        expect(picked.map((each) => each.value)).toEqual(["journal"]);
    });

    it("改过才出现「恢复这套预设」，点了就回到原样", async () => {
        await open();
        expect(button(ty.restore)).toBeUndefined();
        await choose(ty.bigger);
        expect(look().size).toBe(19);
        await choose(ty.restore);
        await settled();
        expect(look().size).toBe(18);
        expect(button(ty.restore)).toBeUndefined();
    });

    it("眼前的长文带着原文，才能选怎样看译文与原文", async () => {
        await open();
        expect(offers(ty.view)).toBe(false);
        showPage({ bilingual: () => true });
        expect(offers(ty.view)).toBe(true);
        await choose(ty.views.side);
        expect(view()).toBe("side");
    });

    it("眼前的长文只管字，就不给行宽、段落和焦点模式，纸色照样能选", async () => {
        const LAYOUT = [ty.measure, ty.paragraph, ty.align, ty.focus];
        await open();
        await choose(ty.custom);
        expect([ty.line, ty.paper].map(offers)).toEqual([true, true]);
        expect(LAYOUT.filter(offers)).toEqual([]);
        showPage({ layout: () => true });
        expect(LAYOUT.filter(offers)).toEqual(LAYOUT);
    });

    it("其余的设置在「自定」里，进去和回来焦点都落在那个按钮上", async () => {
        await open();
        expect($$(".ui-slider")).toHaveLength(0);
        await choose(ty.custom);
        expect($$(".ui-slider").length).toBeGreaterThan(0);
        expect(document.activeElement?.getAttribute("aria-label")).toBe(
            ty.back,
        );
        await choose(ty.back);
        expect(text(document.activeElement)).toBe(ty.custom);
    });

    it("这台电脑上没有的字体不列出来", async () => {
        await open();
        await choose(ty.custom);
        const names = $$(".ty-fonts strong").map(text);
        expect(names).toContain("霞鹜文楷");
        expect(names).not.toContain("仿宋");
    });

    it("已经选了却没装的字体仍列着，写明正文暂用什么", async () => {
        registerFaces();
        tune({ fonts: "fang" });
        await open();
        await choose(ty.custom);
        await vi.waitFor(() => expect($$(".ty-note")).toHaveLength(1));
        const [group] = $$(".ty-fonts");
        const picked = group.querySelector<HTMLInputElement>(":checked")!;
        expect(picked.value).toBe("fang");
        expect(text(picked.closest("label"))).toContain(ty.notInstalled);
        const [note] = $$(".ty-note");
        expect(text(note)).toBe(ty.fontsMissing("Fangsong"));
        expect(group.getAttribute("aria-describedby")).toBe(note.id);
    });
});

describe("排版的命令", () => {
    beforeEach(() => {
        mountToBody(() => {
            bindCommandKeys();
            return <TypeButton />;
        });
    });

    it("⌘+、⌘- 和 ⌘0 改的是正文字号", () => {
        press("=", { metaKey: true });
        press("=", { metaKey: true });
        expect(look().size).toBe(20);
        press("-", { metaKey: true });
        expect(look().size).toBe(19);
        press("0", { metaKey: true });
        expect(changed()).toBe(false);
    });

    it("菜单栏里预设直接展开，勾着正在用的那一套", async () => {
        const [menu] = menuSummary(commandSets());
        const presets = menu.items.find((each) => each.id === "type-preset")!;
        expect(presets.items).toHaveLength(6);
        within("type-preset")
            .find((each) => each.id.endsWith("letter"))!
            .run();
        await settled();
        const on = within("type-preset").filter((each) => each.checked);
        expect(on.map((each) => each.id)).toEqual(["type-preset:letter"]);
    });

    it("焦点模式按一次开，再按一次关；眼前没有用得上它的长文就不出现", () => {
        expect(command("type-focus")).toBeUndefined();
        showPage({ layout: () => true });
        command("type-focus").run();
        expect(focusMode()).toBe(true);
        expect(command("type-focus").checked).toBe(true);
        command("type-focus").run();
        expect(focusMode()).toBe(false);
    });
});

describe("设置页里的平铺版", () => {
    it("不用进第二层，样张跟着显示方式变", async () => {
        mountToBody(() => <TypeSettings />);
        expect($$(".ui-slider").length).toBeGreaterThan(0);
        expect(button(ty.custom)).toBeUndefined();
        await choose(ty.views.pair);
        expect($$(".ty-sample")[0].dataset.view).toBe("pair");
    });

    it("恢复的入口排在最后，出现时上面的不挪动", () => {
        mountToBody(() => <TypeSettings />);
        const rows = () => $$(".ty-settings > :last-child > *");
        const before = rows();
        tune({ line: 2 });
        expect(rows().slice(0, before.length)).toEqual(before);
        expect(text(rows().at(-1))).toBe(ty.restore);
    });
});
