// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { stylesReady } from "../styled";

afterEach(() => {
    document.head.replaceChildren();
    vi.restoreAllMocks();
});

const settled = async (wait: Promise<void>) => {
    let done = false;
    void wait.then(() => (done = true));
    await Promise.resolve();
    await Promise.resolve();
    return () => done;
};

/** 还没下载完的样式表：没有 sheet，下载完才有 */
function pending() {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    let sheet: object | null = null;
    Object.defineProperty(link, "sheet", { get: () => sheet });
    document.head.append(link);
    return () => {
        sheet = {};
        link.dispatchEvent(new Event("load"));
    };
}

it("waits until every style sheet can be used", async () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("interactive");
    const arrive = [pending(), pending()];
    const done = await settled(stylesReady());
    expect(done()).toBe(false);
    arrive[0]();
    await Promise.resolve();
    expect(done()).toBe(false);
    arrive[1]();
    await Promise.resolve();
    expect(done()).toBe(true);
});

it("starts anyway when the page has finished loading without one of them", async () => {
    const state = vi
        .spyOn(document, "readyState", "get")
        .mockReturnValue("interactive");
    pending();
    const done = await settled(stylesReady());
    expect(done()).toBe(false);
    state.mockReturnValue("complete");
    window.dispatchEvent(new Event("load"));
    await Promise.resolve();
    expect(done()).toBe(true);
});
