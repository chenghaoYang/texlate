// 新建分组的小面板：名字和颜色，回车就建好。带着论文来的，建好后直接收入。

import { createEffect, createSignal, For, on, Show } from "solid-js";
import type { Hue } from "../api/client";
import { composing } from "../ui/keys";
import Popover from "../ui/Popover";
import { closeDraft, createGroup, draft, nextHue } from "./filing";
import { HUES, paperOf } from "./shelf";
import { s } from "./strings";

/** 给几篇论文起个名字：系统建议过的分组名，或它们共有的关键词 */
function guess(papers: readonly string[]): string {
    const known = papers.flatMap((id) => paperOf(id) ?? []);
    const offered = known.find(
        (paper) => paper.suggestion && !paper.suggestion.group_id,
    )?.suggestion?.name;
    if (offered || known.length < 2) return offered ?? "";
    return (
        known[0].keywords.find((word) =>
            known.every((paper) => paper.keywords.includes(word)),
        ) ?? ""
    );
}

const visible = (el: Element | null | undefined): el is Element =>
    !!el?.isConnected &&
    (el.checkVisibility?.({ visibilityProperty: true }) ?? true);

export default function GroupEditor(props: { home(): Element | undefined }) {
    let input!: HTMLInputElement;
    const [name, setName] = createSignal("");
    const [hue, setHue] = createSignal<Hue>(HUES[0]);
    createEffect(
        on(draft, (now) => {
            if (!now) return;
            setName(guess(now.papers));
            setHue(nextHue());
            queueMicrotask(() => {
                input?.focus();
                input?.select();
            });
        }),
    );
    /** 触发它的地方还看得见就贴着它，否则贴着侧栏的加号，侧栏收起时贴着页头 */
    const anchor = () =>
        [draft()?.at, props.home()].find(visible) ??
        document.querySelector(".ui-bar") ??
        document.body;
    const create = () => {
        const text = name().trim();
        const papers = draft()?.papers ?? [];
        if (!text) return;
        closeDraft();
        void createGroup(text, papers, hue());
    };
    return (
        <Popover
            open={!!draft()}
            onClose={closeDraft}
            anchor={anchor}
            side={draft()?.at === props.home() ? "right" : "bottom"}
            label={s.newGroup}
            class="side-editor"
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    create();
                }}
            >
                <label class="side-editor-name">
                    <i class="hued" style={{ "--hue": hue() }} />
                    <input
                        ref={(el) => (input = el)}
                        aria-label={s.newGroupName}
                        placeholder={s.newGroupName}
                        maxLength={80}
                        autocomplete="off"
                        value={name()}
                        onInput={(e) => setName(e.currentTarget.value)}
                        onKeyDown={(e) => {
                            // 组字时的 Esc 是取消候选词，交给根上统一拦下
                            if (!composing(e)) e.stopPropagation();
                        }}
                    />
                </label>
                <fieldset class="side-hues" aria-label={s.color}>
                    <For each={HUES}>
                        {(value) => (
                            <label class="hued" style={{ "--hue": value }}>
                                <input
                                    type="radio"
                                    name="hue"
                                    checked={hue() === value}
                                    aria-label={s.hues[value]}
                                    onChange={() => setHue(value)}
                                />
                            </label>
                        )}
                    </For>
                </fieldset>
                <div class="side-editor-foot">
                    <Show when={draft()?.papers.length}>
                        {(count) => <span>{s.taking(count())}</span>}
                    </Show>
                    <button
                        type="submit"
                        class="ui-pill solid"
                        disabled={!name().trim()}
                    >
                        {s.create}
                    </button>
                </div>
            </form>
        </Popover>
    );
}
