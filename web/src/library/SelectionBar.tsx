// 选中两篇以上时浮在底部的操作条。内容取自同一份命令，只是换个更顺手的位置。

import { createMemo, For, onCleanup, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { play, SNAPPY } from "../motion/spring";
import { showMenu } from "../ui/menu";
import type { Actions } from "./actions";
import type { Desk } from "./desk";
import { release } from "./selection";
import { a, s } from "./strings";

/** 直接露出来的几项，按使用频率排；其余收进「更多」 */
const SHOWN = [
    ["library.group", a.moveTo.replace("…", "")],
    ["library.keep", s.tags.saved],
    ["library.compare", a.compareShort],
    ["library.ask", a.askShort],
] as const;

/** 提示条与操作条之间的空隙 */
const GAP = 12;

function Bar(props: { desk: Desk; actions: Actions }) {
    let bar!: HTMLDivElement;
    onMount(() => {
        play(
            bar,
            [
                { opacity: 0, transform: "translateY(16px)" },
                { opacity: 1, transform: "none" },
            ],
            SNAPPY,
        );
        // 提示条看这个值，往上让出操作条的位置
        const { style } = document.documentElement;
        style.setProperty("--bottom-bar", `${bar.offsetHeight + GAP}px`);
        onCleanup(() => style.removeProperty("--bottom-bar"));
    });
    const commands = createMemo(
        () =>
            new Map(
                props.actions
                    .parts(props.desk.picked(), () => bar)
                    .flat()
                    .map((command) => [command.id, command]),
            ),
    );
    return (
        <div class="lib-bar" ref={(el) => (bar = el)} role="toolbar">
            <span class="lib-bar-count" aria-live="polite">
                {a.picked(props.desk.picked().length)}
            </span>
            <For each={SHOWN}>
                {([id, label]) => (
                    <Show when={commands().get(id)}>
                        {(command) => (
                            <button
                                type="button"
                                disabled={command().disabled}
                                aria-pressed={command().checked}
                                title={`${label}${command().keys ? ` ${command().keys}` : ""}`}
                                onClick={(e) => {
                                    if (id === "library.group")
                                        props.actions.chooseGroup(
                                            props.desk.picked(),
                                            e.currentTarget,
                                        );
                                    else command().run();
                                }}
                            >
                                <Icon
                                    name={command().icon!}
                                    size={16}
                                    weight={
                                        command().checked ? "fill" : "regular"
                                    }
                                />
                                <span>{label}</span>
                            </button>
                        )}
                    </Show>
                )}
            </For>
            <button
                type="button"
                class="lib-bar-icon"
                aria-haspopup="menu"
                aria-label={s.more}
                title={s.more}
                onClick={(e) =>
                    showMenu(
                        e.currentTarget,
                        props.actions.menu(
                            props.desk.picked(),
                            e.currentTarget,
                        ),
                    )
                }
            >
                <Icon name="moreHorizontal" size={17} />
            </button>
            <button
                type="button"
                class="lib-bar-icon"
                aria-label={a.clear}
                title={`${a.clear} Esc`}
                onClick={() =>
                    props.desk.select(release(props.desk.selection()))
                }
            >
                <Icon name="close" size={13} />
            </button>
        </div>
    );
}

export default function SelectionBar(props: { desk: Desk; actions: Actions }) {
    return (
        <Show when={props.desk.picked().length > 1}>
            <div class="lib-bar-place">
                <Bar {...props} />
            </div>
        </Show>
    );
}
