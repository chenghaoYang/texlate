// 选中两篇以上时浮在底部的操作条。内容取自同一份命令，只是换个更顺手的位置。

import { createMemo, For, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { play, SNAPPY } from "../motion/spring";
import { liftToasts } from "../ui/bottomBar";
import { showMenu } from "../ui/menu";
import type { Actions } from "./actions";
import type { Desk } from "./desk";
import { leave } from "./selection";
import { a, s } from "./strings";

/** 直接露出来的几项，要紧的在前；其余收进「更多」。没写短名字的用命令自己的 */
const SHOWN: readonly (readonly [id: string, short?: string])[] = [
    ["library.translate", a.translateShort],
    ["library.rerun", a.rerunShort],
    ["library.key"],
    ["library.group", a.moveTo.replace("…", "")],
    ["library.keep"],
    ["library.compare", a.compareShort],
    ["library.ask", a.askShort],
];
const MOST = 5;

function Bar(props: { desk: Desk; actions: Actions }) {
    let bar!: HTMLDivElement;
    /** 刚按下的那个键，菜单从它这里弹出 */
    let pressed: Element | undefined;
    onMount(() => {
        play(
            bar,
            [
                { opacity: 0, transform: "translateY(16px)" },
                { opacity: 1, transform: "none" },
            ],
            SNAPPY,
        );
    });
    liftToasts(() => bar);
    const commands = createMemo(
        () =>
            new Map(
                props.actions
                    .parts(props.desk.picked(), () => pressed ?? bar)
                    .flat()
                    .map((command) => [command.id, command]),
            ),
    );
    const shown = createMemo(() =>
        SHOWN.filter(([id]) => {
            const command = commands().get(id);
            return command && !command.rare;
        }).slice(0, MOST),
    );
    return (
        <div class="lib-bar" ref={(el) => (bar = el)} role="toolbar">
            <span class="lib-bar-count" aria-live="polite">
                {a.picked(props.desk.picked().length)}
            </span>
            <For each={shown()}>
                {([id, short]) => (
                    <Show when={commands().get(id)}>
                        {(command) => (
                            <button
                                type="button"
                                disabled={command().disabled}
                                title={[command().label, command().keys]
                                    .filter(Boolean)
                                    .join(" ")}
                                onClick={(e) => {
                                    pressed = e.currentTarget;
                                    command().run();
                                }}
                            >
                                <Icon name={command().icon!} size={16} />
                                <span>{short ?? command().label}</span>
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
                onClick={() => props.desk.select(leave(props.desk.selection()))}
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
