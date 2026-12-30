// @vitest-environment jsdom
// 作者在 arXiv 上改过几版的论文：平时译最新的，也可以挑一版。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import {
    $$,
    choose,
    dropIn,
    file,
    openTranslate,
    paste,
    snap,
    text,
    words,
} from "./_translatepage";

const ID = "2501.12948";
const picker = () => $$(".home-version")[0];
const menu = () => $$(".ui-menu [role=menuitem] > span").map(text);

describe("选译哪一版", () => {
    it("改过几版的列出来，挑一版就译那一版", async () => {
        const server = await openTranslate({ versions: { [ID]: 3 } });
        await paste(ID);
        expect(text(picker())).toBe("最新版");
        await choose("论文版本，最新版");
        expect(menu()).toEqual(["最新版", "第3版", "第2版", "第1版"]);
        await choose("第2版");
        expect(words()).toContain(`arXiv:${ID}v2`);
        await choose("开始翻译");
        expect(server.translate.mock.calls[0][0]).toBe(`${ID}v2`);
    });

    it("链接里写着版本的，一开始就是那一版；改回最新版就不带版本号", async () => {
        const server = await openTranslate({ versions: { [ID]: 3 } });
        await paste(`https://arxiv.org/abs/${ID}v1`);
        expect(text(picker())).toBe("第1版");
        expect(server.versions.mock.calls.map(([id]) => id)).toEqual([ID]);
        await choose("论文版本，第1版");
        await choose("最新版");
        await choose("开始翻译");
        expect(server.translate.mock.calls[0][0]).toBe(ID);
    });

    it("只有一版或问不到有几版时不出现，照样可以翻译", async () => {
        const server = await openTranslate({ versions: { [ID]: 1 } });
        await paste(ID);
        expect(picker()).toBeUndefined();
        await choose("换一篇");
        await paste("2412.19437");
        expect(picker()).toBeUndefined();
        await choose("开始翻译");
        expect(server.translate.mock.calls[0][0]).toBe("2412.19437");
    });

    it("库里译的是别的版本：挑了新版就另译一份，旧的留着", async () => {
        const server = await openTranslate({
            versions: { [ID]: 2 },
            tasks: [snap("old", { arxiv_id: `${ID}v1`, published_rev: 1 })],
        });
        await paste(ID);
        expect(words()).toContain("已经译好。");
        await choose("论文版本，最新版");
        await choose("第2版");
        expect(words()).toContain("会另译一版，已有的译本留着。");
        await choose("开始翻译");
        const [id, body] = server.translate.mock.calls[0];
        expect(id).toBe(`${ID}v2`);
        expect(body?.options).toMatchObject({ prefer: "fresh" });
    });

    it("粘贴的版本和译好的不是同一版时，说清楚译好的是哪一版", async () => {
        await openTranslate({
            versions: { [ID]: 2 },
            tasks: [snap("old", { arxiv_id: `${ID}v1`, published_rev: 1 })],
        });
        await paste(`${ID}v2`);
        expect(words()).toContain("已经译好的是第1版。");
    });

    it("只译自己的文件时用不着选版本", async () => {
        const server = await openTranslate({ versions: { [ID]: 3 } });
        await dropIn([file("paper.tex", "Hello")]);
        expect(picker()).toBeUndefined();
        expect(server.versions).not.toHaveBeenCalled();
    });
});
