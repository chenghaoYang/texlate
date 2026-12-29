// @vitest-environment jsdom
// 输入框随内容长高：新系统交给浏览器，早于 macOS 26.2 的自己量。
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import { growWith } from "../ui/grow";
import { mountToBody } from "./helpers";

const LINE = 20;
/** 画一个输入框，返回换字的办法和它现在写着的高度 */
function box(native: boolean) {
    vi.stubGlobal("CSS", { supports: () => native });
    vi.spyOn(
        HTMLTextAreaElement.prototype,
        "scrollHeight",
        "get",
    ).mockImplementation(function (this: HTMLTextAreaElement) {
        return this.value.split("\n").length * LINE;
    });
    const [text, setText] = createSignal("");
    mountToBody(() => (
        <textarea ref={(el) => growWith(el, text)} value={text()} />
    ));
    const field = document.querySelector("textarea")!;
    return { setText, height: () => field.style.height };
}
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("写几行就有几行高，删掉又收回来", () => {
    const { setText, height } = box(false);
    expect(height()).toBe("20px");
    setText("一\n二\n三");
    expect(height()).toBe("60px");
    setText("");
    expect(height()).toBe("20px");
});

it("浏览器自己会长高时不插手", () => {
    const { setText, height } = box(true);
    setText("一\n二\n三");
    expect(height()).toBe("");
});
