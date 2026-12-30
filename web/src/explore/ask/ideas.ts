// 首页列出的可以问的问题。没选论文时由整座论文库推出来；选了以后换成围着它们问的，
// 去掉论文又变回来。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
} from "solid-js";
import { api, type AskIdeas, type PaperCard } from "../../api/client";
import { papers } from "./draft";

export interface Idea {
    question: string;
    papers: PaperCard[];
}

const ideasIn = (
    { suggestions, papers }: AskIdeas,
    picked: readonly PaperCard[] = [],
): Idea[] =>
    suggestions.map((idea) => ({
        question: idea.question,
        papers: idea.papers.flatMap(
            (key) =>
                papers[key] ?? picked.find((paper) => paper.key === key) ?? [],
        ),
    }));

/** 须在组件内调用；list 里是由论文库推出来的 */
export function createIdeas(list: () => AskIdeas | undefined) {
    const [near, setNear] = createSignal<Idea[]>();
    createEffect(
        on(papers, (picked) => {
            if (!picked.length) {
                setNear();
                return;
            }
            let left = false;
            onCleanup(() => (left = true));
            // 换一篇时先留着上一篇的，等新的到了再换；取不到就列论文库的
            void api
                .askIdeas(picked.map(({ key }) => key))
                .then(
                    (found) => ideasIn(found, picked),
                    () => [],
                )
                .then((ideas) => {
                    if (!left) setNear(ideas.length ? ideas : undefined);
                });
        }),
    );
    const library = createMemo(() => {
        const all = list();
        return all ? ideasIn(all) : [];
    });
    return {
        library,
        /** 围着选中的论文的；没选论文，或者没有可问的，就没有 */
        near,
    };
}
