// sight —— 滚动区里真正看得见的那一截。盖在纸面上的工具栏挡住多高，只写在滚动区的
// scroll-padding-top 里（chrome/toolbar.css）：浏览器自己的 scrollIntoView 按它落，
// 目录、翻屏、查找和引用跳转也从这里取，别处不另外留数。

/** 停在顶上的东西离可见区上沿这么远 */
export const INSET = 20;

export interface Sight {
    readonly top: number;
    readonly bottom: number;
    readonly height: number;
}

/** 可见区的上下沿，窗口坐标 */
export function sightOf(scroller: Element): Sight {
    const box = scroller.getBoundingClientRect();
    const style = getComputedStyle(scroller);
    const inset = (side: "top" | "bottom") =>
        parseFloat(style.getPropertyValue(`scroll-padding-${side}`)) || 0;
    const top = box.top + inset("top");
    const bottom = box.bottom - inset("bottom");
    return { top, bottom, height: bottom - top };
}

/** 滚到让它停在可见区顶上 */
export function bringToTop(scroller: Element, target: Element | Range): void {
    scroller.scrollTop +=
        target.getBoundingClientRect().top - sightOf(scroller).top - INSET;
}
