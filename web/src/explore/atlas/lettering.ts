// 把字排到图上：先列出该写什么（drafts.ts），再算每个字在哪段比例里显示、写在哪一侧
// （labels.ts），最后找出被岛名盖住的点（veil.ts）。纯计算，每做一样停一下。

import type { Camera } from "./camera";
import {
    BEADS,
    dotReach,
    wiresOf,
    type Draft,
    type Drafts,
    type NamesView,
} from "./drafts";
import { plan, type Dot, type Slot } from "./labels";
import { CLOSEST, dotScale } from "./levels";
import { veil, type Veiled } from "./veil";

export interface Lettering {
    list: Draft[];
    /** 与 list 一一对应 */
    slots: Slot[][];
    /** 岛名底下的点，岛名写出来时才藏 */
    veiled: Veiled[];
}

export function* letter(
    drafts: Drafts,
    view: NamesView,
    camera: Camera,
): Generator<void, Lettering> {
    const { layout, present, alpha, only, isles, named, framed } = view;
    const base = camera.base();
    const frame = camera.frame();
    const seen = camera.seen();
    const { k } = camera.goal();
    const list = yield* drafts.list(view, base, frame, seen);
    // 全图时点画得多大；放大后长大的那一点，由字与点之间的空吸收
    const shrink = dotScale(layout.near * base);
    const dots = [...present].map((paper): Dot => {
        const faint = alpha[paper.index] < 1;
        return {
            x: layout.x[paper.index],
            y: layout.y[paper.index],
            r: dotReach(paper, shrink),
            own: paper.index,
            // 退后的点能让才让
            soft: !!only && faint,
            faint,
        };
    });
    const beads = wiresOf(view, BEADS).map(([x, y]) => ({
        x,
        y,
        r: 1,
        soft: true,
    }));
    const planned = yield* plan(
        list,
        [...dots, ...beads],
        base,
        CLOSEST / layout.near,
        framed ? seen : frame,
        isles || named.length ? base * k : undefined,
    );
    const slots = planned.map((own) =>
        // 缩到比全图还小时会弹回来，这期间照旧显示
        own.map((one) => (one.from <= base ? { ...one, from: 0 } : one)),
    );
    return { list, slots, veiled: veil(list, slots, dots) };
}
