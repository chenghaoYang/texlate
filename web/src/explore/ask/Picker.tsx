// 打 @ 时的论文名单。焦点一直在输入框里，这里只标出当前是哪一行。

import { createEffect, For, Show } from "solid-js";
import type { PaperCard } from "../../api/client";
import Icon from "../../components/Icon";
import { currentLang } from "../../i18n";
import PaperFace from "../../paper/PaperFace";
import { byline, titleOf } from "../papers";
import { isPicked } from "./draft";
import { s } from "./strings";

export default function Picker(props: {
    id: string;
    papers: readonly PaperCard[];
    /** 正在找的名字，没找到时写给人看 */
    name: string;
    at: number;
    onAt(index: number): void;
    onChoose(paper: PaperCard): void;
}) {
    let list!: HTMLDivElement;
    const zh = currentLang() === "zh";
    createEffect(() => {
        list.children[props.at]?.scrollIntoView?.({ block: "nearest" });
    });
    return (
        <div
            ref={(el) => (list = el)}
            id={props.id}
            class="ask-picker"
            role="listbox"
            aria-label={s.papers}
            // 点名单时输入框不失焦
            onPointerDown={(e) => e.preventDefault()}
        >
            <For
                each={props.papers}
                fallback={
                    <p>{props.name ? s.noPaper(props.name) : s.noLibrary}</p>
                }
            >
                {(paper, i) => (
                    <div
                        id={`${props.id}-${i()}`}
                        role="option"
                        aria-selected={i() === props.at}
                        onPointerMove={() => props.onAt(i())}
                        onClick={() => props.onChoose(paper)}
                    >
                        <PaperFace paper={paper} />
                        <span>
                            <strong>{titleOf(paper, zh)}</strong>
                            <small>
                                {titleOf(paper, zh) === paper.title
                                    ? byline(paper)
                                    : paper.title}
                            </small>
                        </span>
                        <Show when={isPicked(paper)}>
                            <Icon name="check" size={14} />
                        </Show>
                    </div>
                )}
            </For>
        </div>
    );
}
