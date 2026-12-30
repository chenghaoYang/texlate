// 题头：中文题目、英文原题、作者和日期。

import { createMemo, createSignal, Show } from "solid-js";

import type { DocInline, ReadingDocument } from "../../api/client";
import { currentLang } from "../../i18n";
import Title from "../../ui/Title";
import { fill, plain, type Lang, type Tables } from "./inline";
import { rd } from "./strings";

/** 作者多于这些时先收起，大合作组的名单能占满半屏 */
const SHOWN = 8;

const MONTH = new Intl.DateTimeFormat(
    currentLang() === "zh" ? "zh-CN" : "en-US",
    { year: "numeric", month: "long" },
);

/** `2026-02`；上传的文件不知道日期，是空的 */
const published = (month: string): string =>
    month && MONTH.format(new Date(`${month}-01T12:00:00`));

/** 题目里没有引文和脚注 */
const NONE: Tables = { references: new Map(), notes: new Map() };

/** 题目里偶尔有公式，那时不能按纯文字排 */
function Words(props: { parts: readonly DocInline[]; lang: Lang }) {
    const text = createMemo(() =>
        props.parts.every((part) => typeof part === "string")
            ? plain(props.parts)
            : "",
    );
    return (
        <Show
            when={text()}
            fallback={
                <span ref={(box) => fill(box, props.parts, props.lang, NONE)} />
            }
        >
            {(words) => <Title text={words()} clauses />}
        </Show>
    );
}

export default function Masthead(props: {
    doc: ReadingDocument;
    /** 只看原文时，题目用英文，不再写中文 */
    english: boolean;
    arxivId?: string;
    /** 源码里没写题目时用任务的标题 */
    fallback: string;
}) {
    const [all, setAll] = createSignal(false);
    const title = () => props.doc.title;
    const main = (): { parts: DocInline[]; lang: Lang } => {
        const zh = props.english ? null : title()?.zh;
        if (zh) return { parts: zh, lang: "zh" };
        return { parts: title()?.en ?? [props.fallback], lang: "en" };
    };
    const names = () =>
        all() ? props.doc.authors : props.doc.authors.slice(0, SHOWN);
    const rest = () => props.doc.authors.length - names().length;

    return (
        <header class="read-head">
            <p class="read-kicker">
                <Show when={props.arxivId}>
                    {(id) => (
                        <a
                            href={`https://arxiv.org/abs/${id()}`}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            arXiv {id()}
                        </a>
                    )}
                </Show>
                <Show when={published(props.doc.published)}>
                    {(month) => <span>{month()}</span>}
                </Show>
            </p>
            <h1 class="read-title" lang={main().lang}>
                <Show when={main()} keyed>
                    {(text) => <Words {...text} />}
                </Show>
            </h1>
            <Show when={main().lang === "zh" && title()}>
                {(text) => (
                    <p class="read-original" lang="en">
                        <Words parts={text().en} lang="en" />
                    </p>
                )}
            </Show>
            <Show when={props.doc.authors.length}>
                <p class="read-authors" lang="en">
                    {names().join(", ")}
                    <Show when={rest() > 0}>
                        {" "}
                        <button
                            type="button"
                            class="read-more"
                            onClick={() => setAll(true)}
                        >
                            {rd.authorsMore(props.doc.authors.length)}
                        </button>
                    </Show>
                </p>
            </Show>
        </header>
    );
}
