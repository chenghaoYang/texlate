// 接住拖来的论文。整页都能放，拖进来时提问框亮起来。

import { createSignal, onCleanup } from "solid-js";
import type { PaperCard } from "../../api/client";
import { carriesPapers, droppedPapers } from "../papers";
import { cardsOf } from "./library";

/** 拖着论文时 dragover 一直在来，断了这么久就是离开了 */
const LEFT_MS = 160;

/** 须在组件内调用；known 是手边已有名片的论文 */
export function createDrop(
    known: () => PaperCard[],
    take: (papers: PaperCard[]) => void,
) {
    const [over, setOver] = createSignal(false);
    let left: number | undefined;
    onCleanup(() => clearTimeout(left));
    const accept = (e: DragEvent) => {
        if (!carriesPapers(e)) return;
        e.preventDefault();
        e.dataTransfer!.dropEffect = "copy";
        setOver(true);
        clearTimeout(left);
        left = window.setTimeout(() => setOver(false), LEFT_MS);
    };
    const drop = (e: DragEvent) => {
        if (!carriesPapers(e)) return;
        e.preventDefault();
        clearTimeout(left);
        setOver(false);
        void cardsOf(droppedPapers(e), known()).then(take);
    };
    return { over, accept, drop };
}
