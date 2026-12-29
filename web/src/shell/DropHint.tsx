// DropHint —— 文件拖到窗口任何地方都能翻译。页面自己接住的拖放（如翻译页的
// 投放区）不管，其余的在这里提示并接下。

import { createSignal, onCleanup, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { handFiles } from "./inbox";
import { sh } from "./strings";

/** 拖着文件停在窗口上时 dragover 一直在来，断了就是离开了 */
const LEFT_MS = 160;

export default function DropHint() {
    const [count, setCount] = createSignal(0);
    let left: number | undefined;
    const clear = () => {
        window.clearTimeout(left);
        setCount(0);
    };

    onMount(() => {
        /** 页面没有接住的文件；拖论文、拖文字时没有文件 */
        const unclaimed = (e: DragEvent) =>
            !e.defaultPrevented &&
            !!e.dataTransfer?.types.includes("Files") &&
            !document.querySelector("dialog[open]");
        const over = (e: DragEvent) => {
            if (!unclaimed(e)) {
                clear();
                return;
            }
            e.preventDefault();
            e.dataTransfer!.dropEffect = "copy";
            setCount(e.dataTransfer!.items.length || 1);
            window.clearTimeout(left);
            left = window.setTimeout(clear, LEFT_MS);
        };
        const drop = (e: DragEvent) => {
            const take = unclaimed(e);
            clear();
            if (!take) return;
            e.preventDefault();
            handFiles([...e.dataTransfer!.files]);
        };
        window.addEventListener("dragenter", over);
        window.addEventListener("dragover", over);
        window.addEventListener("drop", drop);
        onCleanup(() => {
            clear();
            window.removeEventListener("dragenter", over);
            window.removeEventListener("dragover", over);
            window.removeEventListener("drop", drop);
        });
    });

    return (
        <Show when={count()}>
            <div class="shell-drop">
                <p class="ui-glass">
                    <Icon name="translate" size={18} />
                    {sh.dropFiles(count())}
                </p>
            </div>
        </Show>
    );
}
