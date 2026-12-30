// 吸在窗口底部的一条：输入框，以及正文在下面接着长时的「回到最新」。

import { Show, type JSX } from "solid-js";
import Icon from "../../components/Icon";
import { liftToasts } from "../../ui/bottomBar";
import { createFollow } from "./follow";
import { s } from "./strings";

/** 正在长的那一问，最后一块内容就是眼下的末尾 */
const END = ".ask-turn:last-child .ask-answer > :last-child";

export default function Dock(props: {
    scroller: () => HTMLElement;
    column: () => HTMLElement;
    live: () => boolean;
    children: JSX.Element;
}) {
    let dock!: HTMLDivElement;
    const follow = createFollow({
        scroller: () => props.scroller(),
        column: () => props.column(),
        end: () => props.column().querySelector(END) ?? props.column(),
        dock: () => dock,
        live: () => props.live(),
    });
    // 让到胶囊上面。这一条上方还有一段渐隐，那里可以放提示条
    liftToasts(() => dock.lastElementChild as HTMLElement);
    return (
        <div class="ask-dock" ref={(el) => (dock = el)}>
            <Show when={props.live() && follow.below()}>
                <button
                    type="button"
                    class="ask-latest ui-glass"
                    onClick={() => follow.latest()}
                >
                    <Icon name="arrowDown" size={13} />
                    {s.latest}
                </button>
            </Show>
            {props.children}
        </div>
    );
}
