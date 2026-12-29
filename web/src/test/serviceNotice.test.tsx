// @vitest-environment jsdom
// 翻译页上方的说明：一切正常时不说话，出了问题才说缘由和怎么办。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import type { Health } from "../api/client";
import {
    $$,
    choose,
    HEALTHY,
    openTranslate,
    settle,
    text,
} from "./_translatepage";

const notice = () => text($$(".home-notice")[0]);
const without = (...names: string[]): Health =>
    ({
        ...HEALTHY,
        compilers: {
            babeldoc: true,
            "hjfy-pdflatex": true,
            xelatex: true,
            ...Object.fromEntries(names.map((name) => [name, false])),
        },
    }) as Health;

describe("翻译服务的状况", () => {
    it("正常时什么都不说；LaTeX 引擎有一个就够用", async () => {
        await openTranslate();
        expect($$(".home-notice")).toHaveLength(0);
        await openTranslate({ health: without("xelatex") });
        expect($$(".home-notice")).toHaveLength(0);
    });

    it("缺了工具时写明哪类论文会受影响", async () => {
        await openTranslate({ health: without("xelatex", "hjfy-pdflatex") });
        expect(notice()).toContain("arXiv 论文暂时译不成");
        await openTranslate({ health: without("babeldoc") });
        expect(notice()).toContain("暂时不能翻译 PDF 文件");
        expect($$(".home-notice a")[0].getAttribute("href")).toContain(
            "settings",
        );
    });

    it("多人共用的服务不报编译器，也就不提", async () => {
        await openTranslate({
            health: { ok: true, db: true, queue_depth: 3 },
        });
        expect($$(".home-notice")).toHaveLength(0);
    });

    it("连不上时说明在重试，再试一次成功后说明就撤下", async () => {
        const server = await openTranslate({ health: null });
        expect(notice()).toContain("连不上翻译服务");
        await choose("再试一次");
        await settle();
        expect(notice()).toContain("连不上翻译服务");
        server.health.mockResolvedValue(HEALTHY);
        await choose("再试一次");
        await settle();
        expect($$(".home-notice")).toHaveLength(0);
    });

    it("说了在自动重试，过几秒真的会再问", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const server = await openTranslate({ health: null });
        server.health.mockResolvedValue(HEALTHY);
        await vi.advanceTimersByTimeAsync(5000);
        await settle();
        expect($$(".home-notice")).toHaveLength(0);
        vi.useRealTimers();
    });
});
