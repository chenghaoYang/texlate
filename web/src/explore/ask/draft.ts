// 写了一半的问题：字、限定的论文、联不联网、指着图上的哪一项。
// 放在模块里，离开再回来都还在。

import { batch, createSignal } from "solid-js";
import type { PaperCard } from "../../api/client";
import type { Picked } from "../../blocks/BlockView";
import { ASK_LIMIT } from "../../library/paperCommands";
import { toast } from "../../stores/toastStore";
import { preference } from "../../theme/preferences";
import { s } from "./strings";

const [text, setText] = createSignal("");
const [papers, setPapers] = createSignal<readonly PaperCard[]>([]);
const [item, setItem] = createSignal<Picked>();
const online = preference("texlate-ask-web", ["on", "off"] as const);

export { item, papers, setItem, setPapers, setText, text };

export const web = (): boolean => online.get() === "on";
export const setWeb = (on: boolean): void => online.set(on ? "on" : "off");

export const isPicked = (paper: PaperCard): boolean =>
    papers().some(({ key }) => key === paper.key);

export function addPapers(more: readonly PaperCard[]): void {
    const next = [...papers(), ...more.filter((paper) => !isPicked(paper))];
    if (next.length > ASK_LIMIT)
        toast.err(s.full(ASK_LIMIT), { key: "ask-scope" });
    setPapers(next.slice(0, ASK_LIMIT));
}

export const dropPaper = (paper: PaperCard): void =>
    void setPapers((list) => list.filter(({ key }) => key !== paper.key));

/** 发出去的问题：指着图上的一项时，把它说清楚 */
export function wording(): string {
    const words = text().trim();
    const at = item();
    return words && at
        ? s.aboutAsk(s.about(at.title, at.name, at.value), words)
        : words;
}

export const clearWords = (): void =>
    batch(() => {
        setText("");
        setItem(undefined);
    });
