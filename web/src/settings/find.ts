// find —— 地址里指明了某一项设置时，滚到它眼前，亮一下。

import { createEffect, on, onCleanup } from "solid-js";
import { navigate, route } from "../router";
import { currentSection } from "./items";

const LIT_MS = 1400;
/** 有的项要等服务答复才画出来，最多等这么久 */
const PATIENCE_MS = 1500;

const wanted = (): string | undefined => {
    const now = route();
    return now.page === "settings" ? now.item : undefined;
};

/** 须在设置页里调用一次 */
export function revealWanted(page: () => HTMLElement): void {
    let frame = 0;
    let timer = 0;
    const show = (row: HTMLElement) => {
        row.scrollIntoView({ block: "center" });
        // 单选表落在选着的那一个上，按方向键就能换；数字落在框里，不落在加减上
        (
            row.querySelector<HTMLElement>("input[type=radio]:checked") ??
            row.querySelector<HTMLElement>(
                ":is(input, select, button):not(:disabled, [tabindex='-1'])",
            )
        )?.focus({ preventScroll: true });
        row.dataset.lit = "";
        timer = window.setTimeout(() => delete row.dataset.lit, LIT_MS);
    };
    const find = (id: string, until: number) => {
        // 等到下一帧：换了一类时，这时新的一页已经画好、也滚回了开头
        frame = requestAnimationFrame(() => {
            const row = page().querySelector<HTMLElement>(
                `[data-setting="${id}"]`,
            );
            if (!row && performance.now() < until) {
                find(id, until);
                return;
            }
            // 只指一次：后退回来、下次打开应用都不该再亮
            navigate(
                { page: "settings", section: currentSection() },
                { replace: true },
            );
            if (row) show(row);
        });
    };
    createEffect(
        on(wanted, (id) => {
            cancelAnimationFrame(frame);
            if (id) find(id, performance.now() + PATIENCE_MS);
        }),
    );
    onCleanup(() => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
    });
}
