// Why —— 条目第二行的推荐理由。有论文支撑时可以点开，列出是哪几篇。

import { createSignal, For, Show } from "solid-js";
import type { PaperCard, Reason } from "../api/client";
import { pick } from "../i18n/pick";
import Popover from "../ui/Popover";
import PaperLockup from "./PaperLockup";

const s = pick(
    { support: (n: number) => (n > 1 ? `依据这 ${n} 篇` : "依据这一篇") },
    { support: (n: number) => (n > 1 ? `Based on these ${n}` : "Based on") },
);

export default function Why(props: {
    reason: Reason;
    /** 按键查名片；查不到的支撑论文不列 */
    known: Record<string, PaperCard>;
}) {
    let anchor: HTMLButtonElement | undefined;
    const [open, setOpen] = createSignal(false);
    const papers = () =>
        props.reason.papers.flatMap((key) => props.known[key] ?? []);
    return (
        <Show when={papers().length} fallback={props.reason.text}>
            <button
                ref={(el) => (anchor = el)}
                type="button"
                class="paper-why"
                aria-expanded={open()}
                onClick={() => setOpen(true)}
            >
                {props.reason.text}
            </button>
            <Popover
                open={open()}
                onClose={() => setOpen(false)}
                anchor={() => anchor}
                label={props.reason.text}
                class="paper-why-papers"
            >
                <p class="ui-note">{s.support(papers().length)}</p>
                <For each={papers()}>
                    {(paper) => <PaperLockup paper={paper} size="s" />}
                </For>
            </Popover>
        </Show>
    );
}
