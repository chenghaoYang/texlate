// 工具栏里的搜索框。⌘F 进来，Esc 先清空再离开，回车或向下键走进清单。

import { onCleanup, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { composing } from "../ui/keys";
import type { Desk } from "./desk";
import { groupOf } from "./shelf";
import { s } from "./strings";

export default function SearchField(props: {
    desk: Desk;
    /** 交出聚焦的办法，给 ⌘F 用 */
    ref(focus: () => void): void;
    /** 离开输入框，回到清单 */
    leave(): void;
}) {
    let input!: HTMLInputElement;
    const { desk } = props;
    const place = () => {
        const group = groupOf(desk.scope())?.name;
        return group ? s.searchIn(group) : s.search;
    };
    onMount(() => {
        props.ref(() => {
            input.focus();
            input.select();
        });
        onCleanup(desk.flush);
    });
    return (
        <label class="ui-glass lib-search" title={`${s.searchHint} ⌘F`}>
            <Icon name="search" size={14} />
            <input
                ref={(el) => (input = el)}
                type="text"
                role="searchbox"
                spellcheck={false}
                autocomplete="off"
                enterkeyhint="search"
                aria-label={place()}
                placeholder={place()}
                value={desk.query()}
                onInput={(e) => {
                    // 拼音还没选字时不搜，免得清单跟着半截拼音跳
                    if (!e.isComposing) desk.search(e.currentTarget.value);
                }}
                onCompositionEnd={(e) => desk.search(e.currentTarget.value)}
                onKeyDown={(e) => {
                    if (composing(e)) return;
                    if (e.key === "Escape") {
                        if (desk.query()) desk.search("");
                        else props.leave();
                    } else if (e.key === "Enter" || e.key === "ArrowDown")
                        props.leave();
                    else return;
                    e.preventDefault();
                    e.stopPropagation();
                }}
            />
            <Show when={desk.query()}>
                <button
                    type="button"
                    aria-label={s.clearSearch}
                    title={`${s.clearSearch} Esc`}
                    onClick={() => {
                        desk.search("");
                        input.focus();
                    }}
                >
                    <Icon name="close" size={11} />
                </button>
            </Show>
        </label>
    );
}
