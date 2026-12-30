// @vitest-environment jsdom
// 给人挑的方向：名字与后端词表一字不差，选了才查得到论文；每个方向的剪纸各不相同。
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { designOf } from "../art/look";

const LEXICON = readFileSync(
    "../src/texlate/server/explore/lexicon.py",
    "utf8",
);
const [, block] = /^AREAS: .*? = \{\n(.*?)^\}/ms.exec(LEXICON)!;
const known = [...block.matchAll(/\("(.+?)", "(.+?)"\)/g)];

const areasIn = async (lang: "zh" | "en") => {
    localStorage.setItem("texlate-lang", lang);
    vi.resetModules();
    return (await import("../explore/interests/areas")).AREAS;
};

it("两种语言里的名字都在后端的大方向里", async () => {
    const chinese = (await areasIn("zh")).map(({ name }) => name);
    const english = (await areasIn("en")).map(({ name }) => name);
    expect(known.length).toBeGreaterThanOrEqual(chinese.length);
    expect(known.map(([, zh]) => zh)).toEqual(expect.arrayContaining(chinese));
    expect(english).toEqual(
        chinese.map((name) => known.find(([, zh]) => zh === name)![2]),
    );
});

it("十二个方向十二种剪法", async () => {
    const areas = await areasIn("zh");
    const designs = areas.map(({ art }) => designOf({ ...art, hue: 255 }));
    expect(new Set(designs).size).toBe(12);
});
