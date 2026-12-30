// 问过的：首页列最近几条，工具栏的弹出框里是全部，可以搜。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { AskSummary } from "../../api/client";
import Icon from "../../components/Icon";
import Link from "../../components/Link";
import { isLive } from "../../insight/reading";
import { searchText, searchWords } from "../../library";
import { ago } from "../../library/when";
import Popover from "../../ui/Popover";
import { composing } from "../../ui/keys";
import { contextMenu } from "../../ui/menu";
import { Pulse } from "./Process";
import type { Session } from "./session";
import { s } from "./strings";

/** 存档读不出来：没有标题，也删不掉，打开能看到原因 */
const isUnreadable = ({ status }: AskSummary) => status === "unreadable";

export function Threads(props: {
    session: Session;
    threads: readonly AskSummary[];
    onOpen?: () => void;
}) {
    return (
        <ul class="ask-threads">
            <For each={props.threads}>
                {(thread) => (
                    <li>
                        <Link
                            to={{ page: "ask", thread: thread.id }}
                            aria-current={
                                thread.id === props.session.id()
                                    ? "page"
                                    : undefined
                            }
                            onNavigate={() => props.onOpen?.()}
                            onContextMenu={(e: MouseEvent) =>
                                contextMenu(() => [
                                    {
                                        label: s.remove,
                                        icon: "trash",
                                        danger: true,
                                        disabled: isUnreadable(thread),
                                        run: () =>
                                            void props.session.remove(thread),
                                    },
                                ])(e)
                            }
                        >
                            <span
                                classList={{ unreadable: isUnreadable(thread) }}
                            >
                                {isUnreadable(thread)
                                    ? s.unreadable
                                    : thread.title}
                            </span>
                            <small>
                                <Show
                                    when={isLive(thread)}
                                    fallback={[
                                        thread.status === "error"
                                            ? s.unfinished
                                            : s.turns(thread.turns),
                                        ago(thread.updated_at),
                                    ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                >
                                    <Pulse />
                                    {s.answering}
                                </Show>
                            </small>
                        </Link>
                    </li>
                )}
            </For>
        </ul>
    );
}

/** 一次也没读到问过的内容。不能说成没有问过 */
export function Unlisted(props: { session: Session }) {
    return (
        <Show when={props.session.list.error()}>
            <p class="ask-aside">
                {s.loadFailed}{" "}
                <button
                    type="button"
                    class="ui-link"
                    onClick={() => void props.session.list.refresh()}
                >
                    {s.retry}
                </button>
            </p>
        </Show>
    );
}

export default function History(props: {
    session: Session;
    open: boolean;
    anchor: () => Element | undefined;
    onClose(): void;
}) {
    const [query, setQuery] = createSignal("");
    const all = () => props.session.threads() ?? [];
    const hits = createMemo(() => {
        const words = searchWords(query());
        return all().filter(({ title }) => {
            const text = searchText(title);
            return words.every((word) => text.includes(word));
        });
    });
    return (
        <Popover
            open={props.open}
            onClose={() => {
                setQuery("");
                props.onClose();
            }}
            anchor={props.anchor}
            label={s.history}
            class="ask-history"
        >
            <label>
                <Icon name="search" size={14} />
                <input
                    ref={(el) => queueMicrotask(() => el.focus())}
                    type="text"
                    role="searchbox"
                    autocomplete="off"
                    spellcheck={false}
                    placeholder={s.find}
                    aria-label={s.find}
                    value={query()}
                    onInput={(e) =>
                        e.isComposing || setQuery(e.currentTarget.value)
                    }
                    onCompositionEnd={(e) => setQuery(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (composing(e) || e.key !== "Escape" || !query())
                            return;
                        // 先清掉搜的字，再按一次才关上
                        e.preventDefault();
                        e.stopPropagation();
                        setQuery("");
                    }}
                />
            </label>
            <Show
                when={props.session.list.data()}
                fallback={<Unlisted session={props.session} />}
            >
                <Show
                    when={hits().length}
                    fallback={
                        <p>
                            {query().trim()
                                ? s.noMatch(query().trim())
                                : s.nothing}
                        </p>
                    }
                >
                    <Threads
                        session={props.session}
                        threads={hits()}
                        onOpen={props.onClose}
                    />
                </Show>
            </Show>
        </Popover>
    );
}
