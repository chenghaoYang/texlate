// Listing —— 服务自己给出的模型清单，点一下就加进来。地址或密钥一改，这份清单就作废。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    on,
    onMount,
    Show,
} from "solid-js";
import type { Channel } from "../api/client";
import { Find } from "../settings/form";
import { access, type Draft } from "./draft";
import { listModels, type Listed } from "./providers";
import { s } from "./strings";

/** 一次最多列这么多，再多要靠查找 */
const SHOWN = 60;
/** 一眼看得完的不必查找 */
const SEARCHABLE = 8;

export default function Listing(props: {
    draft: Draft;
    saved?: Channel;
    /** 已经加进来的 */
    taken: ReadonlySet<string>;
    full: boolean;
    onAdd(model: string): void;
    onStale(): void;
}) {
    let list: HTMLUListElement | undefined;
    const [answer, setAnswer] = createSignal<Listed>();
    const [query, setQuery] = createSignal("");

    onMount(async () => {
        const how = access(props.draft, props.saved);
        setAnswer(
            how
                ? await listModels(props.draft, how)
                : {
                      models: [],
                      why:
                          props.draft.keyFrom === "env"
                              ? s.fetchFirst
                              : s.fetchNoKey,
                  },
        );
    });
    createEffect(
        on(
            () => {
                const { base_url, protocol, keyFrom, api_key, key_env } =
                    props.draft;
                return [base_url, protocol, keyFrom, api_key, key_env].join(
                    "\n",
                );
            },
            () => props.onStale(),
            { defer: true },
        ),
    );

    const matches = createMemo(() => {
        const wanted = query().trim().toLowerCase();
        return (answer()?.models ?? []).filter((name) =>
            name.toLowerCase().includes(wanted),
        );
    });
    /** 上下键在“添加”之间走，Tab 一次就离开整张清单 */
    const step = (e: KeyboardEvent) => {
        const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        if (!by && e.key !== "Enter") return;
        const buttons = [
            ...(list?.querySelectorAll<HTMLElement>("button:not(:disabled)") ??
                []),
        ];
        const at = buttons.indexOf(document.activeElement as HTMLElement);
        if (e.key === "Enter" && at >= 0) return;
        // 在查找框里按回车是去看结果，不是存储整张表单
        e.preventDefault();
        buttons.at(Math.min(at + (by || 1), buttons.length - 1))?.focus();
    };

    const Offer = (its: { name: string; at: number }) => {
        const taken = () => props.taken.has(its.name);
        return (
            <li>
                <span>{its.name}</span>
                {/* 加进来以后仍然能停在上面，焦点才不会丢 */}
                <button
                    type="button"
                    class="ui-pill"
                    tabindex={its.at === 0 ? 0 : -1}
                    aria-label={
                        taken() ? s.addedThis(its.name) : s.addThis(its.name)
                    }
                    aria-disabled={taken()}
                    disabled={props.full && !taken()}
                    onClick={() => {
                        if (!taken()) props.onAdd(its.name);
                    }}
                >
                    {taken() ? s.added : s.addShort}
                </button>
            </li>
        );
    };

    return (
        <div class="prov-listing" onKeyDown={step}>
            <Show when={answer()} fallback={<p role="status">{s.fetching}</p>}>
                {(got) => (
                    <Show
                        when={got().models.length}
                        fallback={<p role="status">{got().why}</p>}
                    >
                        <Show when={got().models.length > SEARCHABLE}>
                            <Find
                                label={s.findModel}
                                value={query()}
                                onInput={setQuery}
                            />
                        </Show>
                        <ul ref={(el) => (list = el)}>
                            <For
                                each={matches().slice(0, SHOWN)}
                                fallback={<li>{s.noMatch}</li>}
                            >
                                {(name, i) => <Offer name={name} at={i()} />}
                            </For>
                        </ul>
                        <Show when={matches().length > SHOWN}>
                            <p>{s.moreModels(matches().length - SHOWN)}</p>
                        </Show>
                    </Show>
                )}
            </Show>
        </div>
    );
}
