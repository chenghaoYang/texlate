// 一篇精读：正文、追问和常驻底部的提问框。论文库的大面板、阅读器的整页与右栏共用，
// 滚动区由外层提供，这里只管内容。

import { createMemo, Show, type JSX } from "solid-js";
import type { BlockContext, CiteTarget } from "../blocks/BlockView";
import { calmMotion } from "../motion/spring";
import Article, { Invitation } from "./Article";
import Composer from "./Composer";
import { draftOf } from "./draft";
import "./insight.css";
import { laidOut } from "./order";
import Outline, { type Stop } from "./Outline";
import PairBars from "./PairBars";
import { PAIRS } from "./pairs";
import { isLive, nameOf, type Reading } from "./reading";
import { s } from "./strings";
import Thread from "./Thread";
import Unloaded from "./Unloaded";

const FENCED = { [PAIRS]: PairBars };

export default function Insight(props: {
    reading: Reading;
    /** 点开一处出处；同一页上一起引的几句在 also 里 */
    onCite(target: CiteTarget, also: CiteTarget[]): void;
    /** 旁边看不见原文：点出处先留住原句，由卡片里的按钮去原文 */
    away?: boolean;
    /** 正在看的那处出处 */
    active?: CiteTarget;
    /** 正文之前的内容，如题目 */
    children?: JSX.Element;
}) {
    let root!: HTMLDivElement;
    let field: HTMLTextAreaElement | undefined;
    // eslint-disable-next-line solid/reactivity -- 换一篇时整个重新挂载
    const draft = draftOf(props.reading.id);
    const view = () => props.reading.view();
    const answering = () => isLive(view()?.thread.at(-1));
    /** 整页只放一段话：还没写过、没写成又什么都没留下，或者没读到 */
    const blank = () => {
        const now = view();
        if (!now) return !!props.reading.error();
        const { shown, thread } = now;
        const empty = !isLive(shown) && !shown?.sections.length;
        return empty && !thread.length;
    };
    const shown = createMemo(() => view()?.shown);
    /** 看着写出来的那几份，写完也照写的先后摆着，已经在眼前的不再挪动 */
    const watched = new Set<number>();
    const sections = createMemo(() => {
        const now = shown();
        if (!now) return [];
        if (isLive(now)) watched.add(now.started_at);
        return now.status === "done" && !watched.has(now.started_at)
            ? laidOut(now)
            : now.sections;
    });
    const context = createMemo<BlockContext>(() => ({
        papers: view()?.papers ?? {},
        current: view()?.papers[`task:${props.reading.id}`],
        onCite: (target, also) => props.onCite(target, also),
        citeAction: props.away ? s.seeInPaper : undefined,
        active: props.active,
        // 只填进提问框，问不问由人定
        onPick: (item) => {
            draft.setItem(item);
            field?.focus({ preventScroll: true });
        },
        fenced: FENCED,
    }));
    const stops = createMemo<Stop[]>(() => {
        const thread = view()?.thread ?? [];
        const writing = isLive(shown()) ? shown()!.writing : null;
        return [
            ...sections().map((section) => ({
                part: section.name,
                label: nameOf(section),
            })),
            ...(writing && !sections().some(({ name }) => name === writing)
                ? [{ part: writing, label: s[writing], pending: true }]
                : []),
            ...(thread.length ? [{ part: "thread", label: s.thread }] : []),
        ];
    });

    const ask = (question: string): Promise<boolean> => {
        const sending = props.reading.ask(question);
        // 问题这时已经摆在最后，把它带到眼前，回答从它下面长出来
        root.querySelector(".insight-turn:last-child")?.scrollIntoView({
            block: "start",
            behavior: calmMotion() ? "auto" : "smooth",
        });
        return sending;
    };

    return (
        <div ref={(el) => (root = el)} class="insight">
            {props.children}
            <div class="insight-page" classList={{ blank: blank() }}>
                <Outline stops={stops()} />
                <div>
                    <Show
                        when={view()}
                        fallback={
                            <Show
                                when={props.reading.error()}
                                fallback={
                                    <div
                                        class="insight-ghost loading"
                                        aria-hidden="true"
                                    >
                                        <i />
                                        <i />
                                        <i />
                                    </div>
                                }
                            >
                                <Unloaded
                                    title={s.loadFailed}
                                    why={props.reading.error()}
                                    onRetry={props.reading.retry}
                                />
                            </Show>
                        }
                    >
                        {(view) => (
                            <>
                                <Show
                                    when={shown()}
                                    fallback={
                                        <Invitation
                                            reading={props.reading}
                                            view={view()}
                                        />
                                    }
                                >
                                    {(shown) => (
                                        <Article
                                            reading={props.reading}
                                            shown={shown()}
                                            sections={sections()}
                                            view={view()}
                                            context={context()}
                                        />
                                    )}
                                </Show>
                                <Thread
                                    reading={props.reading}
                                    view={view()}
                                    context={context()}
                                    onAsk={(question) => void ask(question)}
                                />
                            </>
                        )}
                    </Show>
                </div>
            </div>
            <Show when={view()?.source === "ready"}>
                <Composer
                    ref={(el) => (field = el)}
                    draft={draft}
                    answering={answering()}
                    onAsk={ask}
                    onStop={() => void props.reading.stopAnswer()}
                />
            </Show>
        </div>
    );
}
