// Why —— 条目第二行的推荐理由。有论文支撑时可以点开，列出是哪几篇，附上头一篇里的原话。

import { createSignal, For, Show } from "solid-js";
import type { PaperCard, Reason } from "../api/client";
import Popover from "../ui/Popover";
import Title from "../ui/Title";
import PaperLockup from "./PaperLockup";
import { s } from "./strings";

export default function Why(props: {
    reason: Reason;
    /** 按键查名片；查不到的支撑论文不列 */
    known: Record<string, PaperCard>;
}) {
    let anchor: HTMLButtonElement | undefined;
    let list: HTMLDivElement | undefined;
    const [open, setOpen] = createSignal(false);
    const show = (e: MouseEvent) => {
        setOpen(true);
        // 用键盘打开的，焦点也到列出的论文上
        if (!e.detail) list?.querySelector("button")?.focus();
    };
    const papers = () =>
        props.reason.papers.flatMap((key) => props.known[key] ?? []);
    /** 原话出自理由里的头一篇 */
    const quoteFrom = ({ key }: PaperCard) =>
        key === props.reason.papers[0] && props.reason.quote ? (
            <span class="paper-why-quote">“{props.reason.quote}”</span>
        ) : undefined;
    return (
        <Show
            when={papers().length}
            fallback={<Title text={props.reason.text} />}
        >
            <button
                ref={(el) => (anchor = el)}
                type="button"
                class="paper-why"
                aria-expanded={open()}
                onClick={show}
            >
                <Title text={props.reason.text} />
            </button>
            <Popover
                open={open()}
                onClose={() => setOpen(false)}
                anchor={() => anchor}
                label={props.reason.text}
                class="paper-why-papers"
            >
                <p class="ui-note">{s.support(papers().length)}</p>
                <div ref={(el) => (list = el)}>
                    <For each={papers()}>
                        {(paper) => (
                            <PaperLockup
                                paper={paper}
                                size="s"
                                note={quoteFrom(paper)}
                            />
                        )}
                    </For>
                </div>
            </Popover>
        </Show>
    );
}
