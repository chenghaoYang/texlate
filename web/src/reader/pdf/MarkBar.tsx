// 选中一处批注时跟着它的小条：删掉这一处。什么时候出现由 PDF.js 定，样子和落点归这里。
// 它放在滚动的那一层里，跟着纸走，不放进 PDF.js 的批注层：那一层的字号是 100px 乘缩放，
// 按钮继承了会把图标挤到别处；横过来的页还会带着它一起转。

import type { PDFPageView } from "pdfjs-dist/web/pdf_viewer.mjs";
import { render } from "solid-js/web";
import Icon from "../../components/Icon";
import { onPaper } from "../../theme/onPaper";
import { keysText } from "../../ui/keys";
import { placeBar, type RectLike } from "../chrome/FloatBar";
import { h } from "./strings";
import "./markBar.css";

/** PDF.js 里的一处批注，只列用到的 */
export interface Marked {
    pageIndex: number;
    /** 每行四个角，PDF 坐标；手画的没有 `quadPoints`，只有外框 */
    serialize(): {
        rect: ArrayLike<number>;
        quadPoints?: ArrayLike<number> | null;
    } | null;
}

/** 画着它的那一页 */
export type Sheet = Pick<PDFPageView, "div" | "viewport">;

/** PDF.js 只会用这三个动作来指挥它 */
export interface MarkBar {
    show(): void;
    hide(): void;
    remove(): void;
}

const rectOf = (
    left: number,
    top: number,
    right: number,
    bottom: number,
): RectLike => ({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
});

/** 标记收尾的那一栏，`end` 是最后一段写到哪里。从左栏底划到右栏顶，收尾在右栏，不能按整块算 */
export function tailOf(blocks: RectLike[]): RectLike & { end: number } {
    const columns: RectLike[] = [];
    for (const it of [...blocks].sort((a, b) => a.left - b.left)) {
        const last = columns.at(-1);
        // 同一行里隔开的几段，间隙不到一个字高；栏间距比这宽
        if (last && it.left - last.right < it.height)
            columns[columns.length - 1] = rectOf(
                last.left,
                Math.min(last.top, it.top),
                Math.max(last.right, it.right),
                Math.max(last.bottom, it.bottom),
            );
        else columns.push(it);
    }
    // PDF.js 按正文的先后给出每一段，最后一段就是松手的地方
    const tail = blocks[blocks.length - 1];
    const column = columns.findLast((it) => it.left <= tail.left)!;
    return { ...column, end: tail.right };
}

export function createMarkBar(on: {
    mark: Marked;
    /** 装着整份 PDF 的滚动区 */
    container: HTMLElement;
    sheet(): Sheet;
    onDelete(): void;
}): MarkBar {
    const { mark, container } = on;
    const host = document.createElement("div");
    host.className = "rd-mark";
    // 按在小条上不丢掉选中，也不弹出正文的右键菜单
    host.addEventListener("pointerdown", (e) => e.preventDefault());
    host.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
    });
    const dispose = render(
        () => (
            <div class="ui-tools" role="toolbar" {...onPaper()}>
                <button
                    type="button"
                    class="ui-icon"
                    aria-label={h.remove}
                    title={`${h.remove}  ${keysText("⌫")}`}
                    onClick={() => on.onDelete()}
                >
                    <Icon name="trash" size={16} />
                </button>
            </div>
        ),
        host,
    );

    const place = () => {
        const drawn = mark.serialize();
        if (!drawn) return;
        const { div, viewport } = on.sheet();
        const page = div.getBoundingClientRect();
        const { rect, quadPoints } = drawn;
        const blocks = quadPoints
            ? Array.from({ length: quadPoints.length / 8 }, (_, i) =>
                  [0, 5, 2, 1].map((corner) => quadPoints[i * 8 + corner]),
              )
            : [Array.from(rect)];
        const tail = tailOf(
            blocks.map(([left, bottom, right, top]) => {
                const [x1, y1] = viewport.convertToViewportPoint(left, top);
                const [x2, y2] = viewport.convertToViewportPoint(right, bottom);
                return rectOf(
                    page.left + Math.min(x1, x2),
                    page.top + Math.min(y1, y2),
                    page.left + Math.max(x1, x2),
                    page.top + Math.max(y1, y2),
                );
            }),
        );
        const box = container.getBoundingClientRect();
        const seen = rectOf(
            Math.max(page.left, box.left),
            Math.max(page.top, box.top),
            Math.min(page.right, box.left + container.clientWidth),
            Math.min(page.bottom, box.top + container.clientHeight),
        );
        // 标记不在眼前就按整页算。用 Tab 选中时，浏览器先选中、后滚过去，
        // 按这时看得见的范围收，滚过去以后小条就离标记很远
        const away =
            tail.bottom <= seen.top ||
            tail.top >= seen.bottom ||
            tail.right <= seen.left ||
            tail.left >= seen.right;
        const area = away ? page : seen;
        const width = host.offsetWidth;
        const at = placeBar(
            rectOf(
                tail.end - width - area.left,
                tail.top - area.top,
                tail.end - area.left,
                tail.bottom - area.top,
            ),
            width,
            host.offsetHeight,
            area.width,
            area.height,
            { prefer: "below" },
        );
        host.style.left = `${at.left + area.left - box.left + container.scrollLeft}px`;
        host.style.top = `${at.top + area.top - box.top + container.scrollTop}px`;
    };

    // 缩放改变页的大小，拉窗口改变滚动区的大小，都要重新落一次
    const watch = new ResizeObserver(place);
    const hide = () => {
        watch.disconnect();
        host.remove();
    };
    return {
        show() {
            container.append(host);
            place();
            watch.observe(on.sheet().div);
            watch.observe(container);
        },
        hide,
        remove() {
            hide();
            dispose();
        },
    };
}
