// 图的出处卡：停在一点上，图下面画出它的原表，标出是哪一格。它不挡着图；沿着各点移动时表不动，
// 只有亮着的格子换地方。指针挪进卡片时，图上仍亮着卡片说的那一点。

import { createEffect, createMemo, on } from "solid-js";
import type { Backed } from "./backing";
import type { Focus } from "./focus";
import { createSource } from "./Source";

/** 图比窗口还高、上下都摆不下时，改成挨着正指的这一点 */
const AIMED = ".bk-line-spot.on, :is(.bk-bar, .bk-dot, .bk-cell).on";

export function createDock(spec: {
    figure(): HTMLElement;
    plot(): HTMLElement;
    focus(): Focus;
    /** 各点的出处，次序和 focus 的序号一致 */
    sources(): readonly (Backed | undefined)[];
}) {
    const at = () => spec.focus().at();
    const aimed = createMemo(() => spec.sources()[at()]);
    const source = createSource({
        trigger: spec.plot,
        backed: aimed,
        among: () => spec.sources().flatMap((each) => each?.cites ?? []),
        spots: () => [
            { by: spec.figure(), side: "bottom" },
            {
                by: spec.plot().querySelector(AIMED) ?? spec.plot(),
                side: "top",
            },
        ],
        walks: true,
    });
    let inside = false;
    let last = -1;
    /** 卡片正说着的那一点 */
    const told = () => {
        const now = source.shown();
        return now ? spec.sources().indexOf(now.backed) : -1;
    };
    createEffect(
        on(source.shown, (now) => {
            if (!now && !inside) spec.focus().hover(-1);
        }),
    );
    // 用键盘走到没有出处的一点
    createEffect(() => {
        if (at() >= 0 && !aimed() && source.shown()?.byKey) source.close();
    });
    return {
        id: source.id,
        shown: source.shown,
        card: source.card,
        move(e: PointerEvent) {
            inside = true;
            if (at() !== last) source.leave();
            last = at();
            source.enter(e);
        },
        leave() {
            inside = false;
            last = -1;
            source.leave();
            spec.focus().hover(told());
        },
        /** 空格：看这一点的出处，再按收起 */
        key(e: KeyboardEvent) {
            if (e.key !== " " || !aimed()) return;
            e.preventDefault();
            source.toggle();
        },
        blur: source.blur,
    };
}
