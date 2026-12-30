// SearchField —— 工具栏里的搜索框。Esc 先清空再离开，回车或向下键走进结果。

import { onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { composing } from "./keys";
import { ui } from "./strings";

export default function SearchField(props: {
    value: string;
    onSearch(text: string): void;
    label: string;
    /** 悬停时说明能搜什么，不写就是 label */
    hint?: string;
    /** 交出聚焦的办法，给 ⌘F 用 */
    ref?(focus: () => void): void;
    /** 离开输入框，走进结果 */
    leave(): void;
}) {
    let input!: HTMLInputElement;
    onMount(() =>
        props.ref?.(() => {
            input.focus();
            input.select();
        }),
    );
    return (
        <label
            class="ui-glass ui-search"
            title={`${props.hint ?? props.label} ⌘F`}
        >
            <Icon name="search" size={14} />
            <input
                ref={(el) => (input = el)}
                type="text"
                role="searchbox"
                spellcheck={false}
                autocomplete="off"
                enterkeyhint="search"
                aria-label={props.label}
                placeholder={props.label}
                value={props.value}
                onInput={(e) => {
                    // 拼音还没选字时不搜，免得结果跟着半截拼音跳
                    if (!e.isComposing) props.onSearch(e.currentTarget.value);
                }}
                onCompositionEnd={(e) => props.onSearch(e.currentTarget.value)}
                onKeyDown={(e) => {
                    if (composing(e)) return;
                    if (e.key === "Escape" && props.value) props.onSearch("");
                    else if (/^(Escape|Enter|ArrowDown)$/.test(e.key))
                        props.leave();
                    else return;
                    e.preventDefault();
                    e.stopPropagation();
                }}
            />
            <Show when={props.value}>
                <button
                    type="button"
                    aria-label={ui.clear}
                    title={`${ui.clear} Esc`}
                    onClick={() => {
                        props.onSearch("");
                        input.focus();
                    }}
                >
                    <Icon name="close" size={11} />
                </button>
            </Show>
        </label>
    );
}
