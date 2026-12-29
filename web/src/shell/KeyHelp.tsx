// KeyHelp —— 按 ? 打开的快捷键一览。内容取自命令表，列的总是眼前这一页真能用的那些。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    on,
    onMount,
    Show,
    untrack,
} from "solid-js";
import { Portal } from "solid-js/web";
import Icon from "../components/Icon";
import { navSeq } from "../router";
import { commandSets, palette } from "../ui/commands";
import { Switch } from "../ui/controls";
import { composing, isSingle, keysText, singleKeys } from "../ui/keys";
import { holdModal } from "../ui/modal";
import { closeKeyHelp, keyHelpShown } from "./helpState";
import { findKeys, keyGroups, type KeyGroup } from "./keyTable";
import { sh } from "./strings";
import "../styles/key-help.css";

/** 上下键每按一次滚过的距离，约两行 */
const STEP = 56;

/** 开关关掉以后，这种按法就按不出来了 */
const off = (keys: string): boolean =>
    singleKeys.get() === "off" && isSingle(keys);

function Group(props: KeyGroup) {
    return (
        <section>
            <h3>{props.title}</h3>
            <dl>
                <For each={props.rows}>
                    {(row) => (
                        <div classList={{ off: row.keys.every(off) }}>
                            <dt>{row.label}</dt>
                            <dd>
                                <For each={row.keys}>
                                    {(keys) => (
                                        <kbd classList={{ off: off(keys) }}>
                                            {keysText(keys)}
                                        </kbd>
                                    )}
                                </For>
                            </dd>
                        </div>
                    )}
                </For>
            </dl>
        </section>
    );
}

function Panel() {
    let dialog!: HTMLDialogElement;
    let input!: HTMLInputElement;
    let list!: HTMLDivElement;
    // 对话框一开，指着的那篇论文就不再是当前对象，所以先记下此刻的命令
    const all = untrack(() => keyGroups(commandSets()));
    const [typed, setTyped] = createSignal("");
    const groups = createMemo(() => findKeys(all, typed()));
    holdModal(
        () => dialog,
        () => input,
    );
    // 筛选时窗口大小不变，剩下的几行不会跳到别处
    onMount(() => (list.style.minHeight = `${list.offsetHeight}px`));
    createEffect(on([navSeq, palette], closeKeyHelp, { defer: true }));

    const onKey = (e: KeyboardEvent) => {
        if (composing(e)) return;
        if (e.key === "Escape" && typed()) setTyped("");
        else if (e.key === "?" && !typed()) closeKeyHelp();
        else if (e.key === "ArrowDown") list.scrollBy({ top: STEP });
        else if (e.key === "ArrowUp") list.scrollBy({ top: -STEP });
        else return;
        e.preventDefault();
    };

    return (
        <Portal>
            <dialog
                ref={(el) => (dialog = el)}
                class="key-help"
                aria-label={sh.keyHelp}
                onCancel={(e) => {
                    e.preventDefault();
                    closeKeyHelp();
                }}
                onPointerDown={(e) => {
                    if (e.target === dialog) closeKeyHelp();
                }}
                onKeyDown={onKey}
            >
                <header>
                    <h2>{sh.keyHelp}</h2>
                    <label class="key-help-search">
                        <Icon name="search" size={14} />
                        <input
                            ref={(el) => (input = el)}
                            type="text"
                            aria-label={sh.keys.search}
                            placeholder={sh.keys.search}
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck={false}
                            value={typed()}
                            onInput={(e) => setTyped(e.currentTarget.value)}
                        />
                    </label>
                    <button
                        type="button"
                        class="key-help-close"
                        aria-label={sh.keys.close}
                        onClick={closeKeyHelp}
                    >
                        <Icon name="close" size={13} />
                    </button>
                </header>
                <div class="key-help-list" ref={(el) => (list = el)}>
                    <Show
                        when={groups().length}
                        fallback={<p>{sh.keys.none}</p>}
                    >
                        <div class="key-help-columns">
                            <For each={groups()}>
                                {(group) => <Group {...group} />}
                            </For>
                        </div>
                    </Show>
                </div>
                <footer>
                    <Switch
                        label={sh.keys.single}
                        note={sh.keys.singleNote}
                        checked={singleKeys.get() === "on"}
                        onChange={(on) => singleKeys.set(on ? "on" : "off")}
                    />
                </footer>
            </dialog>
        </Portal>
    );
}

export default function KeyHelp() {
    return (
        <Show when={keyHelpShown()}>
            <Panel />
        </Show>
    );
}
