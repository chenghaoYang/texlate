// 没有重排稿可看时的说明。没取到、没排好的能再试一次；没有源码的只能去看对照。

import { Show } from "solid-js";
import { Empty } from "../../ui/controls";
import type { Trouble } from "../state/reflow";
import { rd } from "./strings";

const WORDS: Record<Trouble, { title: string; text: string }> = {
    none: { title: rd.noSource, text: rd.noSourceHint },
    unreachable: { title: rd.unreachable, text: rd.unreachableHint },
    failed: { title: rd.failed, text: rd.failedHint },
};

export default function Stop(props: {
    why: Trouble;
    /** 正在再试 */
    busy: boolean;
    onRetry(): void;
    onPanes(): void;
}) {
    const final = () => props.why === "none";
    return (
        <div class="read-stop" role="status">
            <Empty {...WORDS[props.why]}>
                <Show when={!final()}>
                    <button
                        type="button"
                        class="btn-primary"
                        disabled={props.busy}
                        onClick={() => props.onRetry()}
                    >
                        {rd.again}
                    </button>
                </Show>
                <button
                    type="button"
                    class={final() ? "btn-primary" : "btn-ghost"}
                    onClick={() => props.onPanes()}
                >
                    {rd.toSplit}
                </button>
            </Empty>
        </div>
    );
}
