// 搜索：边打边在地图上点亮命中的论文，方向也能搜到；↩ 飞过去。

import {
    createEffect,
    createMemo,
    createSignal,
    createUniqueId,
    For,
    on,
    Show,
} from "solid-js";
import Icon from "../../components/Icon";
import { searchText, searchWords } from "../../library";
import { composing } from "../../ui/keys";
import Title from "../../ui/Title";
import type { Chart } from "./chart";
import type { Choice, Model } from "./model";
import { beneath, Mark, Swatch } from "./parts";
import { s } from "./strings";

/** 列出最前面的几条，其余看地图 */
const SHOWN = 8;

export default function Finder(props: {
    chart: Chart;
    model: Model;
    /** 交出聚焦输入框的办法 */
    ref(focus: () => void): void;
    onPick(choice: Choice): void;
    /** 不找了，焦点还给地图 */
    onLeave(): void;
}) {
    const { model } = props;
    const id = createUniqueId();
    const [at, setAt] = createSignal(0);
    const [open, setOpen] = createSignal(false);

    const options = createMemo((): Choice[] => {
        const found = model.matches();
        if (!found) return [];
        const words = searchWords(model.query());
        const isles = props.chart.isles.filter((isle) => {
            const text = searchText([isle.name, ...isle.keywords].join(" "));
            return words.every((word) => text.includes(word));
        });
        return [
            ...isles.map((isle): Choice => ({ kind: "isle", isle })),
            ...found.map((paper): Choice => ({
                kind: "papers",
                papers: [paper],
            })),
        ].slice(0, SHOWN);
    });
    const listing = createMemo(() => open() && !!model.matches());
    // 走到过的那一篇在地图上亮着；候选收起时放下它
    createEffect(
        on(listing, (now) => now || model.setHover(undefined), { defer: true }),
    );

    const type = (text: string) => {
        model.setQuery(text);
        setAt(0);
        setOpen(true);
    };
    const pick = (choice: Choice | undefined) => {
        if (!choice) return;
        type("");
        props.onPick(choice);
        props.onLeave();
    };
    const move = (to: number) => {
        const count = options().length;
        if (!count) return;
        setAt((to + count) % count);
        const next = options()[at()];
        model.setHover(next.kind === "papers" ? next.papers[0] : undefined);
    };
    const onKeyDown = (e: KeyboardEvent) => {
        // 输入法还在组字
        if (composing(e)) return;
        if (e.key === "ArrowDown") move(at() + 1);
        else if (e.key === "ArrowUp") move(at() - 1);
        else if (e.key === "Enter") pick(options()[at()]);
        else if (e.key === "Escape" && model.query()) type("");
        else if (e.key === "Escape") props.onLeave();
        else return;
        e.preventDefault();
        e.stopPropagation();
    };

    return (
        <div class="atlas-finder">
            <label class="ui-glass">
                <Icon name="search" size={15} />
                <input
                    ref={(el) => props.ref(() => el.focus())}
                    type="text"
                    role="combobox"
                    aria-expanded={listing()}
                    aria-controls={id}
                    aria-autocomplete="list"
                    aria-activedescendant={
                        listing() && options().length
                            ? `${id}-${at()}`
                            : undefined
                    }
                    aria-label={s.search}
                    placeholder={s.search}
                    title={s.searchHint}
                    autocomplete="off"
                    spellcheck={false}
                    value={model.query()}
                    onInput={(e) => type(e.currentTarget.value)}
                    onFocus={() => setOpen(true)}
                    onBlur={() => setOpen(false)}
                    onKeyDown={onKeyDown}
                />
                <Show when={model.query()} fallback={<kbd>/</kbd>}>
                    <button
                        type="button"
                        class="ui-icon"
                        aria-label={s.clear}
                        onClick={() => type("")}
                    >
                        <Icon name="close" size={12} />
                    </button>
                </Show>
            </label>
            <Show when={listing()}>
                <div class="atlas-found ui-glass">
                    <ul id={id} role="listbox" aria-label={s.search}>
                        <For each={options()}>
                            {(choice, i) => (
                                <li
                                    id={`${id}-${i()}`}
                                    role="option"
                                    aria-selected={at() === i()}
                                    // 不让输入框失去焦点，点击才来得及生效
                                    onPointerDown={(e) => e.preventDefault()}
                                    onPointerEnter={() => move(i())}
                                    onClick={() => pick(choice)}
                                >
                                    {choice.kind === "isle" ? (
                                        <>
                                            <Swatch hue={choice.isle.hue} />
                                            <span>
                                                <b>{choice.isle.name}</b>
                                                <small>
                                                    {s.count(
                                                        choice.isle.papers
                                                            .length,
                                                    )}
                                                </small>
                                            </span>
                                        </>
                                    ) : choice.kind === "papers" ? (
                                        <>
                                            <Mark
                                                kind={choice.papers[0].kind}
                                                hue={
                                                    props.chart.isles[
                                                        choice.papers[0].isle
                                                    ].hue
                                                }
                                            />
                                            <span>
                                                <b>
                                                    <Title
                                                        text={
                                                            choice.papers[0]
                                                                .title
                                                        }
                                                    />
                                                </b>
                                                <small>
                                                    {beneath(choice.papers[0])}
                                                </small>
                                            </span>
                                        </>
                                    ) : null}
                                </li>
                            )}
                        </For>
                    </ul>
                    <p role="status">{s.found(model.matches()?.length ?? 0)}</p>
                </div>
            </Show>
        </div>
    );
}
