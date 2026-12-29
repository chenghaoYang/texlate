// 回答旁边的来源：引用了哪几篇、哪几页。指着一篇，正文里它的页码亮起来；
// 指着正文里的页码，这里对应的那篇也亮起来。

import { For } from "solid-js";
import type { Block, Cite, PaperCard } from "../../api/client";
import CiteChip from "../../blocks/Cite";
import {
    BlockScope,
    citesIn,
    paperOf,
    shortName,
    type BlockContext,
} from "../../blocks/context";
import { currentLang } from "../../i18n";
import PaperFace from "../../paper/PaperFace";
import { dragPapers, openPaper, titleOf } from "../papers";
import { s } from "./strings";

export interface Source {
    paper: PaperCard;
    /** 每页一组，按页码排 */
    pages: Cite[][];
}

/** 按第一次引用的先后列出论文，页码各自归拢 */
export function sourcesOf(
    blocks: readonly Block[],
    context: BlockContext,
): Source[] {
    const found = new Map<string, Map<number, Cite[]>>();
    for (const cite of citesIn(blocks)) {
        if (!cite.found) continue;
        const pages = found.get(cite.paper) ?? new Map<number, Cite[]>();
        const page = cite.page ?? 0;
        pages.set(page, [...(pages.get(page) ?? []), cite]);
        found.set(cite.paper, pages);
    }
    return [...found].flatMap(([key, pages]) => {
        const paper = paperOf(context, key);
        return paper
            ? [
                  {
                      paper,
                      pages: [...pages]
                          .sort(([a], [b]) => a - b)
                          .map(([, cites]) => cites),
                  },
              ]
            : [];
    });
}

export default function Sources(props: {
    sources: Source[];
    context: BlockContext;
    /** 正文里正指着哪一篇 */
    pointed?: string;
    onPoint(key?: string): void;
}) {
    const zh = currentLang() === "zh";
    const scope = () => ({ ...props.context, named: new Set<Cite>() });
    return (
        <aside class="ask-sources" aria-label={s.sources}>
            <h2>{s.sources}</h2>
            <BlockScope value={scope}>
                <ul>
                    <For each={props.sources}>
                        {({ paper, pages }) => (
                            <li
                                data-lit={
                                    props.pointed === paper.key || undefined
                                }
                                draggable="true"
                                onDragStart={(e) => dragPapers(e, [paper])}
                                onPointerEnter={() => props.onPoint(paper.key)}
                                onPointerLeave={() => props.onPoint()}
                            >
                                <button
                                    type="button"
                                    title={titleOf(paper, zh)}
                                    onClick={(e) =>
                                        openPaper(paper, e.currentTarget)
                                    }
                                >
                                    <PaperFace paper={paper} />
                                    <span>
                                        <strong>{shortName(paper)}</strong>
                                        <small>{titleOf(paper, zh)}</small>
                                    </span>
                                </button>
                                <p>
                                    <For each={pages}>
                                        {(cites) => (
                                            <CiteChip
                                                cite={cites}
                                                named={false}
                                            />
                                        )}
                                    </For>
                                </p>
                            </li>
                        )}
                    </For>
                </ul>
            </BlockScope>
        </aside>
    );
}
