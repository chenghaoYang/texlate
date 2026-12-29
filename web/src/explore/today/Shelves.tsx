// 大卡之后的书架：同一个理由的论文放一排。排法随理由变：反复引用的是一排大封面，
// 接着读的是小条目，热度是带名次的榜，新到的多写一行它做了什么。

import { For, Match, Show, Switch, type JSX } from "solid-js";
import type { Edition, PaperCard, Shelf as Group } from "../../api/client";
import PaperLockup from "../../paper/PaperLockup";
import Why from "../../paper/Why";
import Shelf from "../../ui/Shelf";
import { isHidden } from "../papers";
import { refill } from "./arrange";

type Kind = Group["kind"];

const COVERS: readonly Kind[] = ["cocited", "bridge"];
/** 横排条目最窄的宽度：封面、两行标题与动作键都排得开 */
const ROW = 340;

function Row(props: { group: Group; papers: Edition["papers"] }) {
    const shown = () =>
        refill(props.group.papers, (key) => {
            const paper = props.papers[key];
            return !paper || isHidden(paper);
        }).map((key) => props.papers[key]);
    const why = (paper: PaperCard): JSX.Element => (
        <Show when={paper.reasons[0]} fallback={paper.summary}>
            {(reason) => <Why reason={reason()} known={props.papers} />}
        </Show>
    );
    const shelf = (
        layout: { least: number; most?: number; rows?: number },
        entry: (paper: PaperCard, index: () => number) => JSX.Element,
    ) => (
        <Shelf
            title={props.group.title}
            note={props.group.note}
            fit={{ count: shown().length, ...layout }}
            rows={layout.rows}
            class="today-shelf"
        >
            <For each={shown()}>{entry}</For>
        </Shelf>
    );
    return (
        <Show when={shown().length}>
            <Switch
                fallback={shelf({ least: ROW, rows: 3 }, (paper) => (
                    <PaperLockup paper={paper} note={why(paper)} />
                ))}
            >
                <Match when={COVERS.includes(props.group.kind)}>
                    {shelf({ least: 152, most: 212 }, (paper) => (
                        <PaperLockup
                            paper={paper}
                            note={why(paper)}
                            size="cover"
                        />
                    ))}
                </Match>
                <Match when={props.group.kind === "fresh"}>
                    {shelf({ least: ROW + 60, rows: 2 }, (paper) => (
                        <PaperLockup
                            paper={paper}
                            gist={paper.summary}
                            note={why(paper)}
                            size="l"
                        />
                    ))}
                </Match>
                <Match when={props.group.kind === "trending"}>
                    {shelf({ least: ROW, rows: 4 }, (paper, index) => (
                        <PaperLockup
                            paper={paper}
                            rank={index() + 1}
                            note={why(paper)}
                        />
                    ))}
                </Match>
            </Switch>
        </Show>
    );
}

export default function Shelves(props: { edition: Edition }) {
    return (
        <For each={props.edition.shelves}>
            {(group) => <Row group={group} papers={props.edition.papers} />}
        </For>
    );
}
