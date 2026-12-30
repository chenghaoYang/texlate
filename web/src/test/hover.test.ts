// @vitest-environment jsdom
// 悬停卡的计时：快慢移动都只等一次，擦过别处不抢，按下、滚动、打字当场收起。

import { createRoot } from "solid-js";
import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    it,
    vi,
} from "vitest";
import { createHoverCard, type HoverCard } from "../ui/hover";

interface Spot {
    card: HoverCard<string>;
    trigger: HTMLButtonElement;
    panel: HTMLElement;
    load: ReturnType<typeof vi.fn>;
}

const moved = { movementX: 3, movementY: 1 } as PointerEvent;
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let dispose: (() => void)[] = [];

/** 一处能悬停的标签；内容要过 wait 毫秒才取得到，walks 是里面能用方向键走 */
function spot(content = "原句", wait = 0, walks = false): Spot {
    const trigger = document.createElement("button");
    const panel = document.createElement("div");
    document.body.append(trigger, panel);
    const load = vi.fn(async () => {
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        return content;
    });
    const card = createRoot((off) => {
        dispose.push(off);
        return createHoverCard<string>({
            trigger: () => trigger,
            panel: () => panel,
            load,
            walks,
        });
    });
    return { card, trigger, panel, load };
}

beforeAll(() => void vi.useFakeTimers());
afterAll(() => void vi.useRealTimers());
afterEach(async () => {
    for (const off of dispose) off();
    dispose = [];
    document.body.replaceChildren();
    // 上一条测试刚关掉的卡片不该影响下一条
    await after(1000);
});

describe("第一次停留", () => {
    it("停 150 毫秒去取内容，停满 400 才弹出", async () => {
        const { card, load } = spot();
        card.enter(moved);
        await after(149);
        expect(load).not.toHaveBeenCalled();
        await after(1);
        expect(load).toHaveBeenCalledOnce();
        await after(249);
        expect(card.shown()).toBeUndefined();
        await after(1);
        expect(card.shown()).toEqual({ content: "原句", byKey: false });
    });

    it("在里面来回移动不会重新计时", async () => {
        const { card } = spot();
        card.enter(moved);
        await after(200);
        card.enter(moved);
        await after(200);
        expect(card.shown()).toBeDefined();
    });

    it("路过就走，既不弹出也不取内容", async () => {
        const { card, load } = spot();
        card.enter(moved);
        await after(100);
        card.leave();
        await after(1000);
        expect(card.shown()).toBeUndefined();
        expect(load).not.toHaveBeenCalled();
    });

    it("页面滚过来、指针没动，不算停留", async () => {
        const { card } = spot();
        card.enter({ movementX: 0, movementY: 0 } as PointerEvent);
        await after(1000);
        expect(card.shown()).toBeUndefined();
        card.enter(moved);
        await after(400);
        expect(card.shown()).toBeDefined();
    });

    it("内容迟迟不来就先弹出，晚到的不再换进来", async () => {
        const { card } = spot("晚到的", 2000);
        card.enter(moved);
        await after(549);
        expect(card.shown()).toBeUndefined();
        await after(1);
        expect(card.shown()).toEqual({ content: undefined, byKey: false });
        await after(3000);
        expect(card.shown()?.content).toBeUndefined();
    });
});

describe("接着看下一个", () => {
    async function reading() {
        const [a, b, c] = [spot("甲"), spot("乙"), spot("丙")];
        a.card.enter(moved);
        await after(400);
        expect(a.card.shown()).toBeDefined();
        return { a, b, c };
    }

    it("快速移过去，上一张还开着，停 150 就换，旧的同时关掉", async () => {
        const { a, b } = await reading();
        a.card.leave();
        b.card.enter(moved);
        await after(149);
        expect(a.card.shown()).toBeDefined();
        expect(b.card.shown()).toBeUndefined();
        await after(1);
        expect(b.card.shown()?.content).toBe("乙");
        expect(a.card.shown()).toBeUndefined();
    });

    it("慢慢移过去，上一张刚关上，也只停 150", async () => {
        const { a, b } = await reading();
        a.card.leave();
        await after(500);
        expect(a.card.shown()).toBeUndefined();
        b.card.enter(moved);
        await after(149);
        expect(b.card.shown()).toBeUndefined();
        await after(1);
        expect(b.card.shown()).toBeDefined();
    });

    it("隔久了再来，重新等满 400", async () => {
        const { a, b } = await reading();
        a.card.leave();
        await after(700);
        b.card.enter(moved);
        await after(399);
        expect(b.card.shown()).toBeUndefined();
        await after(1);
        expect(b.card.shown()).toBeDefined();
    });

    it("移进卡片的路上擦过别处，卡片不会被抢走", async () => {
        const { a, c } = await reading();
        a.card.leave();
        c.card.enter(moved);
        await after(120);
        c.card.leave();
        a.card.enter(moved);
        await after(2000);
        expect(a.card.shown()).toBeDefined();
        expect(c.card.shown()).toBeUndefined();
    });

    it("离开 300 毫秒才关，来得及走到卡片上", async () => {
        const { a } = await reading();
        a.card.leave();
        await after(299);
        expect(a.card.shown()).toBeDefined();
        await after(1);
        expect(a.card.shown()).toBeUndefined();
    });
});

describe("收起", () => {
    const press = (type: string, target: EventTarget = document.body) =>
        target.dispatchEvent(new Event(type, { bubbles: true }));
    const key = (
        init: KeyboardEventInit,
        target: EventTarget = document.body,
    ) =>
        target.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, ...init }),
        );

    it.each(["pointerdown", "scroll", "dragstart", "resize"])(
        "%s 时，正等着的和开着的都立刻收起",
        async (type) => {
            const { card } = spot();
            card.enter(moved);
            await after(300);
            press(type);
            await after(1000);
            expect(card.shown()).toBeUndefined();
            card.enter(moved);
            await after(400);
            expect(card.shown()).toBeDefined();
            press(type);
            expect(card.shown()).toBeUndefined();
        },
    );

    it("在卡片里按下和滚动不收起，可以选字复制", async () => {
        const { card, panel } = spot();
        card.enter(moved);
        await after(400);
        press("pointerdown", panel);
        press("scroll", panel);
        key({ key: "c", metaKey: true });
        key({ key: "Shift" });
        expect(card.shown()).toBeDefined();
        key({ key: "a" });
        expect(card.shown()).toBeUndefined();
    });

    it("Esc 只收起卡片，不再往外传", async () => {
        const { card } = spot();
        const outer = vi.fn();
        document.body.addEventListener("keydown", outer);
        card.enter(moved);
        await after(400);
        key({ key: "Escape" });
        expect(card.shown()).toBeUndefined();
        expect(outer).not.toHaveBeenCalled();
        key({ key: "Escape" });
        expect(outer).toHaveBeenCalledOnce();
        document.body.removeEventListener("keydown", outer);
    });
});

describe("点开的", () => {
    async function opened() {
        const [a, b] = [spot("甲"), spot("乙")];
        a.card.enter(moved);
        await after(400);
        const press = () =>
            a.trigger.dispatchEvent(
                new Event("pointerdown", { bubbles: true }),
            );
        press();
        a.card.toggle(false);
        return { a, b, press };
    }

    it("已经弹出的原样留住，指针移开不关，路过别处也不换", async () => {
        const { a, b } = await opened();
        expect(a.card.shown()).toEqual({ content: "甲", byKey: false });
        expect(a.load).toHaveBeenCalledOnce();
        a.card.leave();
        b.card.enter(moved);
        await after(2000);
        expect(a.card.shown()).toBeDefined();
        expect(b.card.shown()).toBeUndefined();
    });

    it("再点一下收起，点别处也收起", async () => {
        const { a, b, press } = await opened();
        press();
        expect(a.card.shown()).toBeDefined();
        a.card.toggle(false);
        expect(a.card.shown()).toBeUndefined();
        a.card.toggle(false);
        await after(0);
        expect(a.card.shown()).toBeDefined();
        b.trigger.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        expect(a.card.shown()).toBeUndefined();
    });
});

describe("用键盘看", () => {
    it("内容一到就弹出，再按一次收起", async () => {
        const { card } = spot("原句", 40);
        card.toggle();
        await after(39);
        expect(card.shown()).toBeUndefined();
        await after(1);
        expect(card.shown()).toEqual({ content: "原句", byKey: true });
        card.toggle();
        expect(card.shown()).toBeUndefined();
    });

    it("里面能用方向键走的，走到下一项时卡片还开着；别的键照样收起", async () => {
        const [chart, chip] = [spot("甲", 0, true), spot("乙")];
        const press = ({ trigger }: Spot, key: string) =>
            trigger.dispatchEvent(
                new KeyboardEvent("keydown", { key, bubbles: true }),
            );
        const open = async (one: Spot) => {
            one.card.toggle();
            await after(0);
        };
        await open(chart);
        press(chart, "ArrowRight");
        press(chart, "Home");
        expect(chart.card.shown()).toBeDefined();
        press(chart, "a");
        expect(chart.card.shown()).toBeUndefined();
        await open(chart);
        press(chip, "ArrowRight");
        expect(chart.card.shown()).toBeUndefined();
        await open(chip);
        press(chip, "ArrowRight");
        expect(chip.card.shown()).toBeUndefined();
    });
});
