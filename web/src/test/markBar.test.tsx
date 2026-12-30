// @vitest-environment jsdom
// 选中一处批注时跟着它的删除按钮。PDF.js 自带的那个，图标会跑到按钮下面的正文上，
// 所以这里锁住：图标在按钮里面，整个小条不在 PDF.js 的批注层里，落点跟着标记收尾的地方。

import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { createMarkBar, type MarkBar } from "../reader/pdf/MarkBar";

const HEIGHT = 1200;
const BAR = { width: 40, height: 36 };
const GAP = 8;
/** 滚动区在窗口里的位置，和这时候那一页的位置；页比滚动区宽，对照时就是这样 */
const box = { left: 40, top: 52, width: 700, height: 800 };
let page = { left: 60, top: 80, width: 900 };
let container: HTMLElement;
let layer: HTMLElement;
let sheet: { div: HTMLDivElement; viewport: never };
let resized = () => {};
let open: MarkBar[] = [];

const rect = (r: { left: number; top: number; width: number }, height = 0) =>
    ({
        ...r,
        height,
        right: r.left + r.width,
        bottom: r.top + height,
    }) as DOMRect;

/** 选中一处标记。每一段是它在页上的左、上、右、下，按正文的先后给 */
function select(...parts: [number, number, number, number][]) {
    const onDelete = vi.fn();
    const quadPoints = parts.flatMap(([l, t, r, b]) =>
        [l, t, r, t, l, b, r, b].map((n, i) => (i % 2 ? HEIGHT - n : n)),
    );
    const bar = createMarkBar({
        mark: { pageIndex: 0, serialize: () => ({ rect: [], quadPoints }) },
        container,
        sheet: () => sheet,
        onDelete,
    });
    open.push(bar);
    bar.show();
    const host = container.lastElementChild as HTMLElement;
    return { bar, host, onDelete, button: host.querySelector("button")! };
}

/** 小条在页上的位置，和上面的标记用同一套坐标 */
const at = (host: HTMLElement) => ({
    right:
        parseFloat(host.style.left) -
        container.scrollLeft +
        box.left -
        page.left +
        BAR.width,
    top: parseFloat(host.style.top) - container.scrollTop + box.top - page.top,
});

beforeEach(() => {
    page = { left: 60, top: 80, width: 900 };
    container = document.createElement("div");
    const div = document.createElement("div");
    layer = document.createElement("div");
    layer.className = "annotationEditorLayer";
    div.append(layer);
    container.append(div);
    document.body.append(container);
    container.getBoundingClientRect = () => rect(box, box.height);
    div.getBoundingClientRect = () => rect(page, HEIGHT);
    Object.defineProperties(container, {
        clientWidth: { value: box.width },
        clientHeight: { value: box.height },
    });
    const viewport = {
        convertToViewportPoint: (x: number, y: number) => [x, HEIGHT - y],
    };
    sheet = { div, viewport: viewport as never };
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(
        BAR.width,
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(
        BAR.height,
    );
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(run: () => void) {
                resized = run;
            }
            observe() {}
            disconnect() {
                resized = () => {};
            }
        },
    );
});

afterEach(() => {
    open.forEach((bar) => bar.remove());
    open = [];
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it("图标在按钮里面，小条不在 PDF.js 的批注层里", () => {
    const { host, button } = select([100, 300, 400, 320]);
    // 那一层的字号是 100px 乘缩放，放在里面的按钮会继承，图标就被挤到下面去
    expect(host.parentElement).toBe(container);
    expect(layer.contains(host)).toBe(false);
    expect(button.querySelector("svg")).not.toBeNull();
    expect(button.classList.contains("ui-icon")).toBe(true);
    expect(button.getAttribute("aria-label")).toBe("删除这处批注");
});

it("落在最后一行末尾的下面", () => {
    const { host } = select([100, 300, 600, 320], [100, 330, 400, 350]);
    expect(at(host)).toEqual({ right: 400, top: 350 + GAP });
});

it("标记贴着窗口底边或页的底边时，翻到上面", () => {
    // 窗口的底边在页上是 772
    expect(at(select([100, 740, 400, 760]).host).top).toBe(
        740 - GAP - BAR.height,
    );
    page.top = -400;
    expect(at(select([100, 1170, 400, 1190]).host).top).toBe(
        1170 - GAP - BAR.height,
    );
});

it("从左栏底划到右栏顶，跟着右栏那一头", () => {
    const { host } = select(
        [80, 700, 420, 720],
        [80, 730, 420, 750],
        [460, 100, 800, 120],
        [460, 130, 560, 150],
    );
    expect(at(host)).toEqual({ right: 560, top: 150 + GAP });
});

it("用 Tab 选中还没滚到眼前的标记，小条落在标记旁边，不留在眼前", () => {
    // 窗口只露出页上 0–680 这一段，标记在它右边；浏览器随后才滚过去
    const { host } = select([720, 300, 860, 320]);
    expect(at(host)).toEqual({ right: 860, top: 320 + GAP });
});

it("缩放、拉窗口之后重新落一次，跟着滚动区一起走", () => {
    const { host } = select([100, 300, 400, 320]);
    page = { left: 40, top: 60, width: 900 };
    container.scrollTop = 500;
    resized();
    expect(at(host)).toEqual({ right: 400, top: 320 + GAP });
});

it("点一下删掉这一处；按下去不丢选中，也不弹正文的右键菜单", () => {
    const { button, onDelete } = select([100, 300, 400, 320]);
    const fire = (type: string) => {
        const e = new MouseEvent(type, { bubbles: true, cancelable: true });
        button.dispatchEvent(e);
        return e;
    };
    const outside = vi.fn();
    document.addEventListener("contextmenu", outside);
    expect(fire("pointerdown").defaultPrevented).toBe(true);
    expect(fire("contextmenu").defaultPrevented).toBe(true);
    expect(outside).not.toHaveBeenCalled();
    document.removeEventListener("contextmenu", outside);
    expect(onDelete).not.toHaveBeenCalled();
    fire("click");
    expect(onDelete).toHaveBeenCalledTimes(1);
});

it("PDF.js 叫它收起或拿掉时，页面上什么也不留", () => {
    const { bar } = select([100, 300, 400, 320]);
    bar.hide();
    expect(document.querySelector(".rd-mark")).toBeNull();
    bar.show();
    expect(document.querySelectorAll(".rd-mark")).toHaveLength(1);
    bar.remove();
    expect(document.querySelector(".rd-mark")).toBeNull();
});
