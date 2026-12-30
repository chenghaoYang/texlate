// @vitest-environment jsdom
// 我的兴趣：一排方向签，抽得高就多看，塞到底是静音。鼠标和键盘都能调，每一步都能撤销。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Edition } from "../api/client";
import { interests, resetDirections } from "../explore/interests/directions";
import Interests from "../explore/interests/Interests";
import { loadShelf } from "../library/shelf";
import { route } from "../router";
import { toast } from "../stores/toastStore";
import { clearUndo, redo, undo } from "../stores/undo";
import { MenuHost } from "../ui/menu";
import { directionServer, theme } from "./_directionkit";
import { $$, choose, press, text, type } from "./_dom";
import { group, libraryServer } from "./_librarykit";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { edition } from "./_todaykit";
import { mountToBody } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const REASONING = theme("t1", {
    name: "推理",
    weight: 0.9,
    keywords: ["思维链", "自我验证"],
    queries: ["chain of thought"],
    questions: ["多想就更准吗？"],
    papers: ["甲", "乙"],
});
const VIDEO = theme("t2", {
    name: "视频理解",
    weight: 0.5,
    hue: 45,
    queries: ["video"],
});

let server: ReturnType<typeof directionServer>;
const slips = () => $$(".slip[role=slider]");
const names = () => slips().map((el) => el.getAttribute("aria-label"));
const slip = (name: string) =>
    slips().find((el) => el.getAttribute("aria-label")!.startsWith(name))!;
const amount = (name: string) => slip(name).getAttribute("aria-valuetext");
const heading = () => text($$("h3.interest-name")[0]);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const settled = async () => {
    await flush();
    await flush();
};

/** 每只袖子高 200，签露出多高由它自己的 --height 说了算 */
const REACH = 200;
function measured() {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
            const lift = this.matches(".slip-sheet")
                ? Number(
                      (this as HTMLElement).style.getPropertyValue("--height"),
                  )
                : 1;
            const top = REACH * (1 - lift);
            const box = { left: 0, right: 100, width: 100, x: 0, y: top };
            return { ...box, top, bottom: REACH, height: REACH } as DOMRect;
        },
    );
}
let clock = 1000;
function point(el: Element, kind: string, clientY: number, after = 0) {
    clock += after;
    const e = new PointerEvent(kind, { bubbles: true, clientY, pointerId: 1 });
    Object.defineProperty(e, "timeStamp", { value: clock });
    el.dispatchEvent(e);
}
/** 按住拖 dy 像素，往下为正；quick 是甩出去，不是放手 */
async function drag(name: string, dy: number, quick = false) {
    const el = slip(name);
    point(el, "pointerdown", 500);
    point(el, "pointermove", 500 + Math.sign(dy) * 4, 16);
    for (let i = 1; i <= 4; i++)
        point(el, "pointermove", 500 + Math.sign(dy) * 4 + (dy * i) / 4, 16);
    point(el, "pointerup", 500 + dy, quick ? 8 : 200);
    await settled();
}

async function show(over: Partial<Parameters<typeof Interests>[0]> = {}) {
    const onClose = vi.fn();
    mountToBody(() => (
        <>
            <Interests
                open
                origin={() => undefined}
                edition={undefined}
                still
                onClose={onClose}
                {...over}
            />
            <MenuHost />
        </>
    ));
    await settled();
    return onClose;
}

beforeEach(() => {
    vi.restoreAllMocks();
    clock = 1000;
    location.hash = "";
    resetDirections();
    libraryServer({ groups: [], papers: {} });
    clearUndo();
    toast.clear();
    server = directionServer(
        [REASONING, VIDEO],
        [card("甲"), card("乙", { title_zh: "第二篇" })],
    );
    measured();
});
afterEach(() => vi.restoreAllMocks());

describe("一眼看到在关注什么", () => {
    it("每个方向一张签，说得出看多看少", async () => {
        await show();
        expect(names()).toEqual(["推理", "视频理解"]);
        expect([amount("推理"), amount("视频理解")]).toEqual(["多看", "照常"]);
        expect(slip("推理").getAttribute("aria-valuenow")).toBe("90");
    });

    it("先看第一个：关键词、看出它的论文、还没答案的问题", async () => {
        await show();
        expect(heading()).toBe("推理");
        expect(text($$(".interest-standing")[0])).toBe(
            "多看，按论文库里的论文自动定的",
        );
        expect(text($$(".interest-papers h3")[0])).toBe("从这2篇论文看出来的");
        expect($$(".interest-papers .paper-lockup")).toHaveLength(2);
        await choose("去提问：多想就更准吗？");
        expect(route()).toMatchObject({
            page: "ask",
            question: "多想就更准吗？",
        });
    });

    it("指定了先看哪个，就从它看起", async () => {
        await show({ first: "视频理解" });
        expect(heading()).toBe("视频理解");
        expect(document.activeElement).toBe(slip("视频理解"));
    });

    it("还在读的时候不说没有", async () => {
        server.read.mockReturnValue(new Promise(() => {}));
        await show();
        expect($$(".interest-none")).toHaveLength(0);
        expect(slips()).toHaveLength(0);
    });

    it("没读到时说明，再试一次就好", async () => {
        server.read.mockRejectedValueOnce(new Error("没有连上"));
        await show();
        expect(text($$(".interest-none h3")[0])).toBe("没有读到你的方向");
        await choose("再试一次");
        await settled();
        expect(names()).toEqual(["推理", "视频理解"]);
    });

    it("一个方向都没有时，挑一个大方向就有了", async () => {
        server = directionServer();
        await show();
        expect(text($$(".interest-none h3")[0])).toBe("还没有方向");
        await choose("视觉语言：视频理解、视觉推理、视觉令牌压缩");
        await settled();
        expect(names()).toEqual(["视觉语言"]);
        expect(document.activeElement).toBe(slip("视觉语言"));
    });
});

describe("拖", () => {
    it("往上抽是多看，松手才写，⌘Z 还原", async () => {
        await show();
        await drag("视频理解", -80);
        expect(server.actions).toEqual([
            { action: "weight", theme_id: "t2", weight: 1 },
        ]);
        expect(amount("视频理解")).toBe("多看");
        expect(text($$(".interest-standing")[0])).toContain("你定的");
        await undo();
        await settled();
        expect(amount("视频理解")).toBe("照常");
        expect(server.actions.at(-1)).toMatchObject({ weight: null });
    });

    it("塞到底是静音，权重留着；再拖起来就恢复", async () => {
        await show();
        await drag("推理", 300);
        expect(amount("推理")).toBe("静音");
        expect(interests.list.find(({ id }) => id === "t1")).toMatchObject({
            muted: true,
            weight: 0.9,
        });
        await drag("推理", -120);
        expect(server.actions.slice(-2).map(({ action }) => action)).toEqual([
            "unmute",
            "weight",
        ]);
    });

    it("甩一下就滑到头", async () => {
        await show();
        await drag("视频理解", -60, true);
        expect(server.actions[0]).toMatchObject({ weight: 1 });
    });

    it("只是点一下，选中它，什么也不改", async () => {
        await show();
        const el = slip("视频理解");
        point(el, "pointerdown", 500);
        point(el, "pointerup", 501, 40);
        await settled();
        expect(heading()).toBe("视频理解");
        expect(server.actions).toEqual([]);
    });

    it("拖到一半按 Esc，回到原处，面板还开着", async () => {
        const closed = await show();
        const el = slip("视频理解");
        point(el, "pointerdown", 500);
        point(el, "pointermove", 480, 16);
        point(el, "pointermove", 400, 16);
        expect(amount("视频理解")).toBe("多看");
        el.focus();
        press("Escape");
        point(el, "pointerup", 400, 200);
        await settled();
        expect(amount("视频理解")).toBe("照常");
        expect(server.actions).toEqual([]);
        expect(closed).not.toHaveBeenCalled();
    });
});

describe("键盘", () => {
    it("上下键马上变，停下来只写一次", async () => {
        await show();
        expect(document.activeElement).toBe(slip("推理"));
        for (let i = 0; i < 4; i++) press("ArrowDown");
        expect(amount("推理")).toBe("照常");
        expect(server.actions).toEqual([]);
        await wait(300);
        expect(server.actions).toEqual([
            { action: "weight", theme_id: "t1", weight: 0.7 },
        ]);
    });

    it("刚按完就走开，也写下了", async () => {
        await show();
        press("ArrowUp");
        press("ArrowRight");
        await settled();
        expect(document.activeElement).toBe(slip("视频理解"));
        expect(server.actions).toMatchObject([{ weight: 0.95 }]);
    });

    it("删除键移除，焦点到旁边那张；撤销以后回来，焦点跟着回来", async () => {
        await show();
        press("Backspace");
        await settled();
        expect(heading()).toBe("视频理解");
        expect(document.activeElement).toBe(slip("视频理解"));
        await wait(260);
        expect(names()).toEqual(["视频理解"]);
        await undo();
        await settled();
        expect(names()).toEqual(["推理", "视频理解"]);
        expect(document.activeElement).toBe(slip("推理"));
    });

    it("F2 改名，回车写下，焦点回到签上", async () => {
        await show();
        press("F2");
        await flush();
        const input = $$<HTMLInputElement>("input.interest-name")[0];
        expect(document.activeElement).toBe(input);
        input.value = "慢思考";
        press("Enter");
        await settled();
        expect(heading()).toBe("慢思考");
        expect(document.activeElement).toBe(slip("慢思考"));
        expect(server.actions).toEqual([
            { action: "rename", theme_id: "t1", name: "慢思考" },
        ]);
    });

    it("改名时按 Esc 不改，面板也不关", async () => {
        const closed = await show();
        press("F2");
        await flush();
        $$<HTMLInputElement>("input.interest-name")[0].value = "慢思考";
        press("Escape");
        await settled();
        expect(heading()).toBe("推理");
        expect(server.actions).toEqual([]);
        expect(closed).not.toHaveBeenCalled();
    });
});

describe("固定、静音与移除", () => {
    it("固定的挪到最前面，焦点还在它身上", async () => {
        await show({ first: "视频理解" });
        await choose("固定");
        expect(names()).toEqual(["视频理解，固定在最前面", "推理"]);
        expect(document.activeElement).toBe(slip("视频理解"));
        await choose("取消固定");
        expect(names()).toEqual(["推理", "视频理解"]);
    });

    it("调多调少时不换位置，关上再开才重新排", async () => {
        await show();
        await drag("视频理解", -120);
        expect(server.actions[0]).toMatchObject({ weight: 1 });
        expect(names()).toEqual(["推理", "视频理解"]);
    });

    it("静音的说明白今日里没有它，恢复以后照旧", async () => {
        await show();
        await choose("静音");
        expect(text($$(".interest-standing")[0])).toBe(
            "静音着，今日里不出现它的论文",
        );
        await choose("恢复");
        expect(amount("推理")).toBe("多看");
    });

    it("自己定过多少的，可以改回自动", async () => {
        await show();
        await drag("推理", 60);
        await choose("改回自动");
        expect(text($$(".interest-standing")[0])).toBe(
            "多看，按论文库里的论文自动定的",
        );
    });

    it("右键菜单里也有这几样", async () => {
        await show();
        slip("视频理解").dispatchEvent(
            new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
        await flush();
        expect($$(".ui-menu [role=menuitem]").map((el) => text(el))).toEqual([
            "固定",
            "静音",
            "改名",
            "移除",
        ]);
        await choose("移除");
        await wait(260);
        expect(names()).toEqual(["推理"]);
    });

    it("由分组得来的，改名改的是分组，还能去论文库里看", async () => {
        const library = libraryServer({
            groups: [group("t1", "推理")],
            papers: {},
        });
        await loadShelf();
        await show();
        press("F2");
        await flush();
        expect(text($$(".interest-about")[0])).toContain(
            "论文库里的分组也跟着改名。",
        );
        $$<HTMLInputElement>("input.interest-name")[0].value = "慢思考";
        press("Enter");
        await settled();
        expect(library.edits).toMatchObject([
            { action: "rename", group_id: "t1", name: "慢思考" },
        ]);
        expect(server.actions).toEqual([]);
        expect(heading()).toBe("慢思考");
        await choose("在论文库里看");
        expect(route()).toMatchObject({ page: "tasks", group: "t1" });
    });
});

describe("加一个方向", () => {
    const options = () => $$(".follow [role=option] > b").map((el) => text(el));
    const typed = async (name: string) => {
        await choose("加一个方向");
        await type(".follow input", name);
    };

    it("什么都没写时给大方向，写了先给对得上的，最后才是照写的字", async () => {
        await show();
        await choose("加一个方向");
        expect(options()).toHaveLength(12);
        await type(".follow input", "推理");
        expect(options()).toEqual([
            "推理与思维链",
            "推理加速",
            "视觉推理",
            "关注「推理」",
        ]);
        await type(".follow input", "推理模型");
        expect(options()).toEqual(["关注「推理模型」"]);
    });

    it("回车加上第一个，选中它，接着就能按上下键调", async () => {
        await show();
        await typed("推理加速");
        press("Enter");
        await settled();
        expect(names()).toEqual(["推理", "视频理解", "推理加速"]);
        expect(heading()).toBe("推理加速");
        expect(document.activeElement).toBe(slip("推理加速"));
        expect($$(".follow")).toHaveLength(0);
        await redo();
        await undo();
        await wait(260);
        expect(names()).toEqual(["推理", "视频理解"]);
    });

    it("写了已经有的，带去看它，不再加一次", async () => {
        await show();
        await typed("视频 理解");
        press("Enter");
        await settled();
        expect(heading()).toBe("视频理解");
        expect(server.actions).toEqual([]);
        expect(toast.toasts().map(({ text }) => text)).toEqual([
            "「视频理解」已经在你的方向里",
        ]);
    });
});

describe("今天的书架因为它多了什么", () => {
    const why = (words: string, papers: string[] = []) => [
        { kind: "theme" as const, text: words, papers, quote: "" },
    ];
    const today: Edition = edition(1, "", {
        papers: {
            甲: card("甲", { reasons: why("和《乙》都研究思维链", ["乙"]) }),
            乙: card("乙", { reasons: why("属于“视频理解”") }),
            丙: card("丙", { reasons: why("本周点赞第1") }),
        },
    });

    it("理由提到这个方向里的论文就算", async () => {
        await show({ edition: today });
        const [, brought] = $$(".interest-papers");
        expect(text(brought.querySelector("h3"))).toBe(
            "今天的书架因为它多了1篇",
        );
    });

    it("还没有论文的方向，看理由里写没写它的名字", async () => {
        await show({ edition: today, first: "视频理解" });
        expect($$(".interest-papers h3").map((el) => text(el))).toEqual([
            "今天的书架因为它多了1篇",
        ]);
        expect(text($$(".interest-lists")[0])).toContain(
            "这是你自己加的，论文库里还没有它的论文。",
        );
    });

    it("在看往期时不说今天，空出来的地方列没有答案的问题", async () => {
        await show();
        const [lists] = $$(".interest-lists");
        expect(text(lists)).not.toContain("今天");
        expect(text(lists)).toContain("多想就更准吗？");
        expect($$(".interest-asking")).toHaveLength(1);
    });
});

describe("走势", () => {
    const months = (total: number) =>
        Array.from({ length: 12 }, (_, i) => ({
            month: `2026-${String(i + 1).padStart(2, "0")}`,
            count: i < 9 ? 10 : 20,
            total,
        }));
    const rows = () =>
        $$(".interest-trend tbody tr").map((row) =>
            [...row.children].map((cell) => text(cell)),
        );

    it("知道同类一共多少时，结论用占比说，能切成表格", async () => {
        server = directionServer([
            { ...REASONING, trend: "rising", months: months(1000) },
        ]);
        await show();
        expect(text($$(".interest-trend")[0])).toContain(
            "这方面的新论文在变多",
        );
        expect(text($$(".interest-trend")[0])).toContain(
            "近三个月占同类投稿的2.0%，再往前三个月1.0%。",
        );
        document.querySelector<HTMLElement>("[title=看数据表]")!.click();
        await flush();
        expect(rows()[11]).toEqual(["2026年12月", "20", "2.0%"]);
    });

    it("不知道总数时只说篇数，不编占比", async () => {
        server = directionServer([
            { ...REASONING, trend: "rising", months: months(0) },
        ]);
        await show();
        expect(text($$(".interest-trend")[0])).not.toContain("%");
        expect(text($$(".interest-trend")[0])).toContain("每月的新论文");
    });

    it("还没有统计时不画", async () => {
        await show();
        expect($$(".interest-trend")).toHaveLength(0);
    });
});
