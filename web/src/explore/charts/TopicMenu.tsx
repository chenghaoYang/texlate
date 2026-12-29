// 选方向：能搜，能多选，选了马上换榜。收藏的排在最前。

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
import Icon from "../../components/Icon";
import { searchText, searchWords } from "../../library";
import { matches } from "../../ui/commands";
import { composing, keysText } from "../../ui/keys";
import Popover from "../../ui/Popover";
import { choice, choose, toggleTopic } from "./chart";
import { s } from "./strings";
import {
    catalog,
    commonTopics,
    isKept,
    keptTopics,
    loadTopics,
    missing,
    toggleKept,
    topicName,
    type Topic,
} from "./topics";

interface Group {
    title?: string;
    topics: Topic[];
}

const KEEP = "⌘D";
const optionId = (at: number) => `charts-topic-${at}`;

function Picker() {
    let input!: HTMLInputElement;
    let list!: HTMLDivElement;
    const [typed, setTyped] = createSignal("");
    const [at, setAt] = createSignal(0);
    const all: Topic = { value: "", name: s.allTopics, text: "" };
    /** 打开时收藏了哪些就列哪些，点了星标不当场换位置 */
    const first = createMemo((): Group => {
        const { themes } = catalog() ?? {};
        const topics = themes ? untrack(keptTopics) : [];
        return topics.length
            ? { title: s.kept, topics }
            : { title: s.common, topics: commonTopics() };
    });
    const groups = createMemo<Group[]>(() => {
        const words = searchWords(searchText(typed()));
        const { themes = [], fields = [] } = catalog() ?? {};
        const matched = (topics: Topic[]) =>
            topics.filter(({ text }) => words.every((w) => text.includes(w)));
        const found = words.length
            ? [{ topics: [...matched(themes), ...matched(fields)] }]
            : [
                  { topics: [all] },
                  first(),
                  { title: s.themes, topics: themes },
                  { title: s.fields, topics: fields },
              ];
        return found.filter(({ topics }) => topics.length);
    });
    /** 按显示次序数，每组从第几个开始 */
    const starts = createMemo(() => {
        let from = 0;
        return groups().map(
            ({ topics }) => (from += topics.length) - topics.length,
        );
    });
    const flat = createMemo(() => groups().flatMap(({ topics }) => topics));
    /** 光标停在哪个方向上 */
    const target = (): Topic | undefined => flat()[at()];
    /** 能收藏的；「全部方向」不能 */
    const single = () => (target()?.value ? target() : undefined);
    const isOn = ({ value }: Topic) =>
        value ? choice().topics.includes(value) : !choice().topics.length;
    const pick = ({ value }: Topic) =>
        value ? toggleTopic(value) : choose({ topics: [] });
    createEffect(on(typed, () => setAt(0), { defer: true }));
    const move = (to: number) => {
        setAt(Math.max(0, Math.min(flat().length - 1, to)));
        list.querySelector(`#${optionId(at())}`)?.scrollIntoView({
            block: "nearest",
        });
    };
    return (
        <>
            <label class="charts-find">
                <Icon name="search" size={14} />
                <input
                    ref={(el) => {
                        input = el;
                        queueMicrotask(() => input.focus());
                    }}
                    type="text"
                    role="combobox"
                    aria-expanded="true"
                    aria-controls="charts-topics"
                    aria-activedescendant={
                        target() ? optionId(at()) : undefined
                    }
                    aria-label={s.findTopic}
                    placeholder={s.findTopic}
                    spellcheck={false}
                    autocomplete="off"
                    value={typed()}
                    onInput={(e) => setTyped(e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (composing(e)) return;
                        const topic = target();
                        if (e.key === "ArrowDown") move(at() + 1);
                        else if (e.key === "ArrowUp") move(at() - 1);
                        else if (e.key === "Enter" && topic) pick(topic);
                        else if (e.key === "Escape" && typed()) setTyped("");
                        else if (matches(e, KEEP) && single())
                            toggleKept(single()!.value);
                        else return;
                        e.preventDefault();
                        e.stopPropagation();
                    }}
                />
            </label>
            <div
                ref={(el) => (list = el)}
                id="charts-topics"
                class="charts-topics"
                role="listbox"
                aria-multiselectable="true"
                aria-label={s.topics}
            >
                <Show
                    when={!missing()}
                    fallback={
                        <p>
                            {s.topicsFailed}
                            <button
                                type="button"
                                class="ui-link"
                                onClick={() => void loadTopics()}
                            >
                                {s.retry}
                            </button>
                        </p>
                    }
                >
                    <For
                        each={groups()}
                        fallback={
                            <Show when={catalog()}>
                                <p>{s.noTopic}</p>
                            </Show>
                        }
                    >
                        {(group, g) => (
                            <div role="group" aria-label={group.title}>
                                <Show when={group.title}>
                                    <h3>{group.title}</h3>
                                </Show>
                                <For each={group.topics}>
                                    {(topic, i) => {
                                        const index = () => starts()[g()] + i();
                                        return (
                                            <Option
                                                id={optionId(index())}
                                                topic={topic}
                                                on={isOn(topic)}
                                                at={at() === index()}
                                                reach={() => setAt(index())}
                                                pick={() => pick(topic)}
                                            />
                                        );
                                    }}
                                </For>
                            </div>
                        )}
                    </For>
                </Show>
            </div>
            <Show when={single()}>
                {(topic) => (
                    <button
                        type="button"
                        class="charts-keep"
                        onClick={() => toggleKept(topic().value)}
                    >
                        <span>
                            {(isKept(topic().value) ? s.unkeep : s.keep)(
                                topic().name,
                            )}
                        </span>
                        <kbd>{keysText(KEEP)}</kbd>
                    </button>
                )}
            </Show>
        </>
    );
}

function Option(props: {
    id: string;
    topic: Topic;
    on: boolean;
    at: boolean;
    reach(): void;
    pick(): void;
}) {
    return (
        <div
            id={props.id}
            role="option"
            aria-selected={props.on}
            classList={{ at: props.at }}
            onPointerMove={() => props.reach()}
            onClick={() => props.pick()}
        >
            <Show when={props.on} fallback={<i />}>
                <Icon name="check" size={13} />
            </Show>
            <span>{props.topic.name}</span>
            <Show when={props.topic.value}>
                <b
                    classList={{ on: isKept(props.topic.value) }}
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleKept(props.topic.value);
                    }}
                >
                    <Icon
                        name="star"
                        size={13}
                        weight={isKept(props.topic.value) ? "fill" : "bold"}
                    />
                </b>
            </Show>
        </div>
    );
}

export default function TopicMenu(props: { ref(open: () => void): void }) {
    let anchor!: HTMLButtonElement;
    const [open, setOpen] = createSignal(false);
    const label = () => {
        const [first, ...others] = choice().topics;
        if (!first) return s.allTopics;
        const name = topicName(first);
        return others.length ? s.topicsAnd(name, others.length + 1) : name;
    };
    const show = () => {
        void loadTopics();
        setOpen(true);
    };
    onMount(() => props.ref(show));
    return (
        <>
            <button
                ref={(el) => (anchor = el)}
                type="button"
                class="ui-pick"
                aria-haspopup="dialog"
                aria-expanded={open()}
                onClick={show}
            >
                {label()}
                <Icon name="chevronDown" size={11} />
            </button>
            <Popover
                open={open()}
                onClose={() => setOpen(false)}
                anchor={() => anchor}
                label={s.chooseTopics}
                class="charts-picker"
            >
                <Picker />
            </Popover>
        </>
    );
}
