// alphaXiv 上别人写好的导读：要解决什么、怎么做、结果如何，再是正文和相关论文。
// 从「…」打开；没有写过这一篇时，菜单里就没有这一项。

import {
    createEffect,
    createResource,
    createSignal,
    For,
    Show,
} from "solid-js";
import type { AxOverview } from "../../api/client";
import { DOT } from "../../library/note";
import Sheet from "../../ui/Sheet";
import { loadMdLibs } from "../logic/markdown";
import { externalLinksBlank } from "../logic/paneUtils";
import { ov } from "./overviewStrings";
import "./overview.css";

const PARTS = [
    "originalProblem",
    "solution",
    "keyInsights",
    "results",
] as const;

function Related(props: { of: AxOverview }) {
    return (
        <Show when={props.of.citations?.length}>
            <footer>
                <h2>{ov.related}</h2>
                <ul>
                    <For each={props.of.citations}>
                        {(paper) => (
                            <li>
                                <Show
                                    when={paper.alphaxivLink}
                                    fallback={<b>{paper.title}</b>}
                                >
                                    {(link) => (
                                        <a
                                            href={link()}
                                            target="_blank"
                                            rel="noreferrer"
                                        >
                                            {paper.title}
                                        </a>
                                    )}
                                </Show>
                                <Show when={paper.justification}>
                                    <p>{paper.justification}</p>
                                </Show>
                            </li>
                        )}
                    </For>
                </ul>
            </footer>
        </Show>
    );
}

function Text(props: { of: AxOverview; arxivId: string }) {
    let root!: HTMLElement;
    let page!: HTMLDivElement;
    const [libs] = createResource(loadMdLibs);
    const [heads, setHeads] = createSignal<HTMLElement[]>([]);

    createEffect(() => {
        const tools = libs();
        const { overview } = props.of;
        if (!tools) return;
        page.innerHTML =
            typeof overview === "string" ? tools.mdToHtml(overview) : "";
        externalLinksBlank(page);
        // 要点和导语里也有公式，连同正文一起排
        tools.renderMath(root);
        setHeads([...page.querySelectorAll("h2")]);
    });

    const items = (part: (typeof PARTS)[number]) =>
        (props.of.summary?.[part] ?? []).filter((item) => item?.trim());
    const link = () =>
        props.of.alphaxiv_url ??
        `https://www.alphaxiv.org/abs/${props.arxivId}`;

    return (
        <article ref={(el) => (root = el)} class="rd-overview">
            <header>
                <p class="rd-overview-from">
                    {[ov.from, props.of.lang !== "zh" && ov.english]
                        .filter(Boolean)
                        .join(DOT)}
                    <a href={link()} target="_blank" rel="noreferrer">
                        {ov.open}
                    </a>
                </p>
                <h1>{props.of.title}</h1>
                <For
                    each={[
                        props.of.summary?.feedDescription,
                        props.of.summary?.summary,
                    ].filter(Boolean)}
                >
                    {(lead) => <p class="rd-overview-lead">{lead}</p>}
                </For>
            </header>
            <div class="rd-overview-parts">
                <For each={PARTS.filter((part) => items(part).length)}>
                    {(part) => (
                        <section>
                            <h2>{ov[part]}</h2>
                            <ul>
                                <For each={items(part)}>
                                    {(item) => <li>{item}</li>}
                                </For>
                            </ul>
                        </section>
                    )}
                </For>
            </div>
            <Show when={heads().length > 1}>
                <nav aria-label={ov.contents}>
                    <For each={heads()}>
                        {(head) => (
                            <button
                                type="button"
                                onClick={() =>
                                    head.scrollIntoView({ block: "start" })
                                }
                            >
                                {head.textContent}
                            </button>
                        )}
                    </For>
                </nav>
            </Show>
            <div ref={(el) => (page = el)} class="rd-overview-body" />
            <Related of={props.of} />
        </article>
    );
}

export default function Overview(props: {
    overview?: AxOverview;
    arxivId?: string | null;
    open: boolean;
    onClose(): void;
}) {
    return (
        <Sheet
            open={props.open && !!props.overview}
            onClose={props.onClose}
            label={ov.name}
            size="page"
        >
            <Text of={props.overview!} arxivId={props.arxivId ?? ""} />
        </Sheet>
    );
}
