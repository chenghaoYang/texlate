// 写了一半的追问：字，以及指着图上的哪一项。每篇各一份，收起再打开都还在。

import { createSignal } from "solid-js";
import type { Picked } from "../blocks/BlockView";
import { s } from "../explore/ask/strings";

function createDraft() {
    const [text, setText] = createSignal("");
    const [item, setItem] = createSignal<Picked>();
    return {
        text,
        setText,
        item,
        setItem,
        /** 送出去的问题：指着图上的一项时，把它说清楚 */
        question(): string {
            const words = text().trim();
            const at = item();
            return words && at
                ? s.aboutAsk(s.about(at.title, at.name, at.value), words)
                : words;
        },
    };
}

export type Draft = ReturnType<typeof createDraft>;

const drafts = new Map<string, Draft>();

export function draftOf(id: string): Draft {
    const draft = drafts.get(id) ?? createDraft();
    drafts.set(id, draft);
    return draft;
}
