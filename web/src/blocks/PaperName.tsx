// 文字里的论文：单击或回车打开，空格速览。

import { Show } from "solid-js";
import type { PaperCard } from "../api/client";
import { openPaper, peekPaper } from "../explore/papers";
import Title from "../ui/Title";
import { shortName } from "./context";

/** 整个名字外面的书名号不写：下划线已经说明它是一篇论文 */
const bare = (label: string): string =>
    label.replace(/^\s*《([^《》]+)》\s*$/, "$1");

/** 不用 button：它总是自成一块，长名字不能跟着句子换行，WebKit 还会把它量窄一点，
 *  最后一个字单独落到下一行 */
export default function PaperName(props: {
    paper: PaperCard;
    /** 换一种写法，缺省时是论文的短名 */
    label?: string;
}) {
    return (
        <span
            role="link"
            tabindex="0"
            class="bk-paper-link"
            onClick={(e) => openPaper(props.paper, e.currentTarget)}
            onKeyDown={(e) => {
                if (e.key === "Enter") openPaper(props.paper, e.currentTarget);
                else if (e.key === " ") peekPaper(props.paper, e.currentTarget);
                else return;
                e.preventDefault();
            }}
        >
            <Show when={props.label} fallback={shortName(props.paper)}>
                {(label) => <Title text={bare(label())} />}
            </Show>
        </span>
    );
}
