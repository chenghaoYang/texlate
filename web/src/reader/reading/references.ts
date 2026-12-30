// 参考文献：几十上百条挡在正文和附录之间，先收起来；点引文或查找命中时再展开。

import type { DocReference } from "../../api/client";
import { extractRefIds, type BibEntry } from "../cite/citations";
import { bothNames, el } from "./dom";
import { fill, plain, type Tables } from "./inline";

const NAMES = { zh: "参考文献", en: "References" };

export function referenceList(tables: Tables): HTMLElement {
    const title = bothNames("span", "", NAMES);
    const count = el("span", "read-count", String(tables.references.size));
    const list = el("ol", "read-notes");
    for (const ref of tables.references.values()) {
        const line = el(
            "li",
            "",
            el("span", "read-mark", `[${ref.number}]`),
            fill(el("div"), ref.text, "en", tables),
        );
        line.dataset.bibKey = ref.key;
        list.append(line);
    }
    return el(
        "details",
        "read-references",
        el("summary", "read-h", title, count),
        list,
    );
}

/** 悬停卡、引文清单与「翻译这篇」用的条目 */
export function bibEntry(ref: DocReference): BibEntry {
    const text = plain(ref.text);
    return {
        key: ref.key,
        order: ref.number,
        label: `[${ref.number}]`,
        text,
        ...extractRefIds(text),
    };
}
