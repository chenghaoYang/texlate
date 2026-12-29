// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import News from "../shell/news/News";
import {
    closeNews,
    EDITION,
    introduceNews,
    newsShown,
    openNews,
} from "../shell/news/state";
import { mountToBody } from "./helpers";

vi.mock("../art/PaperArt", () => ({ default: () => null }));

/** 有这个通道就是在 Mac 应用里 */
const inApp = () =>
    vi.stubGlobal("webkit", {
        messageHandlers: { shell: { postMessage: async () => undefined } },
    });

describe("新功能", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
    });
    afterEach(() => {
        closeNews();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("装上新版本后弹出一次，看过不再出现", () => {
        inApp();
        introduceNews();
        expect(newsShown()).toBe(false);
        vi.runAllTimers();
        expect(newsShown()).toBe(true);

        closeNews();
        introduceNews();
        vi.runAllTimers();
        expect(newsShown()).toBe(false);
    });

    it("下一次有新东西时再弹出", () => {
        inApp();
        localStorage.setItem("texlate-news", "0.4");
        introduceNews();
        vi.runAllTimers();
        expect(newsShown()).toBe(true);
        expect(localStorage.getItem("texlate-news")).not.toBe(EDITION);
    });

    it("在浏览器里不主动弹出", () => {
        introduceNews();
        vi.runAllTimers();
        expect(newsShown()).toBe(false);
    });

    it("还没到点就离开时不再弹出", () => {
        inApp();
        introduceNews()();
        vi.runAllTimers();
        expect(newsShown()).toBe(false);
    });

    it("按下开始使用就关上，并记住看过了", async () => {
        openNews();
        mountToBody(() => <News />);
        const dialog = document.querySelector("dialog")!;
        expect(dialog.querySelectorAll("h3")).toHaveLength(4);
        dialog.querySelector<HTMLButtonElement>("footer button")!.click();
        await vi.runAllTimersAsync();
        expect(newsShown()).toBe(false);
        expect(localStorage.getItem("texlate-news")).toBe(EDITION);
    });
});
