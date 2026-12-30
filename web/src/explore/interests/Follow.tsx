// 加一个方向：写下名字回车就加，也可以从大方向和它们的话题里挑。

import { createMemo, createSignal, For, Show } from "solid-js";
import { composing } from "../../ui/keys";
import Popover from "../../ui/Popover";
import Title from "../../ui/Title";
import { AREAS } from "./areas";
import { alike, directionCalled } from "./directions";
import { s } from "./strings";

interface Offer {
    name: string;
    /** 大方向写它管到哪里，话题写它属于哪个大方向 */
    note: string;
}

const EVERY: readonly Offer[] = [
    ...AREAS.map(({ name, topics }) => ({ name, note: s.topics(topics) })),
    ...AREAS.flatMap(({ name, topics }) =>
        topics.map((topic) => ({ name: topic, note: name })),
    ),
];

/** 什么都没写时给大方向；写了就给名字里有这几个字的。已经在关注的不再给 */
export function offersFor(text: string): Offer[] {
    const wanted = text.trim().toLowerCase();
    const list = wanted
        ? EVERY.filter(({ name }) => name.toLowerCase().includes(wanted))
        : EVERY.slice(0, AREAS.length);
    return list.filter(({ name }) => !directionCalled(name));
}

export default function Follow(props: {
    /** 贴着谁弹出；没有时是关着的 */
    at: HTMLElement | undefined;
    onClose(): void;
    /** byKey 说明是回车加的，不是点的 */
    onPick(name: string, byKey: boolean): void;
}) {
    const [text, setText] = createSignal("");
    const [active, setActive] = createSignal(-1);
    const own = () => text().trim();
    /** 词表里有的在前，它们查得到论文；最后才是照写的字加 */
    const rows = createMemo(() => {
        const found = offersFor(text());
        const exact = found.some(({ name }) => alike(name, own()));
        return own() && !exact
            ? [...found, { name: own(), note: "", own: true }]
            : found;
    });
    /** 写了字以后回车就加第一个；没写时要先往下挑 */
    const at = () =>
        Math.min(own() ? Math.max(0, active()) : active(), rows().length - 1);
    const close = () => {
        setText("");
        setActive(-1);
        props.onClose();
    };
    const pick = (name: string | undefined, byKey: boolean) => {
        if (!name) return;
        close();
        props.onPick(name, byKey);
    };
    const press = (e: KeyboardEvent) => {
        if (composing(e)) return;
        if (e.key === "Enter") pick(rows()[at()]?.name, true);
        else if (e.key === "ArrowDown")
            setActive(Math.min(at() + 1, rows().length - 1));
        else if (e.key === "ArrowUp") setActive(Math.max(at() - 1, 0));
        else return;
        e.preventDefault();
        document
            .getElementById(`follow-${at()}`)
            ?.scrollIntoView({ block: "nearest" });
    };
    return (
        <Popover
            open={!!props.at}
            anchor={() => props.at}
            onClose={close}
            label={s.add}
            class="follow"
        >
            <input
                ref={(el) => queueMicrotask(() => el.focus())}
                role="combobox"
                aria-label={s.add}
                aria-expanded="true"
                aria-controls="follow-list"
                aria-activedescendant={at() < 0 ? undefined : `follow-${at()}`}
                aria-autocomplete="list"
                placeholder={s.addHint}
                maxLength={60}
                autocomplete="off"
                spellcheck={false}
                value={text()}
                onInput={(e) => {
                    setText(e.currentTarget.value);
                    setActive(-1);
                }}
                onKeyDown={press}
            />
            <div id="follow-list" role="listbox" aria-label={s.add}>
                <For each={rows()}>
                    {(row, i) => (
                        <div
                            id={`follow-${i()}`}
                            role="option"
                            aria-selected={i() === at()}
                            onPointerMove={() => setActive(i())}
                            onClick={() => pick(row.name, false)}
                        >
                            <b>
                                <Title
                                    text={
                                        "own" in row
                                            ? s.addOwn(row.name)
                                            : row.name
                                    }
                                />
                            </b>
                            <Show when={row.note}>
                                <span>{row.note}</span>
                            </Show>
                        </div>
                    )}
                </For>
            </div>
        </Popover>
    );
}
