// @vitest-environment jsdom
// 怎么译：语言、模型和选项各自改了什么，后端就收到什么；没动过的不发，跟随设置。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import type { Channel } from "../api/client";
import { choices, choose as change } from "../home/choices";
import {
    $$,
    choose,
    dropIn,
    file,
    openTranslate,
    paste,
    settle,
    text,
    words,
} from "./_translatepage";

const FRONT = { abstract: true, title: true, author: false };

const channel = (over: Partial<Channel>): Channel =>
    ({
        id: "relay",
        name: "中转",
        preset: "custom",
        enabled: true,
        has_api_key: true,
        has_env_key: false,
        models: [],
        ...over,
    }) as Channel;

const CHANNELS = {
    service: "ready" as const,
    active_id: "relay",
    active_model: "glm-5.2",
    channels: [
        channel({
            models: [
                // 两个别名指向同一个真正的模型，只该出现一次
                { model: "fast", redirect_model: "glm-5.2" },
                { model: "glm-5.2" },
                { model: "hidden", enabled: false },
            ] as never,
        }),
        channel({
            id: "mac",
            name: "本机助手",
            preset: "local-agent",
            models: [{ model: "claude-local" }] as never,
        }),
        channel({ id: "off", name: "停用的", enabled: false }),
        channel({ id: "empty", name: "没有密钥", has_api_key: false }),
    ],
};

/** 认出是什么之后按下主按钮，button 是上面写的字 */
const sent = async (button = "开始翻译") => {
    await vi.waitFor(() => choose(button));
    await settle();
};
const row = () => $$(".home-choices button").map(text);
const items = () => $$(".ui-menu [role=menuitem]").map(text);

describe("什么都不改", () => {
    it("只送编号与要译的部分，模型和语言跟随设置", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        expect(row()).toEqual(["译成简体中文", "glm-5.2", "选项"]);
        await paste("2501.13001");
        await sent();
        expect(server.translate).toHaveBeenCalledWith(
            "2501.13001",
            { options: { front_matter: FRONT } },
            undefined,
        );
    });

    it("还没有可用的模型时先说清楚，不等提交了再报错", async () => {
        await openTranslate({ channels: { active_id: "" } });
        expect(words()).toContain("还没有可用的模型。");
        expect(
            $$<HTMLAnchorElement>(".home-nokey a")[0].getAttribute("href"),
        ).toBe("#/settings");
    });
});

describe("换语言和模型", () => {
    it("菜单里只有能用的模型，按渠道分组；发出去的是模型真正的名字", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        await choose("glm-5.2");
        expect(items()).toEqual([
            "默认（glm-5.2）",
            "glm-5.2",
            "Claude Code",
            "手动填写模型…",
            "管理模型…",
        ]);
        await choose("glm-5.2", $$(".ui-menu")[0]);
        await paste("2501.13002");
        await sent();
        expect(server.translate.mock.calls[0][1]).toMatchObject({
            model: "glm-5.2",
            options: { channel_id: "relay" },
        });
    });

    it("换成别的语言，标题跟着变，也一起发出去", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        await choose("译成简体中文");
        await choose("英文");
        expect(words()).toContain("把论文译成英文");
        await paste("2501.13003");
        await sent();
        expect(server.translate.mock.calls[0][1]).toMatchObject({
            target_lang: "en",
        });
    });

    it("说了手动填写却没有填模型名时，不提交", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        await paste("2501.13004");
        await choose("glm-5.2");
        await choose("手动填写模型…");
        await sent();
        expect(server.translate).not.toHaveBeenCalled();
        expect(words()).toContain("先填写模型名称");
        change({ model: " my-model " });
        await sent();
        expect(server.translate.mock.calls[0][1]).toMatchObject({
            model: "my-model",
        });
    });
});

describe("选项", () => {
    it("改了几项就写几项，只发改过的", async () => {
        const server = await openTranslate({
            settings: { concurrency: 6, engine: "xelatex" },
        });
        await choose("选项");
        const engines = $$(".home-options [role=radio], .home-options button");
        engines.find((el) => text(el) === "pdfLaTeX")!.click();
        change({
            concurrency: 99,
            terms: false,
            author: true,
            share: true,
            glossary: " attention = 注意力 ",
        });
        expect(row().at(-1)).toBe("选项（6）");
        await paste("2501.13005");
        await sent();
        expect(server.translate.mock.calls[0][1]).toEqual({
            glossary: "attention = 注意力",
            options: {
                front_matter: { ...FRONT, author: true },
                engine: "hjfy-pdflatex",
                // 超出范围的收到能用的最大值
                concurrency: 16,
                auto_glossary: false,
                share_pack: true,
            },
        });
    });

    it("恢复默认后都不算改过，选好的语言和模型不动", async () => {
        await openTranslate({ channels: CHANNELS });
        change({ lang: "en", channel: "mac", model: "claude-local" });
        await choose("选项");
        change({ html: true, main: "a.tex" });
        expect(row().at(-1)).toBe("选项（2）");
        await choose("恢复默认");
        expect(row()).toEqual(["译成英文", "Claude Code", "选项"]);
    });

    it("选回设置里的那个值，就不算改过", async () => {
        await openTranslate({ settings: { engine: "xelatex" } });
        await choose("选项");
        const engine = (name: string) =>
            $$(".home-options [role=radio], .home-options button")
                .find((el) => text(el) === name)!
                .click();
        engine("自动");
        expect(row().at(-1)).toBe("选项（1）");
        engine("XeLaTeX");
        expect(row().at(-1)).toBe("选项");
    });

    it("上传文件时带上渠道、主文件与术语表；沿用译文和原文来源只对 arXiv 有意义，不发", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        change({
            channel: "relay",
            model: "glm-5.2",
            main: " paper/main.tex ",
            glossary: "a = 甲",
            prefer: "fresh",
            html: true,
        });
        await dropIn([file("source.tex")]);
        await settle();
        await sent();
        expect(server.upload.mock.calls[0].slice(1, 3)).toEqual([
            {
                title: "source",
                model: "glm-5.2",
                target_lang: undefined,
                main: "paper/main.tex",
                options: {
                    front_matter: FRONT,
                    glossary: "a = 甲",
                    channel_id: "relay",
                },
            },
            undefined,
        ]);
    });

    it("译过的段落沿用还是重译、从网页版取原文，都随 arXiv 论文发出去", async () => {
        const server = await openTranslate();
        change({ prefer: "reuse", html: true });
        await paste("2501.13007");
        await sent();
        expect(server.translate.mock.calls[0][1]?.options).toMatchObject({
            prefer: "reuse",
            source: "html",
        });
    });

    it("临时密钥随上传一起发；只敲了空格等于没填", async () => {
        const server = await openTranslate();
        change({ key: "sk-once" });
        await dropIn([file("a.tex")]);
        await settle();
        await sent();
        expect(server.upload.mock.lastCall?.[2]).toEqual({
            apiKey: "sk-once",
        });
        change({ key: "   " });
        await dropIn([file("b.share.zip")]);
        await settle();
        await sent("导入");
        expect(server.shareImport.mock.lastCall?.[2]).toBeUndefined();
    });

    it("译文包沿用打包时的模型，不把选中的渠道发给导入", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        change({ channel: "relay", model: "glm-5.2" });
        await dropIn([file("pack.share.zip")]);
        await settle();
        await sent("导入");
        expect(server.shareImport.mock.calls[0][1]).toEqual({
            front_matter: FRONT,
        });
    });

    it("填了临时密钥就不再用选中的渠道，它的模型也不算数", async () => {
        const server = await openTranslate({ channels: CHANNELS });
        change({ channel: "relay", model: "glm-5.2" });
        change({ key: " sk-once " });
        await paste("2501.13006");
        await sent();
        const [, body, key] = server.translate.mock.calls[0];
        expect(body).toEqual({ options: { front_matter: FRONT } });
        expect(key).toEqual({ apiKey: "sk-once" });
        expect(choices.key).toBe("");
    });
});
