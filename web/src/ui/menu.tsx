// 菜单 —— 右键菜单与下拉菜单的唯一入口。Mac 应用里弹系统菜单，
// 浏览器里弹同样内容的网页菜单，调用方不必区分。

import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { menuRoving } from "../components/menuNav";
import Icon, { type IconName } from "../components/Icon";
import { keysText } from "./keys";

export interface MenuItem {
    label: string;
    icon?: IconName;
    /** 展示用快捷键，如 ⌘O；真正的按键由页面自己绑定 */
    keys?: string;
    checked?: boolean;
    danger?: boolean;
    disabled?: boolean;
    /** 名字前面一个这种色相的圆点，如论文分组 */
    hue?: number;
    run(): void;
}

/** 普通项、分隔线，或带标题的一组 */
export type MenuEntry = MenuItem | "-" | { group: string; items: MenuItem[] };

interface Shown {
    entries: MenuEntry[];
    x: number;
    y: number;
    /** 往下放不开时，菜单的底边落在这里 */
    foot: number;
    /** 挂在哪里。对话框开着时它外面的都按不动，从里面弹的菜单也挂在里面 */
    layer: Element;
    back: HTMLElement | null;
}

const [shown, setShown] = createSignal<Shown>();

const flat = (entries: MenuEntry[]): MenuItem[] =>
    entries.flatMap((entry) =>
        entry === "-" ? [] : "group" in entry ? entry.items : [entry],
    );

interface NativeBridge {
    webkit?: {
        messageHandlers?: {
            menu?: { postMessage(body: unknown): Promise<number | null> };
        };
    };
}

/** 弹出系统菜单并返回所选序号；不在 Mac 应用里时返回 undefined */
function native(at: Shown): Promise<number | null> | undefined {
    const bridge = (window as NativeBridge).webkit?.messageHandlers?.menu;
    if (!bridge) return undefined;
    let index = 0;
    const plain = (item: MenuItem) => ({
        id: index++,
        label: item.label,
        icon: item.icon ?? "",
        keys: item.keys ?? "",
        checked: !!item.checked,
        disabled: !!item.disabled,
        hue: item.hue,
    });
    return bridge.postMessage({
        x: at.x,
        y: at.y,
        items: at.entries.map((entry) =>
            entry === "-"
                ? null
                : "group" in entry
                  ? { group: entry.group, items: entry.items.map(plain) }
                  : plain(entry),
        ),
    });
}

const beside = ({ left, top, bottom }: DOMRect) => ({
    x: left,
    y: bottom + 4,
    foot: top - 4,
});

/** 在指针处或元素下方弹出菜单；由右键弹出的按右键菜单的规范精简 */
export function showMenu(at: MouseEvent | Element, items: MenuEntry[]): void {
    const entries =
        at instanceof MouseEvent && at.type === "contextmenu"
            ? concise(items)
            : items;
    const point =
        at instanceof Element
            ? beside(at.getBoundingClientRect())
            : { x: at.clientX, y: at.clientY, foot: at.clientY };
    const from = at instanceof Element ? at : at.target;
    const dialog = from instanceof Element && from.closest("dialog[open]");
    const next: Shown = {
        entries,
        ...point,
        layer: dialog || document.body,
        back: document.activeElement as HTMLElement | null,
    };
    const picked = native(next);
    if (!picked) {
        setShown(next);
        return;
    }
    void picked.then((id) => {
        if (id !== null) flat(entries)[id]?.run();
    });
}

/** 苹果的规范：右键菜单不写快捷键，也不列出现在不能用的项，要查这些去菜单栏 */
function concise(entries: MenuEntry[]): MenuEntry[] {
    const usable = (items: MenuItem[]): MenuItem[] =>
        items
            .filter((item) => !item.disabled)
            .map((item) => ({ ...item, keys: undefined }));
    return entries
        .flatMap((entry): MenuEntry[] => {
            if (entry === "-") return [entry];
            if (!("group" in entry)) return usable([entry]);
            const items = usable(entry.items);
            return items.length ? [{ ...entry, items }] : [];
        })
        .filter(
            (entry, i, all) =>
                entry !== "-" ||
                (i > 0 && all[i - 1] !== "-" && all.slice(i).some(isItem)),
        );
}
const isItem = (entry: MenuEntry): boolean => entry !== "-";

/** onContextMenu={contextMenu(() => [...])}；返回空数组时保留系统默认菜单 */
export const contextMenu =
    (entries: () => MenuEntry[]) =>
    (e: MouseEvent): void => {
        const list = concise(entries());
        if (!list.length) return;
        e.preventDefault();
        e.stopPropagation();
        showMenu(e, list);
    };

function Row(props: { item: MenuItem; close: () => void }) {
    return (
        <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            classList={{ danger: props.item.danger }}
            disabled={props.item.disabled}
            onPointerEnter={(e) =>
                e.currentTarget.focus({ preventScroll: true })
            }
            onClick={() => {
                props.close();
                props.item.run();
            }}
        >
            <Show
                when={props.item.checked ? "check" : props.item.icon}
                fallback={<i />}
            >
                {(name) => <Icon name={name()} size={15} />}
            </Show>
            <Show when={props.item.hue !== undefined}>
                <b
                    class="ui-menu-dot hued"
                    style={{ "--hue": props.item.hue }}
                />
            </Show>
            <span>{props.item.label}</span>
            <Show when={props.item.keys}>
                {(keys) => <kbd>{keysText(keys())}</kbd>}
            </Show>
        </button>
    );
}

function Menu(props: { menu: Shown }) {
    let panel!: HTMLDivElement;
    const close = () => {
        setShown(undefined);
        props.menu.back?.focus?.({ preventScroll: true });
    };
    onMount(() => {
        panel.showPopover?.();
        const width = panel.offsetWidth;
        const height = panel.offsetHeight;
        const x = Math.min(props.menu.x, innerWidth - width - 8);
        const y =
            props.menu.y + height + 8 > innerHeight
                ? Math.max(8, props.menu.foot - height)
                : props.menu.y;
        panel.style.left = `${Math.max(8, x)}px`;
        panel.style.top = `${y}px`;
        panel.focus({ preventScroll: true });
        const away = (e: Event) => {
            if (!panel.contains(e.target as Node)) close();
        };
        window.addEventListener("pointerdown", away, true);
        window.addEventListener("scroll", away, true);
        window.addEventListener("resize", close);
        window.addEventListener("blur", close);
        onCleanup(() => {
            window.removeEventListener("pointerdown", away, true);
            window.removeEventListener("scroll", away, true);
            window.removeEventListener("resize", close);
            window.removeEventListener("blur", close);
        });
    });
    return (
        <div
            ref={(el) => (panel = el)}
            class="ui-menu"
            role="menu"
            tabindex="-1"
            popover="manual"
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                    // 只收菜单，不连着底下的对话框一起关掉
                    e.preventDefault();
                    close();
                } else menuRoving(e, close);
            }}
        >
            <For each={props.menu.entries}>
                {(entry) =>
                    entry === "-" ? (
                        <hr />
                    ) : "group" in entry ? (
                        <>
                            <h3>{entry.group}</h3>
                            <For each={entry.items}>
                                {(item) => <Row item={item} close={close} />}
                            </For>
                        </>
                    ) : (
                        <Row item={entry} close={close} />
                    )
                }
            </For>
        </div>
    );
}

/** 挂在应用根部一次 */
export function MenuHost() {
    return (
        <Show when={shown()} keyed>
            {(menu) => (
                <Portal mount={menu.layer}>
                    <Menu menu={menu} />
                </Portal>
            )}
        </Show>
    );
}
