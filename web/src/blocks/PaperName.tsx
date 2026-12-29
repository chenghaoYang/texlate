// 文字里的论文：单击打开，空格速览。

import type { JSX } from "solid-js";
import type { PaperCard } from "../api/client";
import { openPaper, peekPaper } from "../explore/papers";
import { shortName } from "./context";

export default function PaperName(props: {
    paper: PaperCard;
    /** 换一种写法，缺省时是论文的短名 */
    children?: JSX.Element;
}) {
    return (
        <button
            type="button"
            class="bk-paper-link"
            onClick={(e) => openPaper(props.paper, e.currentTarget)}
            onKeyDown={(e) => {
                if (e.key !== " ") return;
                e.preventDefault();
                peekPaper(props.paper, e.currentTarget);
            }}
        >
            {props.children ?? shortName(props.paper)}
        </button>
    );
}
