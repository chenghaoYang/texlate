// 唯一的输入框：粘贴链接和编号、按题目查，也接住文件。查到的论文列在下面。

import { createSignal, For, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { DOT } from "../library/note";
import { month } from "../library/strings";
import { canRead } from "../library";
import { taskStore } from "../stores/tasks";
import MathText from "../text/MathText";
import { composing } from "../ui/keys";
import type { Finder, Hit } from "./find";
import { addMore, say, stage, take } from "./stage";
import { s } from "./strings";

/** 一行说明：作者、年月与编号，知道多少写多少 */
function lineOf({ arxivId, face, missing }: Hit): string {
    if (missing) return s.unfound;
    if (!face) return s.looking;
    const [first] = face.authors;
    return [
        first && s.authors(first, face.authors.length),
        face.published && month(face.published.slice(0, 7)),
        s.arxiv(arxivId),
    ]
        .filter(Boolean)
        .join(DOT);
}

const isDone = (arxivId: string): boolean => {
    const task = taskStore.taskByArxiv(arxivId);
    return !!task && canRead(task);
};

export default function Field(props: {
    finder: Finder;
    /** 正拖着东西停在页面上 */
    dropping: boolean;
    onChoose(): void;
}) {
    let input!: HTMLInputElement;
    let list: HTMLUListElement | undefined;
    const [focused, setFocused] = createSignal(false);
    const open = () => focused() && props.finder.hits().length > 0;

    const pick = (hit: Hit) => {
        take([hit.arxivId]);
        props.finder.clear();
    };
    const onKeyDown = (e: KeyboardEvent) => {
        if (composing(e)) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            if (!open()) return;
            e.preventDefault();
            props.finder.step(e.key === "ArrowDown" ? 1 : -1);
            list?.children[props.finder.active()]?.scrollIntoView({
                block: "nearest",
            });
        } else if (e.key === "Enter" && !(e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            // 还在查的时候，眼前是上一次的结果，不能拿来用
            if (props.finder.busy()) return;
            const hit = props.finder.hits()[props.finder.active()];
            if (hit) pick(hit);
            else props.finder.explain();
        } else if (e.key === "Escape") {
            if (!props.finder.text() && !stage.items.length) return;
            e.preventDefault();
            if (props.finder.text()) props.finder.clear();
            else addMore(false);
        }
    };
    onMount(() => input.focus({ preventScroll: true }));

    return (
        <div class="home-find">
            <div class="home-field">
                <Show
                    when={props.finder.busy()}
                    fallback={<Icon name="link" size={16} />}
                >
                    <i
                        class="home-spin"
                        role="status"
                        aria-label={s.searching}
                    />
                </Show>
                <input
                    ref={(el) => (input = el)}
                    type="text"
                    role="combobox"
                    aria-label={s.field}
                    aria-autocomplete="list"
                    aria-expanded={open()}
                    aria-controls="home-hits"
                    aria-describedby="home-hint"
                    aria-activedescendant={
                        open() ? `home-hit-${props.finder.active()}` : undefined
                    }
                    placeholder={s.placeholder}
                    autocapitalize="off"
                    autocomplete="off"
                    spellcheck={false}
                    value={props.finder.text()}
                    disabled={!!stage.sending}
                    onInput={(e) => {
                        say("");
                        props.finder.feed(e.currentTarget.value);
                    }}
                    onKeyDown={onKeyDown}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                />
                <Show when={props.finder.text()}>
                    <button
                        type="button"
                        aria-label={s.clear}
                        onClick={() => {
                            props.finder.clear();
                            input.focus();
                        }}
                    >
                        <Icon name="close" size={11} weight="bold" />
                    </button>
                </Show>
            </div>
            <Show when={open()}>
                <ul
                    ref={(el) => (list = el)}
                    id="home-hits"
                    class="home-hits"
                    role="listbox"
                    aria-label={s.results}
                    aria-busy={props.finder.busy()}
                    // 按下时焦点留在输入框，列表才不会先收起来
                    onMouseDown={(e) => e.preventDefault()}
                >
                    <For each={props.finder.hits()}>
                        {(hit, index) => (
                            <li
                                id={`home-hit-${index()}`}
                                role="option"
                                aria-selected={
                                    index() === props.finder.active()
                                }
                                onPointerMove={() =>
                                    props.finder.setActive(index())
                                }
                                onClick={() =>
                                    !props.finder.busy() && pick(hit)
                                }
                            >
                                <span lang="en">
                                    <MathText
                                        text={
                                            hit.face?.title ??
                                            s.arxiv(hit.arxivId)
                                        }
                                    />
                                </span>
                                <small>{lineOf(hit)}</small>
                                <Show when={isDone(hit.arxivId)}>
                                    <em>{s.translated}</em>
                                </Show>
                            </li>
                        )}
                    </For>
                </ul>
            </Show>
            <p id="home-hint" class="home-hint" role="status">
                <Show
                    when={
                        props.dropping
                            ? s.release
                            : props.finder.hint() || stage.notice
                    }
                    fallback={
                        <>
                            {s.orFiles}{" "}
                            <button
                                type="button"
                                class="ui-link"
                                onClick={() => props.onChoose()}
                            >
                                {s.choose}
                            </button>
                        </>
                    }
                >
                    {(text) => <b>{text()}</b>}
                </Show>
            </p>
        </div>
    );
}
