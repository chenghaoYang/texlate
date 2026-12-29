// 正在翻译的一页，排成论文的样子：题目、摘要、小节、正文、公式，图表留出位置。
// 还没译好的段落是几行灰条，长短与译文大致相当。

import { For, Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { DocInline, Proof, ProofPart } from "../api/client";
import { mathHtml } from "../blocks/prose";
import { plainOf } from "./proof";

const TAG: Record<string, keyof JSX.HTMLElementTags> = {
    strong: "b",
    em: "i",
    code: "code",
    underline: "u",
    strike: "s",
    sup: "sup",
    sub: "sub",
};

/** KaTeX 自己转义输入，也没有开放能执行的命令 */
const Formula = (props: { tex: string; display?: boolean }) => (
    // eslint-disable-next-line solid/no-innerhtml
    <span innerHTML={mathHtml(props.tex, props.display)} />
);

const Words = (props: { items: readonly DocInline[] }): JSX.Element => (
    <For each={props.items}>{word}</For>
);

/** 一段文字的内容排好就不再变，所以不必跟踪 */
function word(item: DocInline): JSX.Element {
    if (typeof item === "string") return item;
    switch (item.type) {
        case "math":
            return <Formula tex={item.tex} />;
        case "display":
            return (
                <span class="home-proof-formula">
                    <For each={item.rows}>
                        {(row) => <Formula tex={row.tex} display />}
                    </For>
                </span>
            );
        case "cite":
            return <span class="home-proof-cite">[…]</span>;
        case "ref":
            return item.children ? <Words items={item.children} /> : item.text;
        case "break":
            return <br />;
        case "tex":
        case "note":
            return "";
        case "caps":
        case "chunk":
        case "link":
            return <Words items={item.children} />;
        default:
            return (
                <Dynamic component={TAG[item.type]}>
                    <Words items={item.children} />
                </Dynamic>
            );
    }
}

/** 中文的字数约是英文字母数的六成 */
const RATIO = 0.6;
const expected = (items: readonly DocInline[]): string => {
    const text = plainOf(items);
    return text.slice(0, Math.ceil(text.length * RATIO));
};

const NAMES = {
    en: { abstract: "Abstract", figure: "Figure", table: "Table", stop: ": " },
    zh: { abstract: "摘要", figure: "图", table: "表", stop: "：" },
};
type Names = (typeof NAMES)["en"];

const labelOf = ({ kind, number }: ProofPart, names: Names): string => {
    if (kind === "figure" || kind === "table")
        return `${names[kind]} ${number}${names.stop}`;
    return kind === "heading" && number ? `${number}\u2002` : "";
};

function Part(props: { part: ProofPart; translated: boolean; names: Names }) {
    const kind = () => props.part.kind;
    const text = () => props.part.text;
    return (
        <div data-kind={kind()}>
            <Show when={kind() === "abstract"}>
                <strong>{props.names.abstract}</strong>
            </Show>
            <Show when={kind() === "figure" || kind() === "table"}>
                <i class="home-proof-plate" aria-hidden="true" />
            </Show>
            <p>
                <Show when={labelOf(props.part, props.names)}>
                    {(label) => <b>{label()}</b>}
                </Show>
                <Show
                    when={!props.translated || text().zh}
                    fallback={
                        <span class="home-proof-wait" aria-hidden="true">
                            {expected(text().en)}
                        </span>
                    }
                >
                    <span classList={{ "home-proof-new": props.translated }}>
                        <Words
                            items={props.translated ? text().zh! : text().en}
                        />
                    </span>
                </Show>
            </p>
        </div>
    );
}

export default function ProofPage(props: {
    proof: Proof;
    /** 给出译文语言时是译文那一页，否则是原文 */
    lang?: string;
}) {
    const lang = () => props.lang ?? "en";
    /** 一页装不下时字小一些 */
    const fit = () =>
        Math.max(0.72, Math.min(1, 1 / Math.sqrt(props.proof.fill || 1)));
    return (
        <div class="home-proof" lang={lang()} style={{ "--fit": fit() }}>
            <For each={props.proof.parts}>
                {(part) => (
                    <Part
                        part={part}
                        translated={!!props.lang}
                        names={NAMES[lang().startsWith("zh") ? "zh" : "en"]}
                    />
                )}
            </For>
        </div>
    );
}
