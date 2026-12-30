// 参考文献的题目、作者和引用数。公开论文打开时整张表查一遍；用户自己上传的文件引用了什么
// 不外传，只在点了「联网查这一条」之后查那一条。服务端按同一条规矩再判断一次。

import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    untrack,
} from "solid-js";
import { api, type RefLookupItem } from "../../api/client";
import { whenIdle } from "../../idle";
import type { BibEntry, RefMeta } from "../cite/citations";

/** 「联网查这一条」这个按钮现在的样子 */
export interface Lookup {
    state: "idle" | "busy" | "none" | "failed";
    run(): void;
}

export type Printed = Pick<BibEntry, "key" | "text" | "arxivId" | "doi">;

/** 印着的一条再长也不过几百字，服务端只要其中的题目 */
const TEXT_CAP = 2000;

const numbered = (entry: Printed) => !!(entry.arxivId || entry.doi);

/** 须在组件内调用 */
export function createCiteMeta(from: {
    taskId(): string;
    /** 有 arXiv 编号的公开论文 */
    published(): boolean;
    entries(): readonly BibEntry[];
}) {
    const [found, setFound] = createSignal<Record<string, RefMeta>>({});
    const [asked, setAsked] = createSignal<Record<string, Lookup["state"]>>({});
    /** 整张表正在查 */
    const [sweeping, setSweeping] = createSignal(false);

    /** 重译一段会换掉整份译文数据，文献表没有变就不用再查一遍 */
    const sig = createMemo(() =>
        from.published()
            ? from
                  .entries()
                  .filter(numbered)
                  .map(({ key, arxivId = "", doi = "" }) =>
                      [key, arxivId, doi].join("\0"),
                  )
                  .sort()
                  .join("\n")
            : "",
    );

    createEffect(() => {
        const wanted = sig();
        const taskId = from.taskId();
        setFound({});
        setAsked({});
        setSweeping(!!wanted);
        if (!wanted) return;
        const refs = untrack(from.entries)
            .filter(numbered)
            .map(({ key, arxivId, doi }) => ({ key, arxivId, doi }));
        const current = () => sig() === wanted && from.taskId() === taskId;
        const sweep = () =>
            void api
                .refsLookup(taskId, refs)
                // eslint-disable-next-line solid/reactivity -- 回来得晚，要按那时的文献表判断还算不算数
                .then(({ meta }) => current() && setFound(meta))
                .catch(() => undefined)
                // eslint-disable-next-line solid/reactivity -- 同上
                .finally(() => current() && setSweeping(false));
        // 让正文先出来；这时打开卡片只是晚一点看到题目
        onCleanup(whenIdle(sweep, { within: 1000, later: 0 }));
    });

    const ask = async ({ key, text, arxivId, doi }: Printed) => {
        const mark = (state: Lookup["state"]) =>
            setAsked((now) => ({ ...now, [key]: state }));
        const ref: RefLookupItem = { key, arxivId, doi };
        if (text) ref.text = text.slice(0, TEXT_CAP);
        mark("busy");
        try {
            const { meta, degraded } = await api.refsLookup(
                from.taskId(),
                [ref],
                { asked: true },
            );
            if (meta[key])
                setFound((now) => ({ ...now, [key]: meta[key] as RefMeta }));
            mark(degraded ? "failed" : "none");
        } catch {
            mark("failed");
        }
    };

    return {
        of: (key: string): RefMeta | undefined => found()[key],
        /** 还能查的才有；已经查到、正和整张表一起查，或者没有线索可查的都没有 */
        lookUp(entry: Printed): Lookup | undefined {
            if (found()[entry.key]) return undefined;
            if (numbered(entry) ? sweeping() : !entry.text) return undefined;
            return {
                state: asked()[entry.key] ?? "idle",
                run: () => void ask(entry),
            };
        },
    };
}
