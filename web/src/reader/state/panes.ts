// 一栏挂上来、露出来时把它带到该在的地方：先看有没有等着的跳转，再看上次读到哪里，都没有
// 就和另一栏对齐。换了版本重新挂的那一栏，靠这里回到原来的位置。

import { untrack } from "solid-js";
import { other, type DocId, type Pos } from "../logic/alignment";
import type { AlignController } from "./alignController";
import type { CommandBus } from "./commandBus";
import type { NavController } from "./navController";
import type { AnyHandle, ReaderStore } from "./readerStore";

export function createPanes(
    store: ReaderStore,
    nav: NavController,
    cmd: CommandBus,
    align: AlignController,
) {
    /** 刚取走了去处、还没报到的那一栏，和要不要压住同步 */
    const placed = new Map<DocId, boolean>();

    const targetOf = (side: DocId): { to?: Pos; hold?: boolean } => {
        const first = !store.restoredSides.has(side);
        store.restoredSides.add(side);
        const asked =
            nav.consumeOriginalPage(side) ?? store.takePendingPos(side);
        // 去指定的一处，压住同步，免得被另一栏拉回去
        if (asked) return { to: asked, hold: true };
        if (!first) return {};
        const linked = nav.linkedPos(side);
        if (linked) return { to: linked };
        const places = store.info()?.reading?.positions;
        // 两栏都记着位置时，恢复这一栏产生的滚动不能去推另一栏
        return { to: places?.[side], hold: !!places?.[other(side)] };
    };

    /** 取走这一栏的去处，每个去处只给一次；没有要去的地方时留在原处 */
    const place = (side: DocId): Pos | undefined => {
        const { to, hold } = untrack(() => targetOf(side));
        if (!to) return undefined;
        placed.set(side, !!hold);
        if (hold) nav.holdAfterJump();
        return to;
    };

    /** PDF 那一栏量得出大小时自己来取，连着大小一次排好，不先画开头再跳走 */
    const takeTarget = (side: DocId): Pos | undefined => {
        const to = place(side);
        // 早就报到过、只是又露出来的，后面没有报到来清掉这一条
        if (untrack(store.handles)[side]) placed.delete(side);
        return to;
    };

    const ready = (side: DocId, pane: AnyHandle) => {
        store.setHandles((now) => ({ ...now, [side]: pane }));
        // 同步引擎等两栏都在了才有，前面取去处时压不住它，这里补上
        if ("syncLayout" in pane) {
            if (placed.get(side)) nav.holdAfterJump();
        } else {
            const to = place(side);
            if (to) pane.jump(to);
        }
        const engine = nav.engine();
        if (!placed.delete(side) && engine?.syncing && side !== store.active())
            engine.alignNow(store.handles()[store.active()] ?? pane);
        const mirror = nav.consumePendingMirror(side);
        if (mirror)
            nav.mirrorTo(side, mirror.dest, 2, {
                srcSide: mirror.srcSide,
                epoch: mirror.epoch,
                source: mirror.source,
                hasBase: mirror.hasBase,
            });
        cmd.wireSelPane(side);
        align.syncPanes();
    };

    // 离开阅读器时各栏先撤，控制器最后收尾，那时已经没有窗格可以量。所以撤下之前先存位置
    const gone = (side: DocId, pane: AnyHandle) => {
        if (store.handles()[side] !== pane) return align.syncPanes();
        nav.flushSave();
        cmd.unwireSelPane(side);
        store.setHandles((now) => {
            const next = { ...now };
            delete next[side];
            return next;
        });
        align.syncPanes();
    };

    const readingGone = () => {
        nav.flushSave();
        store.setReading(null);
    };

    return { takeTarget, ready, gone, readingGone };
}

export type Panes = ReturnType<typeof createPanes>;
