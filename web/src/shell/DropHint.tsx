// DropHint —— 文件拖到窗口任何地方都能翻译。页面自己接住的拖放（如翻译页的
// 投放区）不管，其余的在这里提示并接下。

import { createSignal, onCleanup, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { dragged, handFiles, setDragged } from "./inbox";
import { sh } from "./strings";

/** 拖着文件停在窗口上时 dragover 一直在来，断了就是离开了 */
const LEFT_MS = 160;

export default function DropHint() {
    /** 有文件停在上面时，浏览器说有几个；不肯说时是 0 */
    const [count, setCount] = createSignal<number>();
    /** 这次拖的是页面里的东西。拖一张图片时，浏览器也会说带着文件 */
    let own = false;
    let left: number | undefined;
    const clear = () => {
        window.clearTimeout(left);
        setCount(undefined);
        setDragged(undefined);
    };
    const refused = () => dragged()?.usable === 0;
    const words = () => {
        const told = dragged();
        if (!told) return sh.dropFiles(count() ?? 0);
        if (refused()) return sh.dropNone;
        return told.usable < told.files
            ? sh.dropSome(told.usable)
            : sh.dropFiles(told.files);
    };

    onMount(() => {
        /** 页面没有接住的文件；拖论文、拖文字时没有文件 */
        const unclaimed = (e: DragEvent) =>
            !own &&
            !e.defaultPrevented &&
            !!e.dataTransfer?.types.includes("Files") &&
            !document.querySelector("dialog[open]");
        const over = (e: DragEvent) => {
            window.clearTimeout(left);
            left = window.setTimeout(clear, LEFT_MS);
            if (!unclaimed(e)) {
                setCount(undefined);
                return;
            }
            e.preventDefault();
            e.dataTransfer!.dropEffect = refused() ? "none" : "copy";
            setCount(e.dataTransfer!.items.length);
        };
        const drop = (e: DragEvent) => {
            const take = unclaimed(e);
            clear();
            if (!take) return;
            e.preventDefault();
            handFiles([...e.dataTransfer!.files]);
        };
        const on = <K extends keyof WindowEventMap>(
            type: K,
            run: (e: WindowEventMap[K]) => void,
        ) => {
            window.addEventListener(type, run);
            onCleanup(() => window.removeEventListener(type, run));
        };
        on("dragenter", over);
        on("dragover", over);
        on("drop", drop);
        on("dragstart", () => (own = true));
        on("dragend", () => (own = false));
        // 拖着的条目中途撤下时没有 dragend，下一次按下时也算结束
        on("pointerdown", () => (own = false));
        onCleanup(clear);
    });

    return (
        <Show when={count() !== undefined}>
            <div class="shell-drop" classList={{ refused: refused() }}>
                <p class="ui-glass">
                    <Icon name={refused() ? "info" : "translate"} size={18} />
                    {words()}
                </p>
            </div>
        </Show>
    );
}
