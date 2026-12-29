// 台上的两页纸，左边原文，右边译文。没有论文时各剪着一个字；认出论文后左边是它的首页；
// 翻译时两边都是正在译的那一页；译好后是两份真正的首页。

import { createSignal, lazy, Match, Show, Suspense, Switch } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import PaperArt from "../art/PaperArt";
import { paperLabel } from "../library";
import { percentOf } from "../library/progress";
import { taskStore } from "../stores/tasks";
import { isDocKind } from "../taskFiles";
import { letterPage } from "./cuts";
import { blankFace, type Face } from "./face";
import FrontPage, { GreyLines } from "./FrontPage";
import Leaf from "./Leaf";
import PageStrip from "./PageStrip";
import type { ProofView } from "./proof";
import { faceOf, front, phase, stage } from "./stage";
import { s } from "./strings";

/** 公式的排版体积大，真有译文可看时才取 */
const ProofPage = lazy(() => import("./ProofPage"));

/** 原文是冷色，译文与台面同色 */
const HUES = { original: 255, translation: 45 };
const CUTS = {
    original: letterPage(s.cuts[0]),
    translation: letterPage(s.cuts[1]),
};
type Side = keyof typeof CUTS;

const faceOfTask = (task: TaskSnapshot): Face =>
    faceOf(task.task_id) ?? blankFace(paperLabel(task));

function Page(props: { side: Side; kind: string; view: ProofView }) {
    const task = () => taskStore.task(stage.task);
    const lang = () =>
        props.side === "translation"
            ? (task()?.target_lang ?? "zh-CN")
            : undefined;
    const cover = () => {
        const row = task();
        return row
            ? `/api/task/${encodeURIComponent(row.task_id)}/cover?rev=${row.published_rev}&side=${props.side === "original" ? "en" : "zh"}&px=900`
            : "";
    };
    const [ready, setReady] = createSignal(false);
    return (
        <Switch
            fallback={
                <PaperArt
                    art={{ motif: "field", hue: HUES[props.side], seed: 5 }}
                    design={CUTS[props.side]}
                />
            }
        >
            <Match when={props.kind === "cover"}>
                <img
                    src={cover()}
                    alt=""
                    draggable={false}
                    classList={{ ready: ready() }}
                    onLoad={() => setReady(true)}
                />
            </Match>
            <Match when={props.kind === "proof" && props.view.proof()}>
                {(proof) => (
                    <Suspense>
                        <Show when={proof().page + 1} keyed>
                            <ProofPage proof={proof()} lang={lang()} />
                        </Show>
                    </Suspense>
                )}
            </Match>
            <Match when={props.kind === "lines"}>
                <GreyLines share={task() && percentOf(task()!) / 100} />
            </Match>
            <Match when={props.kind.startsWith("front")}>
                <Show
                    when={!stage.task && front()}
                    fallback={
                        <Show when={task()}>
                            {(row) => (
                                <FrontPage
                                    face={faceOfTask(row())}
                                    arxivId={row().arxiv_id}
                                />
                            )}
                        </Show>
                    }
                >
                    {(item) => (
                        <FrontPage
                            face={item().face}
                            arxivId={item().arxivId}
                            looking={item().looking}
                        />
                    )}
                </Show>
            </Match>
        </Switch>
    );
}

export default function Sheets(props: {
    view: ProofView;
    onEnlarge(origin: Element): void;
}) {
    let pair!: HTMLDivElement;
    const task = () => taskStore.task(stage.task);
    /** 译好的稿子有首页图；Word 与 EPUB 没有 */
    const hasCover = () => {
        const row = task();
        return !!row?.published_rev && !isDocKind(row.kind);
    };
    const running = () => phase() === "running";
    const left = () => {
        if (!stage.task)
            return stage.items.length ? `front:${front()?.id}` : "cut";
        if (hasCover()) return "cover";
        // 刚译完、首页图还没画好的那一会儿，正在看的这页先留着
        return props.view.blank() ? `front:${stage.task}` : "proof";
    };
    const right = () => {
        if (!stage.task) return "cut";
        if (hasCover() && !running()) return "cover";
        if (!props.view.blank()) return "proof";
        return running() ? "lines" : "cut";
    };
    const open = () => left() === "proof";
    return (
        <div class="home-sheets" data-phase={phase()}>
            <div
                ref={(el) => (pair = el)}
                class="home-pair"
                onClick={() => open() && props.onEnlarge(pair)}
                data-open={open() ? "" : undefined}
            >
                <Leaf face={left()} label={open() ? s.proof : undefined}>
                    {(kind) => (
                        <Page side="original" kind={kind} view={props.view} />
                    )}
                </Leaf>
                <Leaf face={right()} delay={70}>
                    {(kind) => (
                        <Page
                            side="translation"
                            kind={kind}
                            view={props.view}
                        />
                    )}
                </Leaf>
            </div>
            <Show when={open()}>
                <PageStrip
                    view={props.view}
                    onEnlarge={() => props.onEnlarge(pair)}
                />
            </Show>
        </div>
    );
}
