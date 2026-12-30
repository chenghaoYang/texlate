// 封面墙与列表共用的骨架：选中、键盘、框选、拖动与右键都在这里，条目只管自己长什么样。

import {
    createEffect,
    createSelector,
    createSignal,
    For,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import { dragPapers } from "../explore/papers";
import { composing, overlayOpen, singleKeys } from "../ui/keys";
import { showMenu } from "../ui/menu";
import type { Actions } from "./actions";
import { cardOf } from "./card";
import CoverItem from "./CoverItem";
import { drawnCover, itemId, type Desk } from "./desk";
import { dragStack } from "./dragStack";
import { titleOf, type Item } from "./entries";
import { isWalkKey } from "./gridNav";
import { bindMarquee } from "./marquee";
import { createNearby, firstWhere } from "./nearby";
import { spokenOf } from "./note";
import { TOOLBAR } from "./place";
import RowItem from "./RowItem";
import { isKept, keep } from "./saved";
import {
    extendTo,
    leave,
    pickAll,
    pickBoxed,
    pickOne,
    release,
    toggle,
    toggleCursor,
    type Selection,
} from "./selection";
import { groupOf, REVIEW } from "./shelf";
import { s } from "./strings";
import { size, type Layout } from "./view";

/** 焦点到这些地方只是暂时的，清单仍是按键的主人 */
const PASSING = "dialog, [popover], .ui-menu, .lib-bar";

export default function Collection(props: {
    desk: Desk;
    actions: Actions;
    layout: Layout;
    page: () => HTMLElement;
}) {
    let list!: HTMLDivElement;
    const { desk, actions } = props;
    const [dragging, setDragging] = createSignal(false);
    const items = () => list.querySelectorAll<HTMLElement>("[data-paper]");
    const nearby = createNearby(() => props.page(), items);
    const within = (id: string, ids: ReadonlySet<string>) => ids.has(id);
    const isPicked = createSelector(() => desk.selection().picked, within);
    const isLit = createSelector(desk.lit, within);
    const isCursor = createSelector(() => desk.selection().cursor);

    /** 封面墙各列此刻的宽度 */
    const tracks = (): string[] => {
        const grid = list.querySelector(".lib-grid");
        return grid && props.layout === "covers"
            ? getComputedStyle(grid).gridTemplateColumns.split(" ")
            : [""];
    };
    const measure = () => {
        list.style.setProperty("--tile", tracks()[0]);
        nearby.look();
    };
    createEffect(on([size.get, () => props.layout, desk.sections], measure));

    onMount(() => {
        desk.setColumns(() => tracks().length);
        const page = props.page();
        // 看着页面的宽高而不是清单的：放进内容会让清单长高，那不必再量一遍
        const watch = new ResizeObserver(measure);
        watch.observe(page);
        page.addEventListener("scroll", nearby.look, { passive: true });
        onCleanup(() => {
            watch.disconnect();
            page.removeEventListener("scroll", nearby.look);
        });

        const look = () => {
            const at = document.activeElement ?? document.body;
            if (!at.closest(PASSING))
                desk.setQuiet(at !== document.body && !list.contains(at));
        };
        // 离开一个控件时，焦点落到哪里要等这一轮事件过去才知道
        const later = () => setTimeout(look);
        document.addEventListener("focusin", look);
        document.addEventListener("focusout", later);
        // 点过工具栏的按钮之后没有控件拿着焦点，按键仍归清单
        const stray = (e: KeyboardEvent) => {
            if (e.target !== document.body) return;
            onKey(e);
            if (e.defaultPrevented) list.focus({ preventScroll: true });
        };
        document.body.addEventListener("keydown", stray);
        onCleanup(() => {
            document.removeEventListener("focusin", look);
            document.removeEventListener("focusout", later);
            document.body.removeEventListener("keydown", stray);
        });

        let before: Selection;
        let keptPicks: ReadonlySet<string> = new Set();
        const unbind = bindMarquee(props.page(), {
            items,
            start: (more) => {
                before = desk.selection();
                keptPicks = more ? before.picked : new Set();
                list.focus({ preventScroll: true });
            },
            cover: (hits) =>
                desk.select(
                    pickBoxed(
                        hits.map((el) => el.dataset.paper!),
                        keptPicks,
                    ),
                ),
            click: () => {
                const next = leave(desk.selection());
                list.focus({ preventScroll: true });
                desk.select(next);
            },
            cancel: () => desk.select(before),
        });
        onCleanup(unbind);
    });
    createEffect(
        on(
            () => props.layout,
            () => {
                const { cursor } = desk.selection();
                if (cursor) queueMicrotask(() => desk.reveal(cursor));
            },
            { defer: true },
        ),
    );

    const itemAt = (e: Event): Item | undefined => {
        const el = (e.target as Element).closest<HTMLElement>("[data-paper]");
        return el ? desk.item(el.dataset.paper!) : undefined;
    };
    const control = (e: Event) =>
        (e.target as Element).closest<HTMLElement>("button, a");
    const choose = (next: Selection) => {
        desk.select(next);
        if (next.cursor) desk.land(next.cursor);
    };

    // 按下就选中，和访达一样；已在选中里的先不动，免得刚要拖动一批就散了
    const press = (e: PointerEvent) => {
        const item = itemAt(e);
        if (!item || e.button !== 0 || control(e)) return;
        if (e.pointerType === "touch") return;
        const now = desk.selection();
        if (e.metaKey) choose(toggle(now, item.id));
        else if (e.shiftKey) choose(extendTo(now, item.id, desk.ids()));
        else if (!now.picked.has(item.id)) choose(pickOne(item.id));
    };
    const click = (e: MouseEvent) => {
        const item = itemAt(e);
        if (!item) return;
        const button = control(e);
        if (button) {
            // 焦点还给清单，否则接着按空格是再按一次这个按钮
            list.focus({ preventScroll: true });
            if ("menu" in button.dataset) {
                e.stopPropagation();
                openMenu(item, button);
            } else if ("keep" in button.dataset)
                void keep([item], !isKept(item));
            return;
        }
        if ((e as PointerEvent).pointerType === "touch") {
            actions.open(item);
            return;
        }
        if (!e.metaKey && !e.shiftKey && desk.selection().picked.size > 1)
            choose(pickOne(item.id));
    };
    const openMenu = (item: Item, at: MouseEvent | Element) => {
        if (!desk.selection().picked.has(item.id)) choose(pickOne(item.id));
        showMenu(
            at,
            at instanceof Element
                ? actions.menu(desk.picked(), at)
                : actions.shortMenu(desk.picked(), at),
        );
    };

    const drag = (e: DragEvent) => {
        const item = itemAt(e);
        if (!item || !e.dataTransfer) return;
        if (!desk.selection().picked.has(item.id)) choose(pickOne(item.id));
        const picked = desk.picked();
        dragPapers(e, picked.map(cardOf));
        const others = picked.filter((other) => other !== item);
        dragStack(
            e,
            [item, ...others].flatMap(({ id }) => drawnCover(id) ?? []),
            picked.length,
        );
        // 截图之后再变淡，否则拖着的也是淡的
        setTimeout(() => setDragging(true), 0);
    };

    /** 画面里最靠上的一篇 */
    const topmost = (): string | undefined => {
        const edge = props.page().getBoundingClientRect().top + TOOLBAR;
        return firstWhere(items(), (box) => box.top >= edge)?.dataset.paper;
    };
    const onKey = (e: KeyboardEvent) => {
        if (composing(e) || overlayOpen()) return;
        const now = desk.selection();
        const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
        if (plain && isWalkKey(e.key)) {
            const id =
                (!now.anchor && e.key.startsWith("Arrow") && topmost()) ||
                desk.stride(e.key);
            if (id)
                desk.select(
                    e.shiftKey ? extendTo(now, id, desk.ids()) : pickOne(id),
                );
            const at = desk.selection().cursor;
            if (at) desk.reveal(at);
        } else if (e.metaKey && e.key === "a")
            desk.select(pickAll(now, desk.ids()));
        else if (plain && e.key === "x" && singleKeys.get() === "on")
            desk.select(toggleCursor(now));
        else if (e.key === "Escape" && now.picked.size)
            desk.select(release(now));
        else if (e.metaKey && e.key === "Backspace")
            actions.remove(desk.current());
        else return;
        e.preventDefault();
        e.stopPropagation();
    };

    return (
        <div
            ref={(el) => (list = el)}
            class="lib-list"
            role="listbox"
            aria-multiselectable="true"
            aria-label={s.library}
            aria-activedescendant={
                desk.selection().cursor && itemId(desk.selection().cursor!)
            }
            tabindex="0"
            data-layout={props.layout}
            data-quiet={desk.quiet() ? "" : undefined}
            data-dragging={dragging() ? "" : undefined}
            style={{ "--cover": `${size.get()}px` }}
            onFocus={(e) => {
                // 用键盘走进来时要看得见停在哪一篇，鼠标点进来的不必
                const now = desk.selection();
                if (
                    !now.cursor &&
                    e.relatedTarget &&
                    list.matches(":focus-visible")
                )
                    desk.select({
                        ...now,
                        cursor: now.anchor ?? desk.ids()[0],
                    });
            }}
            onPointerDown={press}
            onClick={click}
            onDblClick={(e) => {
                const item = itemAt(e);
                if (item && !control(e)) actions.open(item);
            }}
            onAuxClick={(e) => {
                const task = itemAt(e)?.task;
                if (e.button === 1 && task)
                    window.open(`#/reader/${task.task_id}`, "_blank");
            }}
            onContextMenu={(e) => {
                const item = itemAt(e);
                if (!item) return;
                e.preventDefault();
                openMenu(item, e);
            }}
            onDragStart={drag}
            onDragEnd={() => setDragging(false)}
            onKeyDown={onKey}
        >
            <For each={desk.sections().map((section) => section.key)}>
                {(key) => {
                    const section = () =>
                        desk.sections().find((other) => other.key === key);
                    return (
                        <Show when={section()}>
                            {(at) => (
                                <section
                                    class="lib-section"
                                    role="group"
                                    aria-label={at().title || undefined}
                                >
                                    <Show when={at().title}>
                                        <h2 class="lib-section-head">
                                            <Show when={at().hue !== undefined}>
                                                <i
                                                    class="lib-dot hued"
                                                    style={{
                                                        "--hue": at().hue,
                                                    }}
                                                />
                                            </Show>
                                            {at().title}
                                            <small>{at().ids.length}</small>
                                        </h2>
                                    </Show>
                                    <div class="lib-grid">
                                        <For each={at().ids}>
                                            {(id) => (
                                                <Cell
                                                    id={id}
                                                    desk={desk}
                                                    layout={props.layout}
                                                    near={nearby.has(id)}
                                                    picked={isPicked(id)}
                                                    cursor={isCursor(id)}
                                                    lit={isLit(id)}
                                                />
                                            )}
                                        </For>
                                    </div>
                                </section>
                            )}
                        </Show>
                    );
                }}
            </For>
        </div>
    );
}

function Cell(props: {
    id: string;
    desk: Desk;
    layout: Layout;
    /** 在画面附近，放上内容 */
    near: boolean;
    picked: boolean;
    cursor: boolean;
    /** 刚撤销回来，亮一下 */
    lit: boolean;
}) {
    const { desk } = props;
    const shown = () => (props.near ? desk.item(props.id) : undefined);
    const spoken = () => {
        const item = shown();
        return (
            item &&
            spokenOf(item, titleOf(item), groupOf(item.paper?.group_id)?.name)
        );
    };
    const about = (item: () => Item) => ({
        get item() {
            return item();
        },
        get query() {
            return desk.query();
        },
        get offer() {
            return desk.scope() === REVIEW;
        },
    });
    return (
        <div
            id={itemId(props.id)}
            class={props.layout === "covers" ? "lib-cover" : "lib-row"}
            data-paper={props.id}
            data-cursor={props.near && props.cursor ? "" : undefined}
            data-flash={props.near && props.lit ? "" : undefined}
            role="option"
            aria-selected={props.near && props.picked}
            aria-label={spoken()}
            draggable="true"
        >
            <Show when={shown()}>
                {(item) => (
                    <Show
                        when={props.layout === "covers"}
                        fallback={<RowItem {...about(item)} />}
                    >
                        <CoverItem {...about(item)} />
                    </Show>
                )}
            </Show>
        </div>
    );
}
