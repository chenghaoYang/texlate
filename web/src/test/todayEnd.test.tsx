// @vitest-environment jsdom
// 今日的结尾：看完了就说看完了；明天想多看什么，点一下就记成关注的方向。
import { describe, expect, it, vi } from "vitest";
import { compose } from "../art/compose";
import { api, type Edition, type Theme } from "../api/client";
import { interests, type Direction } from "../explore/interests/directions";
import { MOST, night } from "../explore/today/evening";
import { wishesFrom } from "../explore/today/wishes";
import { redo, undo } from "../stores/undo";
import { directionServer, theme } from "./_directionkit";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import {
    $,
    button,
    edition,
    idle,
    mountToday,
    story,
    texts,
    toasts,
} from "./_todaykit";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

/** 三篇论文，讲到的主题各不相同；甲在故事里，乙丙在书架上 */
const papers = {
    甲: card("甲", { topics: ["自博弈", "知识蒸馏"] }),
    乙: card("乙", { topics: ["知识蒸馏", "投机解码"] }),
    丙: card("丙", { topics: ["投机解码", "知识蒸馏", "transformers"] }),
};
const TRAINING = theme("g1", {
    name: "后训练",
    keywords: ["损失函数", "自博弈", "知识蒸馏", "策略优化"],
});
const FAST = theme("g2", { name: "推理加速", keywords: ["投机解码"] });

async function open(
    themes: Theme[] = [TRAINING, FAST],
    over: Partial<Edition> = {},
    read: string[] = [],
) {
    const server = directionServer(themes);
    const now = edition(1, "", { papers, ...over });
    vi.spyOn(api, "today").mockImplementation((date) =>
        Promise.resolve(
            structuredClone({
                edition: { ...now, date: date || now.date },
                dates: [now.date, "2026-12-29"],
                consent: true,
                agent: "claude" as const,
                job: idle,
            }),
        ),
    );
    localStorage.setItem(
        "texlate-today-read",
        JSON.stringify({ [now.date]: read }),
    );
    return server;
}
const show = async (hash?: string) => {
    mountToday(hash);
    await flush();
};
const heading = () => texts(".today-end h2")[0];
const chips = () => texts(".today-wish");
const lit = () => texts('.today-wish[aria-pressed="true"]');
const press = async (name: string) => {
    button(name)!.click();
    await flush();
};

describe("看完没有", () => {
    it("还有没看的，写明几则，点了就接着看第一则没看的", async () => {
        await open([], {}, ["一"]);
        await show();
        expect(heading()).toBe("还有2则没看");
        await press("接着看");
        expect($("#story-title")?.textContent).toContain("问题二");
    });

    it("版面调换过先后时，接着看与翻页都照眼前的顺序", async () => {
        const wide = story("三", { format: "thread" });
        await open([], { stories: [story("一"), story("二"), wide] }, ["一"]);
        await show();
        expect(
            [...document.querySelectorAll<HTMLElement>("[data-story]")].map(
                (el) => el.dataset.story,
            ),
        ).toEqual(["一", "三", "二"]);
        await press("接着看");
        expect($("#story-title")?.textContent).toContain("问题三");
        await press("下一则");
        expect($("#story-title")?.textContent).toContain("问题二");
        expect($(".story-pager")?.textContent).toBe("3/3");
    });

    it("都看完了就说看完了，写明明天还有", async () => {
        await open([], {}, ["一", "二", "三"]);
        await show();
        expect(heading()).toBe("今天看完了");
        expect(texts(".today-end p")).toEqual(["明天打开时会有新的一期。"]);
        expect(button("接着看")).toBeUndefined();
    });

    it("故事少时说明缘由，没看完的照样能接着看", async () => {
        await open([], { stories: [story("一")] });
        await show();
        expect(heading()).toBe("还有1则没看");
        expect(texts(".today-end p")[0]).toContain("论文库里的论文还少");
        expect(texts(".today-end .ui-pill")).toEqual([
            "接着看",
            "翻译一篇论文",
        ]);
    });

    it("往期看完了不提明天，也不问明天想看什么", async () => {
        await open(undefined, {}, []);
        localStorage.setItem(
            "texlate-today-read",
            JSON.stringify({ "2026-12-29": ["一", "二", "三"] }),
        );
        await show("#/discover?date=2026-12-29");
        expect(heading()).toBe("这一期看完了");
        expect($(".today-end")?.textContent).not.toContain("明天");
        expect(chips()).toEqual([]);
    });
});

describe("明天想多看什么", () => {
    it("给出今天的论文讲到的主题，讲得多的在前", async () => {
        await open();
        await show();
        expect(chips()).toEqual([
            "知识蒸馏",
            "自博弈",
            "投机解码",
            "损失函数",
            "策略优化",
        ]);
        expect(lit()).toEqual([]);
    });

    it("点一下就关注，再点一下就不再关注", async () => {
        const { data } = await open();
        await show();
        await press("自博弈");
        expect(lit()).toEqual(["自博弈"]);
        expect(data.themes.map(({ name }) => name)).toContain("自博弈");
        expect(toasts()).toEqual(["已关注「自博弈」"]);
        expect(texts(".today-wished > p")).toEqual([
            "明天会多找「自博弈」的新论文。",
        ]);
        await press("自博弈");
        expect(lit()).toEqual([]);
        expect(data.themes.map(({ name }) => name)).not.toContain("自博弈");
    });

    it("选过以后能去「我的兴趣」里看，打开就是刚选的那一个", async () => {
        await open();
        await show();
        expect(button("在我的兴趣里调整")).toBeUndefined();
        await press("投机解码");
        await press("自博弈");
        await press("在我的兴趣里调整");
        expect(texts(".interests h3.interest-name")).toEqual(["自博弈"]);
    });

    it("⌘Z 撤得掉，还能重做", async () => {
        await open();
        await show();
        await press("自博弈");
        undo();
        expect(lit()).toEqual([]);
        redo();
        await flush();
        expect(lit()).toEqual(["自博弈"]);
    });

    it("没写成时还是没选中，说明原因", async () => {
        const { edit } = await open();
        await show();
        edit.mockRejectedValueOnce(new Error("断了"));
        await press("自博弈");
        expect(lit()).toEqual([]);
        expect(toasts()).toEqual(["断了"]);
    });

    it("选了不换上别的，当天再打开还是这几样", async () => {
        await open();
        await show();
        const before = chips();
        await press("知识蒸馏");
        await press("投机解码");
        expect(chips()).toEqual(before);
        unmountLast();
        await show();
        expect(chips()).toEqual(before);
        expect(lit()).toEqual(["知识蒸馏", "投机解码"]);
    });

    it("还没读到有哪些方向时先不问", async () => {
        const { read } = await open();
        read.mockRejectedValue(new Error("断了"));
        await show();
        expect(interests.failed).toBe(true);
        expect($(".today-wishes")).toBeUndefined();
    });
});

describe("挑哪几样", () => {
    const issue = edition(1, "", { papers, stories: [story("一")] });
    const as = (themes: Theme[]): Direction[] =>
        themes.map((one) => ({ ...one, key: one.id }));

    it("每个方向先各取两样，不让一个方向占满", () => {
        const many = theme("g1", {
            keywords: ["知识蒸馏", "自博弈", "transformers", "甲", "乙", "丙"],
        });
        expect(wishesFrom(issue, as([many, FAST])).slice(0, 3)).toEqual([
            "知识蒸馏",
            "自博弈",
            "投机解码",
        ]);
        expect(wishesFrom(issue, as([many, FAST]))).toHaveLength(MOST);
    });

    it("已经单独关注的、静音的方向里的都不给", () => {
        const own = theme("own", { name: "自博弈" });
        const quiet = { ...FAST, muted: true };
        expect(wishesFrom(issue, as([TRAINING, own, quiet]))).toEqual([
            "知识蒸馏",
            "损失函数",
            "策略优化",
        ]);
    });
});

/** 剪口的外框 */
function box(path: string) {
    const points = [...path.matchAll(/[MLQ ]?(-?[\d.]+) (-?[\d.]+)/g)].map(
        ([, x, y]) => [Number(x), Number(y)],
    );
    const [xs, ys] = [0, 1].map((i) => points.map((point) => point[i]));
    return {
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
    };
}

it.each([600, 672, 900, 1120, 1480])(
    "卡片宽%i时，每颗星都在天上，不碰文字也不碰月亮的光晕",
    (width) => {
        const all = Array.from({ length: MOST }, (_, i) => i);
        const height = width < 800 ? 350 : 310;
        const horizon = 1 - 96 / height;
        const { w, h, sheets } = compose(
            { motif: "terrain", hue: 255, seed: 1 },
            { width, height, plate: 0 },
            night(horizon, all),
        );
        const sky = sheets.find(({ cut }) => cut && cut.length > MOST)!;
        const [halo, ...stars] = sky.cut!;
        // 圆从最左边一点画起，后面跟着两段半圆，半径写在弧线里
        const [, from, y, r] = /^M([-\d.]+) ([-\d.]+)a([-\d.]+)/
            .exec(halo)!
            .map(Number);
        const moon = [from + r, y];
        expect(stars).toHaveLength(MOST);
        for (const star of stars) {
            const { left, right, top, bottom } = box(star);
            expect(left).toBeGreaterThan(w * 0.64 - 6);
            expect(right).toBeLessThan(w);
            expect(top).toBeGreaterThan(0);
            expect(bottom).toBeLessThan(h * horizon);
            const away = Math.hypot(
                (left + right) / 2 - moon[0],
                (top + bottom) / 2 - moon[1],
            );
            expect(away).toBeGreaterThan(r + (right - left) / 2 - 1);
        }
    },
);
