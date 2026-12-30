// 往翻译页上拖东西：文件，或浏览器里的一个链接。拖论文库里的论文不算。

import { createSignal, onCleanup } from "solid-js";
import { findArxivIds } from "../arxivId";
import { carriesPapers } from "../explore/papers";
import { say, take, takeFiles } from "./stage";
import { s } from "./strings";

/** 拖着东西停在页面上时 dragover 一直在来，断了就是离开了 */
const LEFT_MS = 160;

const usable = (e: DragEvent): boolean => {
    const types = e.dataTransfer?.types ?? [];
    return (
        types.includes("Files") ||
        (types.includes("text/uri-list") && !carriesPapers(e))
    );
};

/** 须在组件内调用。over 与 drop 挂在页面上 */
export function createDrop() {
    const [dropping, setDropping] = createSignal(false);
    let left: number | undefined;
    const clear = () => {
        window.clearTimeout(left);
        setDropping(false);
    };
    onCleanup(clear);
    return {
        dropping,
        over: (e: DragEvent) => {
            if (!usable(e)) return;
            e.preventDefault();
            e.dataTransfer!.dropEffect = "copy";
            setDropping(true);
            window.clearTimeout(left);
            left = window.setTimeout(clear, LEFT_MS);
        },
        drop: (e: DragEvent) => {
            clear();
            if (!usable(e)) return;
            e.preventDefault();
            const { files } = e.dataTransfer!;
            if (files.length) return takeFiles([...files]);
            const link = e.dataTransfer!.getData("text/uri-list");
            const ids = findArxivIds(link);
            if (ids.length) take(ids.map((arxivId) => ({ arxivId })));
            else say(s.notArxiv);
        },
    };
}
