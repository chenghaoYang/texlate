// @vitest-environment jsdom
// 地图上的字进场与退场：放大时一次冒出很多，要分几帧写，才不会停顿。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Paper } from "../explore/atlas/chart";
import { createTags, type Item } from "../explore/atlas/tags";
import { card } from "./_papers";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
});

const ROOM = { x: 0, y: 0, w: 1000, h: 1000 };
const item = (id: number, over: Partial<Item> = {}): Item => ({
    id: String(id),
    key: String(id),
    look: "paper",
    lines: [`第 ${id} 篇`],
    note: [],
    w: 80,
    h: 20,
    side: "start",
    dx: 0,
    dy: 0,
    from: 0,
    to: Infinity,
    anchor: () => [10, id * 30],
    ...over,
});
const tiles = (count: number) =>
    Array.from({ length: count }, (_, i) =>
        item(i, {
            look: "tile",
            tile: { paper: { card: card(String(i)) } as Paper, hue: 0 },
        }),
    );

function open() {
    const host = document.body.appendChild(document.createElement("div"));
    const again = vi.fn();
    return {
        tags: createTags(host, again),
        again,
        shown: () => host.querySelectorAll(":scope > :not([data-gone])").length,
        text: () =>
            host.querySelector(":scope > :not([data-gone])")?.textContent,
    };
}

describe("一次要写很多字", () => {
    it("分几帧写完，每帧只多几个；写完就不再要下一帧", () => {
        const { tags, again, shown } = open();
        const items = Array.from({ length: 20 }, (_, i) => item(i));
        const counts: number[] = [];
        do {
            again.mockClear();
            tags.follow(items, 1, ROOM);
            counts.push(shown());
        } while (again.mock.calls.length);
        expect(counts.at(-1)).toBe(20);
        const steps = counts.map((count, i) => count - (counts[i - 1] ?? 0));
        expect(Math.max(...steps)).toBeLessThanOrEqual(8);
        expect(Math.min(...steps)).toBeGreaterThan(0);
    });

    it("小卡片要画封面，一帧只写一张", () => {
        const { tags, shown } = open();
        for (let frame = 1; frame <= 3; frame++) {
            tags.follow(tiles(3), 1, ROOM);
            expect(shown()).toBe(frame);
        }
    });
});

it("到了退场的比例就收起；还没收完又要用时留下", () => {
    const { tags, shown } = open();
    const items = [item(1, { to: 2 }), item(2)];
    tags.follow(items, 1, ROOM);
    tags.follow(items, 3, ROOM);
    expect(shown()).toBe(1);
    vi.advanceTimersByTime(50);
    tags.follow(items, 1, ROOM);
    vi.advanceTimersByTime(500);
    expect(shown()).toBe(2);
});

it("同一样东西换一种写法时，旧的收起新的才写；停在临界处也只写着一种，来回一点点不会闪", () => {
    const { tags, shown, text } = open();
    const items = [
        item(1, { key: "甲", lines: ["短"], to: 2 }),
        item(2, { key: "甲", lines: ["长"], from: 2 }),
    ];
    const seen = [1.9, 2.01, 1.99, 2.01, 2.1, 2.01, 1.9].map((scale) => {
        tags.follow(items, scale, ROOM);
        expect(shown(), String(scale)).toBe(1);
        return text();
    });
    expect(seen.join("")).toBe("短短短短长长短");
});

it("画面外的不写；写在行首的左右移出去也留着", () => {
    const { tags, shown } = open();
    const away = () => [-500, 30] as const;
    tags.follow([item(1, { anchor: away })], 1, ROOM);
    expect(shown()).toBe(0);
    tags.follow([item(1, { anchor: away, pinned: true })], 1, ROOM);
    expect(shown()).toBe(1);
});
