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

const pictures = () => [...document.querySelectorAll("img")];
const picture = () => pictures().at(0);
/** 浏览器取图的结果：两个事件都不冒泡 */
const settle = (type: "load" | "error") => {
    for (const image of pictures()) image.dispatchEvent(new Event(type));
};
/** 像 WebKit 那样取图，记下问了服务哪些地址：还有图挂着同一个地址时，不会再去问 */
function watchFetch(): string[] {
    const asked: string[] = [];
    const write = Element.prototype.setAttribute;
    vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
        this: Element,
        name,
        value,
    ) {
        const held = pictures().some((el) => el.getAttribute(name) === value);
        if (name === "src" && !held) asked.push(value);
        write.call(this, name, value);
    });
    return asked;
}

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

        const asked = watchFetch();
        setUp(false);
        expect(asked).toEqual([]);
        setUp(true);
        expect(asked).toEqual(["/api/figure.png"]);
        expect(hidden()).toBe(true);
        settle("load");
        expect(hidden()).toBe(false);
    });

    it("同一张图出现在两处，恢复后两处都取得到", () => {
        mountToBody(() => {
            watchPictures();
            return [
                <img src="/api/figure.png" alt="图 1" />,
                <img src="/api/figure.png" alt="图 1，放大" />,
            ];
        });
        settle("error");
        setUp(false);
        const asked = watchFetch();
        setUp(true);
        expect(asked).toEqual(["/api/figure.png"]);
        expect(pictures().map((image) => image.getAttribute("src"))).toEqual([
            "/api/figure.png",
            "/api/figure.png",
        ]);
    });

    it("已经取到的图不再取一遍", () => {
        mountToBody(() => {
            watchPictures();
            return <img src="/api/figure.png" alt="图 1" />;
        });
        settle("load");
        const asked = watchFetch();
        setUp(false);
        setUp(true);
        expect(asked).toEqual([]);
    });

    it("封面先换成剪纸的，恢复后再试首页", () => {
        const paper = card("a", { task_id: "a", image: "/api/cover.png" });
        mountToBody(() => <PaperFace paper={paper} />);
        settle("error");
        expect(picture()).toBeUndefined();
        setUp(false);
        expect(picture()).toBeUndefined();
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
        expect(picture()).toBeUndefined();
        setUp(false);
        setUp(true);
        await flush();
        expect(ask).toHaveBeenCalledTimes(2);
        expect(picture()).toBeDefined();
    });
});
