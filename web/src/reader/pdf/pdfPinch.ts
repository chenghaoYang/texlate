// 在 PDF 上捏合，或按住 ⌃ 滚动来缩放。手势还在进行时只把画好的页面整个拉伸，一页都不重画；
// 停稳后按新的大小重排一次，手指底下的那一点留在原处。

import { clamp, LEAST_ZOOM, MOST_ZOOM } from "../logic/paneUtils";
import { attachPinchGesture, type PinchController } from "../logic/pinchZoom";
import type { PdfSession } from "./pdfSession";

interface Pinch {
    /** 滚动区的位置，内宽和内高 */
    box: DOMRect;
    width: number;
    height: number;
    left0: number;
    top0: number;
    full: number;
    scale0: number;
    scale: number;
    /** 手指底下的那一页，以及点在这一页的什么地方 */
    page: number;
    fx: number;
    fy: number;
    /** 手指在滚动区里的位置 */
    px: number;
    py: number;
    widest: number;
    pageWidth: number;
    pageLeft: number;
    /** 页与页之间的空隙不跟着缩放，上下各有多少 */
    gapsAbove: number;
    gapsBelow: number;
    panX: number;
    panY: number;
    /** 松手时那一点应当停在窗口里的哪里 */
    targetX: number;
    targetY: number;
}

/** 预览时整个页面挪到哪里、放大几倍；到边就不再挪，免得重排时跳一下 */
function previewOf(p: Pinch): { ratio: number; x: number; y: number } {
    const ratio = p.scale / p.scale0;
    const most = Math.max(0, ratio * p.widest - p.width);
    const margin = Math.max(0, (p.width - ratio * p.pageWidth) / 2);
    const left = ratio * (p.pageLeft - p.left0);
    const x = clamp(
        p.px * (1 - ratio) + p.panX,
        margin - most - left,
        margin - left,
    );
    const above = ratio * p.top0;
    const grown = Math.max(0, ratio - 1);
    const highest = above - grown * p.gapsAbove;
    const lowest = Math.min(
        highest,
        Math.min(0, p.height - ratio * p.full) + above + grown * p.gapsBelow,
    );
    const y = clamp(p.py * (1 - ratio) + p.panY, lowest, highest);
    p.targetX = p.box.left + ratio * p.px + x;
    p.targetY = p.box.top + ratio * p.py + y;
    return { ratio, x, y };
}

export function attachPdfPinch(deps: {
    session: PdfSession;
    stage: HTMLElement;
    container: HTMLElement;
    viewer: HTMLElement;
    /** 看得见，也排好了 */
    ready(): boolean;
    onStart(): void;
    /** 换成 `zoom`，排好以后马上叫 `settle` 把那一点摆回手指底下 */
    commit(zoom: string, settle: () => void): void;
}): PinchController {
    const { session, stage, container, viewer } = deps;
    let pinch: Pinch | null = null;
    let frame = 0;

    const begin = (x: number, y: number): Pinch | null => {
        const scale0 = Number(session.viewer.currentScale) || 0;
        const under = container.ownerDocument
            .elementFromPoint?.(x, y)
            ?.closest<HTMLElement>("[data-page-number]");
        const hit =
            under && container.contains(under)
                ? Number(under.getAttribute("data-page-number"))
                : 0;
        const page = hit >= 1 ? hit : session.pageNumber();
        const pageEl = session.pageDiv(page);
        const own = pageEl?.getBoundingClientRect();
        if (!(scale0 > 0) || !pageEl || !own?.width || !own.height) return null;

        let widest = 0;
        let above = 0;
        let below = 0;
        session.pageViews().forEach(({ div }, i) => {
            if (!div) return;
            widest = Math.max(widest, div.offsetWidth);
            if (i < page - 1) above += div.offsetHeight;
            else if (i > page - 1) below += div.offsetHeight;
        });
        const box = container.getBoundingClientRect();
        const { scrollLeft, scrollTop, scrollWidth, scrollHeight } = container;
        const bottom = pageEl.offsetTop + pageEl.offsetHeight;
        return {
            box,
            width: container.clientWidth,
            height: container.clientHeight,
            left0: scrollLeft,
            top0: scrollTop,
            full: scrollHeight,
            scale0,
            scale: scale0,
            page,
            fx: (x - own.left) / own.width,
            fy: (y - own.top) / own.height,
            px: x - box.left,
            py: y - box.top,
            widest: widest || scrollWidth || own.width,
            pageWidth: own.width,
            pageLeft: own.left - box.left + scrollLeft,
            gapsAbove: Math.max(0, pageEl.offsetTop - above),
            gapsBelow: Math.max(0, scrollHeight - bottom - below),
            panX: 0,
            panY: 0,
            targetX: x,
            targetY: y,
        };
    };

    const unstretch = () => {
        window.cancelAnimationFrame(frame);
        frame = 0;
        if (!pinch) return;
        pinch = null;
        container.classList.remove("is-pinching");
        container.style.removeProperty("--pinch-sw");
        container.style.removeProperty("--pinch-sh");
        viewer.style.transform = "";
        viewer.style.transformOrigin = "";
    };

    const gesture = attachPinchGesture(stage, {
        onStart(x, y) {
            const begun = deps.ready() ? begin(x, y) : null;
            if (!begun) return false;
            deps.onStart();
            pinch = begun;
            // 拉伸不改变滚动区的大小，先按现在的大小撑住，滚动条才不跳
            const { scrollWidth, scrollHeight } = container;
            container.style.setProperty("--pinch-sw", `${scrollWidth}px`);
            container.style.setProperty("--pinch-sh", `${scrollHeight}px`);
            container.classList.add("is-pinching");
            viewer.style.transformOrigin = `${begun.left0}px ${begun.top0}px`;
        },
        onChange(factor, _x, _y, dx, dy) {
            if (!pinch) return;
            pinch.scale = clamp(
                pinch.scale * factor,
                Math.min(pinch.scale0, LEAST_ZOOM / 100),
                Math.max(pinch.scale0, MOST_ZOOM / 100),
            );
            pinch.panX += dx;
            pinch.panY += dy;
            if (frame) return;
            frame = window.requestAnimationFrame(() => {
                frame = 0;
                if (!pinch) return;
                const { ratio, x, y } = previewOf(pinch);
                viewer.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${ratio})`;
            });
        },
        onEnd(cancelled) {
            const p = pinch;
            if (p && !cancelled) previewOf(p);
            unstretch();
            if (cancelled || !p || !deps.ready()) return;
            const was = Math.round(p.scale0 * 100);
            const now = clamp(Math.round(p.scale * 100), LEAST_ZOOM, MOST_ZOOM);
            if (Math.abs(p.scale - p.scale0) < 0.005 || now === was) {
                container.scrollLeft -= p.panX;
                container.scrollTop -= p.panY;
                return;
            }
            deps.commit(`${now}%`, () => {
                const page = session.pageDiv(p.page)?.getBoundingClientRect();
                if (!page) return;
                container.scrollLeft +=
                    page.left + p.fx * page.width - p.targetX;
                container.scrollTop +=
                    page.top + p.fy * page.height - p.targetY;
            });
        },
    });

    const cancel = () => {
        gesture.cancel();
        unstretch();
    };
    return {
        cancel,
        dispose() {
            cancel();
            gesture.dispose();
        },
    };
}
