// Palette —— ⌘K 命令面板：找论文、跳章节、执行命令。从当前对象开始，下一层原地换列表。
// 一天要开很多次，所以开合与选中都没有动画；焦点始终留在输入框里。

import {
    createEffect,
    createMemo,
    createSignal,
    createUniqueId,
    For,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import { Portal } from "solid-js/web";
import Icon from "../../components/Icon";
import PaperFace from "../../paper/PaperFace";
import { navSeq } from "../../router";
import { closePalette, palette, type Command } from "../../ui/commands";
import { composing, keysText } from "../../ui/keys";
import { contextMenu, type MenuItem } from "../../ui/menu";
import { forget, habit, remember } from "./frecency";
import { firstShown } from "./match";
import type { Result } from "./results";
import { createPalette, type Row } from "./state";
import { pt } from "./strings";
import "../../styles/palette.css";

/** 各种行的高度，与 palette.css 一致。列表高度由此算出，换列表的同一帧就能到位 */
const HIGH = { paper: 46, line: 38, head: 30, note: 44, busy: 36, pad: 6 };
const FIELD = 50;
const TITLE = 34;
/** 整个面板最多这么高，窗口矮时再收 */
const MOST = 460;
const PAGE = 6;

const highOf = (row: Row): number =>
    row.found?.result.paper || row.found?.result.note ? HIGH.paper : HIGH.line;

function Marked(props: { text: string; marks: number[] }) {
    const parts = () => {
        const on = new Set(props.marks);
        const from = firstShown(props.text, props.marks);
        const out = [{ text: from ? "…" : "", on: false }];
        for (let i = from; i < props.text.length; i++) {
            const last = out.at(-1)!;
            if (last.on === on.has(i)) last.text += props.text[i];
            else out.push({ text: props.text[i]!, on: on.has(i) });
        }
        return out;
    };
    return (
        <For each={parts()}>
            {(part) => (part.on ? <b>{part.text}</b> : part.text)}
        </For>
    );
}

function Line(props: { row: Row; active: boolean; nth?: number }) {
    const found = () => props.row.found!;
    const item = () => found().result;
    const second = () => item().alt ?? item().note;
    return (
        <>
            <span class="palette-mark">
                <Show
                    when={item().paper && item().kind !== "arxiv"}
                    fallback={
                        <Show
                            when={item().icon}
                            fallback={
                                <Show when={item().hue !== undefined}>
                                    <i class="palette-dot" />
                                </Show>
                            }
                        >
                            {(name) => <Icon name={name()} size={17} />}
                        </Show>
                    }
                >
                    <PaperFace paper={item().paper!} />
                </Show>
            </span>
            <span class="palette-text">
                <span class="palette-name">
                    <Show when={item().path}>
                        <em>
                            {item().path}
                            <Icon name="chevronRight" size={9} />
                        </em>
                    </Show>
                    <Marked text={item().label} marks={found().marks} />
                    <Show when={found().via}>
                        {(name) => <small>{name()}</small>}
                    </Show>
                </span>
                <Show when={second()}>
                    {(text) => (
                        <span class="palette-note">
                            <Marked
                                text={text()}
                                marks={item().alt ? found().altMarks : []}
                            />
                        </span>
                    )}
                </Show>
            </span>
            <span class="palette-side">
                <Show when={item().side}>
                    <Show when={item().kind === "paper"}>
                        <i class="palette-dot" />
                    </Show>
                    <small>{item().side}</small>
                </Show>
                <Show when={item().checked}>
                    <Icon name="check" size={13} class="palette-check" />
                </Show>
                <Show when={item().keys}>
                    {(keys) => <kbd>{keysText(keys())}</kbd>}
                </Show>
                <Show when={props.nth}>
                    <kbd>{props.nth}</kbd>
                </Show>
                <Show when={item().within}>
                    <Show
                        when={item().kind === "paper"}
                        fallback={<Icon name="chevronRight" size={11} />}
                    >
                        <Show when={props.active}>
                            <small>
                                {pt.inside} <kbd>→</kbd>
                            </small>
                        </Show>
                    </Show>
                </Show>
            </span>
        </>
    );
}

function Panel(props: { at?: Command }) {
    let dialog!: HTMLDialogElement;
    let input!: HTMLInputElement;
    let list!: HTMLDivElement;
    const id = createUniqueId();
    const before = document.activeElement as HTMLElement | null;
    // eslint-disable-next-line solid/reactivity -- 每次打开都是新的一份
    const state = createPalette(props.at);

    onMount(() => {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
        input.focus({ preventScroll: true });
    });
    onCleanup(() => {
        if (dialog.open) dialog.close?.();
        before?.focus?.({ preventScroll: true });
    });
    createEffect(on(navSeq, closePalette, { defer: true }));

    // ---------------------------------------------------- 高度

    const [room, setRoom] = createSignal(innerHeight);
    const measure = () => setRoom(innerHeight);
    window.addEventListener("resize", measure);
    onCleanup(() => window.removeEventListener("resize", measure));
    const busy = () => state.asking() || state.unreachable();
    /** 装不下时停在某一行的一半，看得出下面还有 */
    const height = createMemo(() => {
        const most =
            Math.min(MOST, room() - 48) - FIELD - (state.subject() ? TITLE : 0);
        let sum = HIGH.pad + (state.note() ? HIGH.note : 0);
        let cut = most;
        for (const block of state.blocks()) {
            if (block.title) sum += HIGH.head;
            for (const row of block.rows) {
                const high = highOf(row);
                if (sum + high / 2 <= most) cut = sum + high / 2;
                sum += high;
            }
        }
        sum += (busy() ? HIGH.busy : 0) + HIGH.pad;
        return Math.round(sum <= most ? sum : cut);
    });

    // ---------------------------------------------------- 选中与执行

    const rowId = (row: Row | undefined) => row && `${id}-${row.id}`;
    /** 键盘走到的行要露出来；鼠标指着的本来就看得见 */
    const reveal = () => {
        const row = state.active();
        if (row === state.rows()[0]) list.scrollTop = 0;
        else
            document
                .getElementById(rowId(row) ?? "")
                ?.scrollIntoView({ block: "nearest" });
    };
    const enter = (item: Result) => {
        remember(state.query().text, item.id);
        state.enter(item.within!);
        list.scrollTop = 0;
    };
    const choose = (row: Row | undefined) => {
        if (row?.more) state.expand(row.more.kind);
        if (!row?.found) return;
        const item = row.found.result;
        if (item.within && item.kind !== "paper") {
            enter(item);
            return;
        }
        remember(state.query().text, item.id);
        // 先收起，焦点回到原处，再执行：动作可能要把焦点放到别处
        closePalette();
        item.run();
    };
    const back = () => {
        if (!state.back()) return;
        list.scrollTop = 0;
        queueMicrotask(reveal);
    };

    /** 下一层可以按数字选。行尾已经写着快捷键的不再编号，两个字挨着会看成一个组合键 */
    const numbered = () =>
        !!state.from() &&
        !state.typed() &&
        !state.rows().some((row) => row.found?.result.keys);

    const onKey = (e: KeyboardEvent) => {
        if (composing(e)) return;
        const empty = !input.value;
        const item = state.active()?.found?.result;
        const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
        const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
        if (down || up) {
            const by = down ? 1 : -1;
            if (e.metaKey) state.hop(by);
            else if (e.altKey) state.move(by * PAGE, true);
            else state.move(by, e.repeat);
            reveal();
        } else if (e.key === "PageDown" || e.key === "PageUp") {
            state.move(e.key === "PageDown" ? PAGE : -PAGE, true);
            reveal();
        } else if (e.key === "Enter") {
            if (e.metaKey && item?.within) enter(item);
            else choose(state.active());
        } else if (e.key === "Tab") {
            if (e.shiftKey) back();
            else if (item?.within) enter(item);
        } else if (
            e.key === "ArrowRight" &&
            item?.within &&
            input.selectionStart === input.value.length
        )
            enter(item);
        else if (empty && e.key === "Backspace") back();
        else if (empty && e.key === "ArrowLeft" && state.from()) back();
        else if (numbered() && /^[1-9]$/.test(e.key) && !e.metaKey)
            choose(state.rows()[Number(e.key) - 1]);
        else return;
        e.preventDefault();
    };

    /** 列表在静止的指针下滚动时也会来移动事件，指针真的动了才算 */
    let last = "";
    const hover = (row: Row) => (e: PointerEvent) => {
        const spot = `${e.clientX},${e.clientY}`;
        const moved = last && spot !== last;
        last = spot;
        if (moved && state.active()?.id !== row.id) state.point(row.id);
    };

    const placeholder = () => {
        const from = state.from();
        if (from) return from.otherwise ? pt.filterOrName : pt.filter;
        return state.subject() ? pt.subjectPlaceholder : pt.placeholder;
    };

    return (
        <Portal>
            <dialog
                ref={(el) => (dialog = el)}
                class="palette"
                aria-label={pt.label}
                onCancel={(e) => {
                    e.preventDefault();
                    closePalette();
                }}
                onPointerDown={(e) => {
                    if (e.target === dialog) closePalette();
                    // 点哪里焦点都留在输入框
                    else if (e.target !== input) e.preventDefault();
                }}
                onKeyDown={onKey}
            >
                <Show when={state.subject()?.subject}>
                    {(subject) => (
                        <div class="palette-subject">
                            <Icon name="file" size={14} />
                            <span>{subject()}</span>
                            <Show when={!state.from()}>
                                <button
                                    type="button"
                                    tabindex="-1"
                                    aria-label={pt.dropSubject}
                                    title={`${pt.dropSubject} ⌫`}
                                    onClick={back}
                                >
                                    <Icon name="close" size={11} />
                                </button>
                            </Show>
                        </div>
                    )}
                </Show>
                <div class="palette-field">
                    <Show
                        when={state.from()}
                        fallback={<Icon name="search" size={18} />}
                    >
                        {(from) => (
                            <button
                                type="button"
                                class="palette-level"
                                tabindex="-1"
                                title={`${pt.back} ⌫`}
                                onClick={back}
                            >
                                <Icon name="chevronLeft" size={12} />
                                <span>{from().label.replace(/…$/, "")}</span>
                            </button>
                        )}
                    </Show>
                    <input
                        ref={(el) => (input = el)}
                        type="text"
                        role="combobox"
                        aria-expanded="true"
                        aria-autocomplete="list"
                        aria-controls={`${id}-list`}
                        aria-activedescendant={rowId(state.active())}
                        aria-label={placeholder()}
                        placeholder={placeholder()}
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck={false}
                        value={state.typed()}
                        onInput={(e) => {
                            // 拼音还没选字时不搜，免得列表跟着半截拼音跳
                            if (!e.isComposing)
                                state.type(e.currentTarget.value);
                            list.scrollTop = 0;
                        }}
                        onCompositionEnd={(e) =>
                            state.type(e.currentTarget.value)
                        }
                    />
                </div>
                <div
                    ref={(el) => (list = el)}
                    id={`${id}-list`}
                    class="palette-list"
                    role="listbox"
                    aria-label={pt.label}
                    style={{ height: `${height()}px` }}
                >
                    <Show when={state.note()}>
                        {(text) => <p class="palette-none">{text()}</p>}
                    </Show>
                    <Rows
                        state={state}
                        rowId={rowId}
                        numbered={numbered()}
                        choose={choose}
                        hover={hover}
                    />
                    <Show when={busy()}>
                        <p class="palette-busy">
                            <Show when={state.asking()}>
                                <span class="spinner" />
                            </Show>
                            {state.asking() ? pt.searching : pt.unreachable}
                        </p>
                    </Show>
                </div>
                <span class="sr-only" role="status">
                    {state.note() ?? pt.results(state.rows().length)}
                </span>
            </dialog>
        </Portal>
    );
}

/** 常用的会自己排到前面；不想要时可以让它忘掉 */
function unlearn({ found }: Row): MenuItem[] {
    if (!found || !habit("", found.result.id)) return [];
    const run = () => forget(found.result.id);
    return [{ label: pt.forget, icon: "history", run }];
}

/** 行按编号认人：打字时留下的行不重画，缩略图不闪 */
function Rows(props: {
    state: ReturnType<typeof createPalette>;
    rowId(row: Row): string | undefined;
    numbered: boolean;
    choose(row: Row): void;
    hover(row: Row): (e: PointerEvent) => void;
}) {
    const keys = createMemo(() =>
        props.state.blocks().map((block) => block.key),
    );
    const blockOf = (key: string) =>
        props.state.blocks().find((block) => block.key === key);
    const order = createMemo(
        () => new Map(props.state.rows().map((row, at) => [row.id, at])),
    );
    return (
        <For each={keys()}>
            {(key) => {
                const block = createMemo(
                    (last: ReturnType<typeof blockOf>) => blockOf(key) ?? last,
                );
                const rows = createMemo(
                    () => new Map(block()!.rows.map((row) => [row.id, row])),
                );
                return (
                    <div role="group" aria-label={block()!.title || undefined}>
                        <Show when={block()!.title}>
                            {(title) => <h3>{title()}</h3>}
                        </Show>
                        <For each={[...rows().keys()]}>
                            {(rowKey) => {
                                const row = createMemo<Row>(
                                    (last) => rows().get(rowKey) ?? last!,
                                );
                                const active = () =>
                                    props.state.active()?.id === rowKey;
                                const nth = () => {
                                    const at = order().get(rowKey) ?? 9;
                                    return props.numbered && at < 9
                                        ? at + 1
                                        : undefined;
                                };
                                const item = () => row().found?.result;
                                return (
                                    <div
                                        id={props.rowId(row())}
                                        class="palette-row"
                                        classList={{
                                            hued: item()?.hue !== undefined,
                                            danger: item()?.danger,
                                            tall: highOf(row()) === HIGH.paper,
                                        }}
                                        style={{ "--hue": item()?.hue }}
                                        role="option"
                                        aria-selected={active()}
                                        onPointerMove={(e) =>
                                            props.hover(row())(e)
                                        }
                                        onClick={() => props.choose(row())}
                                        onContextMenu={contextMenu(() =>
                                            unlearn(row()),
                                        )}
                                    >
                                        <Show
                                            when={row().found}
                                            fallback={
                                                <span class="palette-more">
                                                    {pt.more(
                                                        row().more?.count ?? 0,
                                                    )}
                                                </span>
                                            }
                                        >
                                            <Line
                                                row={row()}
                                                active={active()}
                                                nth={nth()}
                                            />
                                        </Show>
                                    </div>
                                );
                            }}
                        </For>
                    </div>
                );
            }}
        </For>
    );
}

export default function Palette() {
    return (
        <Show when={palette()} keyed>
            {(now) => <Panel at={now.at} />}
        </Show>
    );
}
