// 输入框里的字是什么：链接、编号，还是要查的题目。认得出的列成几行，认不出的说明怎么办。

import { createSignal, onCleanup } from "solid-js";
import type { DiscoverHit } from "../api/client";
import { findArxivIds, parseArxivId } from "../arxivId";
import { createDebouncedAxSearch } from "../arxivSearch";
import { faceOfArxiv, lookUp, type Face } from "./face";
import { s } from "./strings";

/** 查到的一篇；face 为空是还没问到，missing 是问了没有。编号本身都可以用 */
export interface Hit {
    arxivId: string;
    face?: Pick<Face, "title" | "authors" | "published">;
    missing?: true;
}

/** 编号里带着投稿年月，如 2612.35428 是 2026-12 */
export const monthOf = (arxivId: string): string => {
    const id = /^(\d{2})(\d{2})\./.exec(arxivId);
    return id ? `20${id[1]}-${id[2]}` : "";
};

const fromSearch = ({ paperId, title }: DiscoverHit): Hit[] => {
    const arxivId = parseArxivId(paperId ?? "");
    return arxivId
        ? [
              {
                  arxivId,
                  face: {
                      title: title ?? "",
                      authors: [],
                      published: monthOf(arxivId),
                  },
              },
          ]
        : [];
};

const LINK = /^(?:https?:\/\/|www\.)|^[\w-]+(?:\.[\w-]+)+\//i;
/** 还没打完或打错了的编号 */
const LIKE_ID = /^(?:arxiv\s*:?\s*)?\d{4}\.\d*(?:v\d*)?$|arxiv\.org/i;
const HAN = /\p{Script=Han}/u;
/** 按题目查至少要这么多个字母 */
const LETTERS = 3;
const letters = (text: string): number =>
    text.match(/\p{Script=Latin}/gu)?.length ?? 0;

/** 须在组件内调用 */
export function createFinder() {
    const [text, setText] = createSignal("");
    const [hits, setHits] = createSignal<Hit[]>([]);
    const [active, setActive] = createSignal(0);
    const [hint, setHint] = createSignal("");
    const [busy, setBusy] = createSignal(false);
    let turn = 0;
    let timer = 0;

    const answer = (found: Hit[], why = "") => {
        setHits(found);
        setActive(0);
        setHint(why);
        setBusy(false);
    };
    const search = createDebouncedAxSearch({
        onClear: () => answer([]),
        onResult: (found) => {
            const usable = found.flatMap(fromSearch);
            answer(usable, usable.length ? "" : s.noHits);
        },
        onError: () => answer([], s.searchFailed),
    });
    onCleanup(() => {
        turn++;
        window.clearTimeout(timer);
        search.cancel();
    });

    /** 编号先列出来，停下不打了再去问题目 */
    const identify = (ids: string[]) => {
        const mine = turn;
        const learn = (hit: Hit) => {
            if (mine !== turn) return;
            setHits((list) =>
                list.map((old) => (old.arxivId === hit.arxivId ? hit : old)),
            );
        };
        answer(ids.map((arxivId) => ({ arxivId })));
        timer = window.setTimeout(() => {
            for (const arxivId of ids)
                void lookUp(arxivId).then((paper) =>
                    learn(
                        paper
                            ? { arxivId, face: faceOfArxiv(paper) }
                            : { arxivId, missing: true },
                    ),
                );
        }, 250);
    };

    const feed = (value: string) => {
        turn++;
        window.clearTimeout(timer);
        search.cancel();
        setText(value);
        const query = value.trim();
        const ids = findArxivIds(query);
        if (ids.length) return identify(ids);
        if (LIKE_ID.test(query)) return answer([]);
        if (LINK.test(query)) return answer([], s.notArxiv);
        if (letters(query) < LETTERS)
            return answer([], HAN.test(query) ? s.needEnglish : "");
        setHint("");
        setBusy(true);
        search.feed(query);
    };

    /** 按下回车却没有可选的一行：说明这些字为什么不行 */
    const explain = () => {
        if (!hits().length && LIKE_ID.test(text().trim())) setHint(s.badId);
    };
    const step = (by: 1 | -1) =>
        setActive((at) => (at + by + hits().length) % (hits().length || 1));

    return {
        text,
        hits,
        active,
        setActive,
        hint,
        busy,
        feed,
        explain,
        step,
        clear: () => feed(""),
    };
}
export type Finder = ReturnType<typeof createFinder>;
