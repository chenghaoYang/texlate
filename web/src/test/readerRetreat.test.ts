// @vitest-environment jsdom
// 重排时工具栏什么时候让开、什么时候回来。

import { createRoot, createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createRetreat } from "../reader/chrome/retreat";

let page: HTMLElement;
let bar: HTMLElement;
let away: () => boolean;
let dispose: () => void;
const [shown, setShown] = createSignal(true);

beforeEach(() => {
    setShown(true);
    page = document.body.appendChild(document.createElement("div"));
    page.getBoundingClientRect = () => new DOMRect(200, 0, 800, 900);
    bar = document.body.appendChild(document.createElement("header"));
    bar.append(document.createElement("button"));
    createRoot((end) => {
        dispose = end;
        away = createRetreat(
            () => (shown() ? page : undefined),
            () => bar,
        );
    });
});
afterEach(() => {
    dispose();
    document.body.innerHTML = "";
});

const jump = (to: number) => {
    page.scrollTop = to;
    page.dispatchEvent(new Event("scroll"));
};
const wheel = (to: number) => {
    page.dispatchEvent(new WheelEvent("wheel"));
    jump(to);
};
const point = (x: number, y: number) =>
    window.dispatchEvent(
        new MouseEvent("pointermove", { clientX: x, clientY: y }),
    );

it("往下读就让开，往回滚一点就回来，到了顶上总是在", () => {
    wheel(20);
    expect(away()).toBe(false);
    wheel(200);
    expect(away()).toBe(true);
    wheel(195);
    expect(away()).toBe(true);
    wheel(180);
    expect(away()).toBe(false);
    wheel(400);
    expect(away()).toBe(true);
    wheel(0);
    expect(away()).toBe(false);
});

it("回到上次的位置、点目录跳过去，不算往下读", () => {
    jump(5000);
    jump(9000);
    expect(away()).toBe(false);
});

it("用空格或翻页键往下读也让开", () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    jump(800);
    expect(away()).toBe(true);
});

it("指针移到纸面顶上就回来；停在那里时接着滚也不收", () => {
    wheel(300);
    // 旁边的侧栏顶上不算
    point(50, 10);
    expect(away()).toBe(true);
    point(500, 10);
    expect(away()).toBe(false);
    wheel(700);
    expect(away()).toBe(false);
});

it("焦点进到栏里就回来；换到别的视图也回来", () => {
    wheel(300);
    bar.querySelector("button")!.focus();
    expect(away()).toBe(false);
    bar.querySelector("button")!.blur();
    wheel(900);
    expect(away()).toBe(true);
    setShown(false);
    expect(away()).toBe(false);
});
