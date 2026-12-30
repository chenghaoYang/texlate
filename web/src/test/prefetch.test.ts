// 按下论文就先取正文：同一篇不重复取，只能用一次，放久了不算数。

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type ReaderInfo } from "../api/client";
import { consumePreloadedReader, preloadReaderData, warmUp } from "../prefetch";
import { taskStore } from "../stores/tasks";
import { snap } from "./fakes";

vi.mock("../pages/Reader", () => ({ default: () => null }));

const START = 1_700_000_000_000;
const infoOf = (id: string) => ({ task_id: id }) as unknown as ReaderInfo;
let asked: string[] = [];

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    asked = [];
    vi.spyOn(api, "reader").mockImplementation((id) => {
        asked.push(id);
        return Promise.resolve(infoOf(id));
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

const press = (over: Partial<PointerEvent> = {}): PointerEvent =>
    ({ button: 0, pointerType: "mouse", ...over }) as PointerEvent;

it("同一篇只取一次，拿走之后就没有了", async () => {
    preloadReaderData("once");
    preloadReaderData("once");
    expect(asked).toEqual(["once"]);
    expect(await consumePreloadedReader("once")).toEqual(infoOf("once"));
    expect(consumePreloadedReader("once")).toBeNull();
});

it("只留最近按下的那一篇", () => {
    preloadReaderData("first");
    preloadReaderData("second");
    expect(consumePreloadedReader("first")).toBeNull();
    expect(consumePreloadedReader("second")).not.toBeNull();
});

it("放了半分钟的不再用，可以重新取", () => {
    preloadReaderData("stale");
    vi.setSystemTime(START + 30_000);
    expect(consumePreloadedReader("stale")).toBeNull();
    preloadReaderData("stale");
    expect(asked).toEqual(["stale", "stale"]);
});

it("没取成就当没有取过", async () => {
    vi.spyOn(api, "reader").mockImplementation(() =>
        Promise.reject(new Error("offline")),
    );
    preloadReaderData("lost");
    await Promise.resolve();
    await Promise.resolve();
    expect(consumePreloadedReader("lost")).toBeNull();
});

it("主键按下才先取；带修饰键、触屏和还不能读的论文不取", () => {
    warmUp(press({ metaKey: true }), "paper");
    warmUp(press({ button: 1 }), "paper");
    warmUp(press({ pointerType: "touch" }), "paper");
    warmUp(press(), undefined);
    vi.spyOn(taskStore, "task").mockReturnValue(
        snap("paper", { status: "translating", readable: false }),
    );
    warmUp(press(), "paper");
    expect(asked).toEqual([]);

    vi.spyOn(taskStore, "task").mockReturnValue(
        snap("paper", { readable: true }),
    );
    warmUp(press(), "paper");
    expect(asked).toEqual(["paper"]);
});
