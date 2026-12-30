// 复制译文、原文和双语对照时，译块 → 它所在的整段。有重排稿就用重排稿的写法；没有的，
// 照着左右两栏里排好的抄；PDF 里没有这样一段，就用对照文件里的。

import { createEffect, createMemo, on } from "solid-js";
import type { DualChunk } from "../../api/client";
import { unmaskText } from "../cite/usagesIndex";
import type { Passage } from "../cmd/commands";
import type { PaneSide } from "../cmd/hitContext";
import { textOf } from "../cmd/plainText";
import { quoted } from "../reading/dom";
import type { ReaderStore } from "./readerStore";

type Reader = typeof import("../reading/passage").passagesIn;

export function createPassages(
    store: Pick<ReaderStore, "dual" | "seqOf" | "bodyOf" | "reflow">,
) {
    /** 译块编号，或者译块自己的名字 → 对照文件里的那一行 */
    const rows = createMemo(() => {
        const found = new Map<string, DualChunk>();
        for (const row of store.dual()?.chunks ?? []) {
            found.set(String(row.seq), row);
            if (row.chunk_id) found.set(row.chunk_id, row);
        }
        return found;
    });

    // 排版的代码连同 KaTeX 在另一个包里，重排稿到了再取。剪贴板只在按下的那一刻能写，不能到时候现取
    let reflowed: Reader | undefined;
    createEffect(
        on(
            () => !!store.reflow.doc(),
            (here) => {
                if (!here || reflowed) return;
                import("../reading/passage").then(
                    (loaded) => (reflowed = loaded.passagesIn),
                    () => {},
                );
            },
        ),
    );

    const boxOf = (key: string, lang: PaneSide) =>
        store
            .bodyOf(lang === "en" ? "original" : "translated")
            ?.querySelector(`[data-chunk=${quoted(key)}]`);
    const plain = (key: string, lang: PaneSide): string => {
        const box = boxOf(key, lang);
        if (box) return textOf(box);
        const row = rows().get(key);
        return unmaskText(row?.[lang] ?? "", row?.ph ?? {});
    };

    return {
        rowOf: (key: string): DualChunk | undefined => rows().get(key),
        /** 这一段有没有这种语言的文字 */
        has: (key: string, lang: PaneSide): boolean => {
            const row = rows().get(key);
            const text = row ? row[lang] : boxOf(key, lang)?.textContent;
            return !!text?.trim();
        },
        /** 这几个译块所在的整段，按先后，同一段只出现一次 */
        read: (keys: readonly string[]): Passage[] => {
            const doc = store.reflow.doc();
            const seqOf = (key: string) =>
                store.seqOf().get(key) ?? Number(key);
            const found = doc && reflowed?.(doc, keys.map(seqOf));
            return [
                ...new Set(
                    keys.map(
                        (key) =>
                            found?.get(seqOf(key)) ?? {
                                en: plain(key, "en"),
                                zh: plain(key, "zh"),
                            },
                    ),
                ),
            ];
        },
    };
}
