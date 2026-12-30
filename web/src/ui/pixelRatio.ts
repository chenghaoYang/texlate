// 一个 CSS 像素是几个屏幕像素。窗口拖到另一块屏幕上时会变，画布要跟着重画才不发虚。

import { createSignal } from "solid-js";

const read = () =>
    (typeof window !== "undefined" && window.devicePixelRatio) || 1;
const [pixelRatio, setPixelRatio] = createSignal(read());

/** 查询里写死了现在的数值，变过一次就要换一条重新听 */
function watch(): void {
    if (typeof window === "undefined") return;
    window.matchMedia?.(`(resolution: ${read()}dppx)`).addEventListener(
        "change",
        () => {
            setPixelRatio(read());
            watch();
        },
        { once: true },
    );
}
watch();

export { pixelRatio };
