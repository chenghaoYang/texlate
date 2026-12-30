// 高亮的文案。

import { pick } from "../../i18n/pick";

export const h = pick(
    {
        remove: "删除这处批注",
        unsaved: (n: number) =>
            n === 1 ? "这处批注还没存下来" : `有 ${n} 处批注还没存下来`,
        saveAgain: "再存一次",
        saved: "批注都存好了",
        unread: "以前标的批注没取到",
        readAgain: "再取一次",
        lost: (n: number) =>
            `译文换了一版，有 ${n} 处批注找不到原来的字，没有显示`,
    },
    {
        remove: "Delete Highlight",
        unsaved: (n: number) =>
            n === 1
                ? "This highlight isn\u2019t saved yet"
                : `${n} highlights aren\u2019t saved yet`,
        saveAgain: "Save Again",
        saved: "All highlights are saved",
        unread: "Couldn\u2019t load your earlier highlights",
        readAgain: "Try Again",
        lost: (n: number) =>
            `The translation changed. ${n} ${n === 1 ? "highlight" : "highlights"} couldn\u2019t be matched and ${n === 1 ? "is" : "are"} hidden`,
    },
);
