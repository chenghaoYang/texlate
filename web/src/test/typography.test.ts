// @vitest-environment jsdom
// 排版设置：改动记在哪一套预设上，换预设、换字体时哪些跟着变，哪些留下。

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createRoot } from "solid-js";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { holdPlace } from "../typography/hold";
import { faceRules, stacks } from "../typography/faces";
import { PAIRING_IDS } from "../typography/table";

type Settings = typeof import("../typography/settings");
let type: Settings;

/** 相当于关掉应用再打开 */
const reopen = async () => {
    vi.resetModules();
    type = await import("../typography/settings");
};
const choose = async (id: Parameters<Settings["choosePreset"]>[0]) => {
    type.choosePreset(id);
    await vi.waitFor(() => expect(type.swapping()).toBe(false));
};

beforeEach(async () => {
    localStorage.clear();
    await reopen();
});

describe("预设与改动", () => {
    it("改动记在当前那套预设上，切走再切回来还在", async () => {
        type.tune({ line: 2 });
        await choose("clear");
        expect(type.changed()).toBe(false);
        expect(type.look().line).toBe(1.75);
        await choose("paper");
        expect(type.look().line).toBe(2);
    });

    it("调回预设原来的数值，就不再算改过", () => {
        type.tune({ size: 21, align: "start" });
        expect(type.changed()).toBe(true);
        type.tune({ size: type.usual().size, align: "auto" });
        expect(type.changed()).toBe(false);
    });

    it("恢复只动当前这一套", async () => {
        type.tune({ size: 22 });
        await choose("letter");
        type.tune({ size: 16 });
        type.restore();
        await vi.waitFor(() => expect(type.changed()).toBe(false));
        await choose("paper");
        expect(type.look().size).toBe(22);
    });

    it("换字体搭配，行距和行宽跟着新字体走，自己调过的留下", async () => {
        type.tune({ measure: 32 });
        type.chooseFonts("kai");
        await vi.waitFor(() => expect(type.look().fonts).toBe("kai"));
        expect(type.look().line).toBe(1.6);
        expect(type.look().measure).toBe(32);
    });

    it("字号到头就停，也能一步回到预设的字号", () => {
        for (let i = 0; i < 20; i++) type.resize(1);
        expect(type.look().size).toBe(type.RANGES.size.max);
        type.resize();
        expect(type.look().size).toBe(18);
        expect(type.changed()).toBe(false);
    });

    it("字体还没备齐时又点了别的，只认最后一次", async () => {
        const shown: string[] = [];
        const page = {
            text: () => "字",
            hold(change: () => void) {
                change();
                shown.push(type.look().fonts);
            },
        };
        createRoot(() => type.provideLongText(page));
        type.choosePreset("letter");
        type.choosePreset("clear");
        expect(type.preset()).toBe("clear");
        await vi.waitFor(() => expect(type.swapping()).toBe(false));
        expect(shown).toEqual(["clear"]);
    });
});

describe("接过旧版单独存的纸色", () => {
    const OLD = "texlate-paper-theme";

    it("选过的纸色记到当前预设的两种外观上，旧的那份删掉，之后照新设置来", async () => {
        await choose("letter");
        localStorage.setItem(OLD, "jade");
        await reopen();
        expect([type.look().light, type.look().dark]).toEqual(["jade", "jade"]);
        expect(type.lookOf("paper").light).toBe("ivory");
        expect(localStorage.getItem(OLD)).toBeNull();
        type.tune({ light: "snow" });
        await reopen();
        expect([type.look().light, type.look().dark]).toEqual(["snow", "jade"]);
    });

    it("没选过、停在旧默认值、或认不出的，都用预设自己的纸", async () => {
        for (const old of ["auto", "parchment", null]) {
            localStorage.clear();
            if (old) localStorage.setItem(OLD, old);
            await reopen();
            expect(type.look().light).toBe("ivory");
            expect(type.changed()).toBe(false);
            expect(localStorage.getItem(OLD)).toBeNull();
        }
    });
});

describe("显示方式", () => {
    it("选「对照精读」就逐段对照，离开后回到只看译文", async () => {
        await choose("bilingual");
        expect(type.view()).toBe("pair");
        await choose("paper");
        expect(type.view()).toBe("zh");
    });

    it("自己选的显示方式，换预设时不动", async () => {
        type.setView("side");
        await choose("night");
        expect(type.view()).toBe("side");
    });

    it("逐段对照时一行不超过 34 个字，自己定过行宽的照自己的", () => {
        type.setView("pair");
        expect(type.measure()).toBe(34);
        type.tune({ measure: 40 });
        expect(type.measure()).toBe(40);
    });
});

describe("保存", () => {
    it("重新打开后还是上次的样子", async () => {
        await choose("journal");
        type.tune({ size: 19 });
        type.setFocusMode(true);
        await reopen();
        expect(type.preset()).toBe("journal");
        expect(type.look()).toMatchObject({ size: 19, paragraph: "indent" });
        expect(type.focusMode()).toBe(true);
    });

    it("存的内容认不出时，只有那几项退回预设", async () => {
        const changes = {
            paper: { size: 99, line: 1.6, fonts: "papyrus", colour: "red" },
            gone: { size: 20 },
        };
        const saved = { preset: "paper", view: "upside-down", changes };
        localStorage.setItem(type.TYPE_KEY, JSON.stringify(saved));
        await reopen();
        expect(type.look()).toMatchObject({ size: 18, line: 1.6 });
        expect(type.look().fonts).toBe("paper");
        expect(type.view()).toBe("zh");

        localStorage.setItem(type.TYPE_KEY, "{坏了");
        await reopen();
        expect(type.preset()).toBe("paper");
        expect(type.changed()).toBe(false);
    });
});

describe("字体", () => {
    const covers = (rule: string, char: string) => {
        const code = char.codePointAt(0)!;
        const ranges = /unicode-range:\s*([^;}]+)/.exec(rule)?.[1].split(",");
        return !!ranges?.some((range) => {
            const [from, to] = range.trim().slice(2).split("-");
            const low = parseInt(from, 16);
            return code >= low && code <= (to ? parseInt(to, 16) : low);
        });
    };

    it("中文段落里先用西文字体，弯引号、破折号和省略号仍归中文字体", () => {
        const rules = faceRules().split("\n");
        for (const id of PAIRING_IDS) {
            const [first] = stacks(id).mixed.split(",");
            // TX Charter 在 styles/fonts.css 里登记
            const own = rules.filter((rule) =>
                rule.includes(`family:${first}`),
            );
            for (const rule of own)
                for (const char of "“”‘’—…·")
                    expect(covers(rule, char), rule + char).toBe(false);
            if (id !== "paper")
                expect(
                    own.some((rule) => covers(rule, "a")),
                    id,
                ).toBe(true);
        }
    });

    it("选的字体这台电脑没装，正文照宋体排，选择仍记着", async () => {
        /** 打开应用，按需下载的系统字体装着或没装 */
        const start = async (installed: boolean) => {
            const load = () =>
                installed ? Promise.resolve() : Promise.reject(new Error());
            vi.stubGlobal(
                "FontFace",
                class {
                    load = load;
                },
            );
            await reopen();
            const { publishType } = await import("../typography/publish");
            const root = document.createElement("div");
            publishType(root);
            return (name: string) => root.style.getPropertyValue(name);
        };
        type.tune({ fonts: "fang" });

        const plain = await start(false);
        await vi.waitFor(() =>
            expect(plain("--font-read")).toBe(stacks("paper").mixed),
        );
        expect(plain("--type-line")).toBe("1.8");
        expect(type.fonts()).toBe("fang");

        const full = await start(true);
        await vi.waitFor(() =>
            expect(full("--font-read")).toBe(stacks("fang").mixed),
        );
        expect(full("--type-line")).toBe("1.7");
        vi.unstubAllGlobals();
    });

    it("思源宋体的引号从带有它们的分片里取", () => {
        const sheet = readFileSync(
            createRequire(import.meta.url).resolve(
                "@fontsource-variable/noto-serif-sc/index.css",
            ),
            "utf8",
        );
        const slice = (file: string) =>
            sheet.split("@font-face").find((face) => face.includes(file)) ?? "";
        expect(covers(slice("simplified-wght-normal-3.woff2"), "“")).toBe(true);
        expect(covers(slice("sc-latin-wght-normal.woff2"), "’")).toBe(true);
    });
});

describe("改排版时留在原处", () => {
    /** 一页长文：盯住的那一行在正文 3000 处，`zoom` 倍字号下随之变化；滚动条只能停在整数 */
    function page(from = 2700) {
        const scroller = document.createElement("div");
        let at = from;
        Object.defineProperty(scroller, "scrollTop", {
            get: () => at,
            set: (value: number) => (at = Math.max(Math.round(value), 0)),
        });
        let zoom = 1;
        const line = () => 3000.4 * zoom - at;
        const enlarge = (next: number) => void (zoom = next);
        return {
            scroller,
            line,
            enlarge,
            resize: (next: number, reading?: number) =>
                holdPlace(
                    scroller,
                    () => enlarge(next),
                    () => line,
                    reading,
                ),
        };
    }

    it("读到的那一行不动", () => {
        const { line, resize } = page();
        const before = line();
        resize(1.17);
        expect(Math.abs(line() - before)).toBeLessThanOrEqual(1);
    });

    it("来回改许多次再改回原样，一个像素也不差", () => {
        const { scroller, resize } = page();
        for (const zoom of [1.06, 1.11, 1.17, 1.11, 1.06, 0.94, 1])
            resize(zoom);
        expect(scroller.scrollTop).toBe(2700);
    });

    it("自己滚动过之后，以新的位置为准", () => {
        const { scroller, line, resize } = page();
        resize(1.2);
        scroller.scrollTop += 400;
        const before = line();
        resize(1);
        expect(Math.abs(line() - before)).toBeLessThanOrEqual(1);
    });

    it("停在最顶上时一直停在最顶上，题目不会被切掉", () => {
        const { scroller, resize } = page(0);
        for (const zoom of [1.06, 1.17, 0.94, 1.3]) {
            resize(zoom);
            expect(scroller.scrollTop).toBe(0);
        }
    });

    it("停在最顶上、却指明了读着下面哪一行时，还是留住那一行", () => {
        const { line, resize } = page(0);
        const before = line();
        resize(1.17, 400);
        expect(Math.abs(line() - before)).toBeLessThanOrEqual(1);
    });

    it("眼前是一张没有字的大图时，留住那张图", () => {
        const { scroller, line, enlarge } = page();
        document.body.append(scroller);
        const figure = scroller.appendChild(document.createElement("figure"));
        figure.getBoundingClientRect = () => ({ top: line() }) as DOMRect;
        document.elementFromPoint = () => figure;
        onTestFinished(() => {
            delete (document as Partial<Document>).elementFromPoint;
            scroller.remove();
        });
        const before = line();
        holdPlace(scroller, () => enlarge(1.17));
        expect(Math.abs(line() - before)).toBeLessThanOrEqual(1);
    });

    it("离顶上不远，缩小时顶到了头，改回来仍在原处", () => {
        const { scroller, resize } = page(30);
        for (const zoom of [0.94, 0.9, 1]) resize(zoom);
        expect(scroller.scrollTop).toBe(30);
    });
});
