/** @vitest-environment jsdom */
// 「Aa」按钮：点开面板，再点收起。

import { afterEach, describe, expect, it } from "vitest";
import { render } from "solid-js/web";
import TypeButton from "../reader/type/TypeButton";

let dispose = () => {};
afterEach(() => {
    dispose();
    document.body.replaceChildren();
});

describe("工具栏上的「Aa」", () => {
    it("点开面板，再点收起", () => {
        const host = document.body.appendChild(document.createElement("div"));
        dispose = render(() => <TypeButton />, host);
        const button = host.querySelector("button")!;
        const panel = () => document.querySelector('[role="dialog"]');

        expect(panel()).toBeNull();
        button.click();
        expect(panel()?.getAttribute("aria-label")).toBe(button.title);
        expect(button.getAttribute("aria-expanded")).toBe("true");
        button.click();
        expect(panel()).toBeNull();
    });
});
