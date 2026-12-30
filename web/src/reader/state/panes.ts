// 一栏挂上来时把它带到该在的地方：先看有没有等着的跳转，再看上次读到哪里，都没有就和
// 另一栏对齐。换了版本重新挂的那一栏，靠这里回到原来的位置。

import { onCleanup } from "solid-js";
import { other, type DocId, type Pos } from "../logic/alignment";
import type { AlignController } from "./alignController";
import type { CommandBus } from "./commandBus";
import type { NavController } from "./navController";
import type { AnyHandle, ReaderStore } from "./readerStore";

/** 须在组件内调用 */
export function createPanes(
    store: ReaderStore,
    nav: NavController,
    cmd: CommandBus,
    align: AlignController,
) {
    let alive = true;
    const frames = new Set<number>();
    onCleanup(() => {
        alive = false;
        for (const id of frames) cancelAnimationFrame(id);
    });
    const nextFrame = (run: () => void) => {
        const id = requestAnimationFrame(() => {
            frames.delete(id);
            run();
        });
        frames.add(id);
    };

    const ready = (side: DocId, pane: AnyHandle) => {
        store.setHandles((now) => ({ ...now, [side]: pane }));
        const jump = (to: Pos) => {
            if (!alive || store.handles()[side] !== pane) return;
            try {
                pane.jump(to);
            } catch {
                /* 这一栏刚被撤下，迟到的跳转不用再做 */
            }
        };
        const asked = nav.consumePendingJump(side);
        const kept = store.consumePendingRestorePos(side);
        const page = nav.consumeOriginalPage(side);
        if (page) {
            // 指名要看原文某一页的，压住同步，免得被另一栏拉回去
            queueMicrotask(() => {
                nav.holdAfterJump();
                jump(page);
            });
        } else if (asked) {
            nextFrame(() => {
                nav.holdAfterJump();
                jump(asked);
            });
        } else if (kept) {
            nextFrame(() => jump(kept));
        } else if (!store.restoredSides.has(side)) {
            const linked = nav.deepSeqTarget(side);
            const places = store.info()?.reading?.positions;
            const target = linked ?? places?.[side];
            if (target)
                queueMicrotask(() => {
                    // 两栏都记着位置时，恢复这一栏产生的滚动不能去推另一栏
                    if (!linked && places?.[other(side)]) nav.holdAfterJump();
                    jump(target);
                });
        } else if (nav.engine()?.syncing && side !== store.active()) {
            nav.engine()?.alignNow(store.handles()[store.active()] ?? pane);
        }
        store.restoredSides.add(side);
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

    return { ready, gone, readingGone };
}

export type Panes = ReturnType<typeof createPanes>;
