// 论文库里的精读：从封面展开的大面板。点出处就带着右栏进入阅读器。

import { Show } from "solid-js";
import { byline, titleOf } from "../explore/papers";
import { currentLang } from "../i18n";
import PaperFace from "../paper/PaperFace";
import { navigate } from "../router";
import { provideLongText } from "../typography/settings";
import Sheet from "../ui/Sheet";
import Title from "../ui/Title";
import { follow, setColumnOpen } from "./column";
import Insight from "./Insight";
import { createReading, type Reading } from "./reading";
import { s } from "./strings";

function Heading(props: { reading: Reading; title: string }) {
    const card = () => props.reading.view()?.papers[`task:${props.reading.id}`];
    const title = () => {
        const paper = card();
        return paper ? titleOf(paper, currentLang() === "zh") : props.title;
    };
    return (
        <header class="insight-heading">
            <Show when={card()} fallback={<span class="paper-face" />}>
                {(paper) => <PaperFace paper={paper()} />}
            </Show>
            <div>
                <h1>
                    <Title text={title()} />
                </h1>
                <p>{card() && byline(card()!)}</p>
            </div>
            <div class="insight-tools">
                <button
                    type="button"
                    class="ui-pill"
                    onClick={() => {
                        setColumnOpen(true);
                        navigate({ page: "reader", taskId: props.reading.id });
                    }}
                >
                    {s.openPaper}
                </button>
            </div>
        </header>
    );
}

export default function InsightPanel(props: {
    id: string;
    title: string;
    onClose(): void;
    /** 去阅读器里看原文的某一页 */
    onPage(page: number): void;
    /** 从哪里展开，通常是封面 */
    origin?: () => Element | null | undefined;
}) {
    // eslint-disable-next-line solid/reactivity -- 换一篇时由调用方重新挂载
    const reading = createReading(props.id);
    // 只为把正文用的字体备齐；面板开着时改不了排版，不必留住读到哪一行
    provideLongText({ text: () => "", hold: (change) => change() });
    return (
        <Sheet
            open
            size="page"
            class="insight-sheet"
            label={s.nameOf(props.title)}
            origin={props.origin}
            onClose={props.onClose}
        >
            <Insight
                reading={reading}
                away
                onCite={(target, also) => {
                    follow({ taskId: reading.id, target, also });
                    props.onPage(target.page ?? 1);
                }}
            >
                <Heading reading={reading} title={props.title} />
            </Insight>
        </Sheet>
    );
}
