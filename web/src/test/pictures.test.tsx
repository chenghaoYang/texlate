// @vitest-environment jsdom
// 服务断开时没取到的图，恢复后自己重取。
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIGURES } from "../../fixtures/figures";
import { api, type FigureBlock } from "../api/client";
import { BlockList } from "../blocks/BlockView";
import PaperFace from "../paper/PaperFace";
import { watchPictures } from "../ui/pictures";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const report = vi.hoisted(() => vi.fn());
const [up, setUp] = createSignal(true);
vi.mock("../api/reach", () => ({
    reachable: () => up(),
    reportUnreachable: report,
}));

const picture = () => document.querySelector("img");
/** 浏览器取图的结果：两个事件都不冒泡 */
const settle = (type: "load" | "error") =>
    picture()!.dispatchEvent(new Event(type));
/** 重新写上地址就是再取一次 */
const watchFetch = () => vi.spyOn(picture()!, "setAttribute");

beforeEach(() => {
    report.mockClear();
    setUp(true);
});
afterEach(() => vi.restoreAllMocks());

describe("没取到的图", () => {
    it("空着位置并去查服务还在不在，恢复后重取，取到了才露面", () => {
        mountToBody(() => {
            watchPictures();
            return <img src="/api/figure.png" alt="图 1" />;
        });
        const hidden = () => picture()!.hasAttribute("data-missed");
        settle("error");
        expect(report).toHaveBeenCalledOnce();
        expect(hidden()).toBe(true);

        const fetched = watchFetch();
        setUp(false);
        expect(fetched).not.toHaveBeenCalled();
        setUp(true);
        expect(fetched).toHaveBeenCalledWith("src", "/api/figure.png");
        expect(hidden()).toBe(true);
        settle("load");
        expect(hidden()).toBe(false);
    });

    it("已经取到的图不再取一遍", () => {
        mountToBody(() => {
            watchPictures();
            return <img src="/api/figure.png" alt="图 1" />;
        });
        settle("load");
        const fetched = watchFetch();
        setUp(false);
        setUp(true);
        expect(fetched).not.toHaveBeenCalled();
    });

    it("封面先换成剪纸的，恢复后再试首页", () => {
        const paper = card("a", { task_id: "a", image: "/api/cover.png" });
        mountToBody(() => <PaperFace paper={paper} />);
        settle("error");
        expect(picture()).toBeNull();
        setUp(false);
        expect(picture()).toBeNull();
        setUp(true);
        expect(picture()!.getAttribute("src")).toBe("/api/cover.png");
    });

    it("原图清单没取到时也再取一次，图随后出现", async () => {
        const ask = vi
            .spyOn(api, "figures")
            .mockRejectedValueOnce(new TypeError("Load failed"))
            .mockResolvedValue({ figures: FIGURES });
        const block: FigureBlock = {
            type: "figure",
            paper: "cut",
            figure: FIGURES[0].id,
            text: "",
        };
        const papers = { cut: card("cut", { task_id: "cut" }) };
        mountToBody(() => <BlockList blocks={[block]} context={{ papers }} />);
        await flush();
        expect(picture()).toBeNull();
        setUp(false);
        setUp(true);
        await flush();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(picture()).not.toBeNull();
    });
});
