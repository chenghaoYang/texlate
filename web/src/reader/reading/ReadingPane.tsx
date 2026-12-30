// 重排阅读：把论文按刊物的样子重新排在一栏里，读到哪里由 spot.ts 记。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    Show,
    untrack,
} from "solid-js";

import type { DualChunk, ReadingDocument, ReadingSpot } from "../../api/client";
import { prepare } from "../../typography/faces";
import { holdPlace } from "../../typography/hold";
import { paintSelection } from "../../typography/selection";
import {
    focusMode,
    fonts,
    look as typeLook,
    provideLongText,
    view,
} from "../../typography/settings";
import { composing, overlayOpen, typing } from "../../ui/keys";
import type { DocId } from "../logic/alignment";
import { searchBilingualChunks } from "../logic/bilingualSearch";
import { bringToTop, INSET, sightOf } from "../logic/sight";
import { FOCUS_LINE } from "../logic/sync";
import FindBar, { type FindQuerySeed } from "../panes/FindBar";
import type { Reflow } from "../state/reflow";
import { bring } from "./bring";
import Contents from "./Contents";
import { el } from "./dom";
import { createFinder } from "./find";
import { fitWide, outgrown } from "./fit";
import { createFocus } from "./focus";
import Masthead from "./Masthead";
import { contentsOf, layOut, mainPart, type Page } from "./page";
import { turn } from "./paging";
import { atStart, heightOf, spotAt, START } from "./spot";
import Stop from "./Stop";
import { rd } from "./strings";
import "./reading.css";
import "./lost.css";

/** 阅读器其余部分用来问「读到哪里」和「去那里」 */
export interface ReadingHandle {
    readonly el: HTMLElement;
    bodyEl(): HTMLElement;
    spot(): ReadingSpot | null;
    /** 让那一处落在阅读线上；还没排到时先记着，排到了再过去 */
    goTo(spot: ReadingSpot): void;
    /** 打开查找条；带着词就马上查。下面三样的写法与 PDF 那一栏相同 */
    openFind(query?: string): void;
    escOpen(layer: string): boolean;
    escClose(layer: string): void;
}

interface Props {
    reflow: Reflow;
    arxivId?: string;
    /** 源码里没写题目时用它 */
    title: string;
    /** 切到 PDF 时这一页留着，只是藏起来 */
    shown: boolean;
    /** 打开时回到哪里 */
    start: ReadingSpot | null;
    /** 两种语言的译块。只看一种语言时，查的词只在另一种里有，靠它找到对应的那几段 */
    chunks?: readonly DualChunk[];
    onReady(handle: ReadingHandle): void;
    onDispose(handle: ReadingHandle): void;
    onScroll(): void;
    /** 这里看不了，去左右两栏看；放不下两栏时看 `side` 那一栏，`at` 指定看哪一处 */
    onPanes(side: DocId, at?: ReadingSpot): void;
}

const FORMULAS = [
    "18px KaTeX_Main",
    "bold 18px KaTeX_Main",
    "italic 18px KaTeX_Math",
    "italic bold 18px KaTeX_Math",
    "18px KaTeX_Size1",
    "18px KaTeX_Size2",
    "18px KaTeX_AMS",
    "18px KaTeX_Caligraphic",
];
/** 正文与公式用到的字体先到齐再排，免得排好之后又挪动 */
const fontsReady = (doc: ReadingDocument) =>
    Promise.all([
        prepare(fonts(), JSON.stringify(doc.blocks)),
        ...FORMULAS.map((face) => document.fonts?.load(face).catch(() => [])),
    ]);

/** 骨架晚一点才出现，打开得快时不闪一下 */
const SKELETON_AFTER = 200;

/** 一行至少这么多字，两端对齐才不会把字距拉松 */
const EVEN = 33.5;

export default function ReadingPane(props: Props) {
    let pane!: HTMLElement;
    let scroller!: HTMLDivElement;
    let article!: HTMLElement;
    /** 和版心一样宽、没有高度的一条，用来盯版心的宽 */
    let gauge!: HTMLDivElement;
    let body!: HTMLDivElement;

    const [doc, setDoc] = createSignal<ReadingDocument>();
    /** 要去的那一段排好了，页面可以露面 */
    const [ready, setReady] = createSignal(false);
    const [broken, setBroken] = createSignal(false);
    /** 为什么没有东西可看；译文换版之后新的一份没取到，就接着看旧的 */
    const stopped = () => {
        if (ready()) return undefined;
        return broken() ? "failed" : props.reflow.trouble();
    };
    const [slow, setSlow] = createSignal(false);
    const [current, setCurrent] = createSignal("");
    const [progress, setProgress] = createSignal(0);
    const [room, setRoom] = createSignal(0);

    const entries = createMemo(() => contentsOf(doc()?.blocks ?? []));
    const lastMain = createMemo(
        () => mainPart(doc()?.blocks ?? []).at(-1)?.id ?? "",
    );

    let page: Page | null = null;
    let complete = false;
    /** 要去的地方；那一段还没排出来时留着 */
    let target: ReadingSpot | null = untrack(() => props.start);
    /** 最近一次看到的位置，改窗口大小时用来留在原处 */
    let seen: ReadingSpot | null = null;

    const focus = createFocus(() => ({ pane, scroller, body }));
    /** 阅读线平时在这里，跳到一处时也停在这里 */
    const restY = () => {
        const box = scroller.getBoundingClientRect();
        return box.top + box.height * FOCUS_LINE;
    };
    const lineY = () => focus.line() ?? restY();
    /** 没往下滚过就是在开头，哪怕题目短、阅读线已经落在正文里 */
    const spot = () => {
        if (!page) return null;
        const line = focus.line();
        if (line === undefined && scroller.scrollTop <= 1) return START;
        return spotAt(page.tops, line ?? restY());
    };

    // ---------- 排版 ----------

    /** 目标那一段下面排够一屏，才停得到阅读线上 */
    const land = (line = lineY()) => {
        if (!target) return true;
        if (atStart(target)) {
            scroller.scrollTop = 0;
            target = null;
            focus.aim(sightOf(scroller).top);
            return true;
        }
        const y = heightOf(body, target);
        const below = body.getBoundingClientRect().bottom - (y ?? 0);
        if (!complete && (y === null || below < scroller.clientHeight))
            return false;
        target = null;
        if (y === null) return true;
        scroller.scrollTop += y - line;
        focus.aim(line);
        return true;
    };

    let fresh: HTMLElement[] = [];
    let tending = 0;
    const tend = () => {
        tending = 0;
        fitWide(fresh);
        fresh = [];
        if (land() && !ready()) {
            setReady(true);
            if (document.activeElement === document.body)
                scroller.focus({ preventScroll: true });
        }
        look();
    };
    const grown = (next: Page) => {
        page = next;
        writeOriginals();
        const last = next.tops.at(-1);
        if (last) fresh.push(last);
        if (!tending) tending = requestAnimationFrame(tend);
    };

    const typeset = async (next: ReadingDocument, gone: () => boolean) => {
        await fontsReady(next);
        if (gone()) return;
        const again = !!page;
        setDoc(next);
        if (!again) {
            complete = false;
            page = await layOut(next, body, gone, grown);
            if (gone()) return;
            complete = true;
            tend();
            return;
        }
        // 已经排好过一版：在旁边排好新的再整个换上，读到的那一行不动
        const spare = el("div");
        const fresher = await layOut(next, spare, gone, () => {});
        if (!fresher || gone()) return;
        keep(() => {
            body.replaceChildren(...spare.childNodes);
            page = fresher;
            focus.renew();
            writeOriginals();
            fitWide([body]);
        });
        look();
    };

    createEffect(
        on(
            () => props.reflow.doc(),
            (next) => {
                if (!next) return;
                let gone = false;
                onCleanup(() => (gone = true));
                setBroken(false);
                typeset(next, () => gone).catch((error: unknown) => {
                    if (gone) return;
                    console.error(error);
                    setBroken(true);
                });
            },
        ),
    );

    const wait = setTimeout(() => setSlow(true), SKELETON_AFTER);
    onCleanup(() => {
        clearTimeout(wait);
        cancelAnimationFrame(tending);
        cancelAnimationFrame(looking);
    });

    // ---------- 查找 ----------

    const [finding, setFinding] = createSignal(false);
    const [seed, setSeed] = createSignal<FindQuerySeed>();
    let findInput: HTMLInputElement | undefined;
    const finder = createFinder({
        root: () => article,
        sight: () => sightOf(scroller),
        reveal(range, smooth) {
            // 焦点模式里一滑过去，路过的每一份都会亮一下
            focus.aim(bring(scroller, range, smooth && !focusMode()) + 1);
        },
        elsewhere(query, rules) {
            const now = view();
            if (now !== "zh" && now !== "en") return;
            const side = now === "zh" ? "original" : "translated";
            const found = searchBilingualChunks(props.chunks, query, {
                ...rules,
                activeSide: side,
            }).filter((match) => match.side !== now);
            return { side, seqs: found.map((match) => match.seq) };
        },
    });
    onCleanup(finder.dispose);
    // 译块常常比查找条晚到，来了再问一遍另一种语言
    createEffect(on(() => props.chunks, finder.changed, { defer: true }));

    const openFind = (query?: string) => {
        if (query != null) {
            // 选中的一段里有公式时，交过来的是源码，照页面上的字才查得到
            const text = finder.picked() || query;
            setSeed((last) => ({ text, seq: (last?.seq ?? 0) + 1 }));
        }
        setFinding(true);
        queueMicrotask(() => {
            findInput?.focus();
            findInput?.select();
        });
    };
    /** 焦点回到页面上，方向键和空格接着就能翻 */
    const closeFind = () => {
        if (!finding()) return;
        finder.dispatch("findbarclose", {});
        setFinding(false);
        if (props.shown) scroller.focus({ preventScroll: true });
    };

    // ---------- 语言与排版 ----------

    /** 原文在第一次要看时才写，只看译文的人不必等它 */
    const writeOriginals = () => {
        if (view() === "zh" || !page) return;
        for (const write of page.sheet.originals.values()) write();
        page.sheet.originals.clear();
    };
    createEffect(
        on(view, (view) => {
            writeOriginals();
            pane.dataset.view = view;
            finder.changed();
        }),
    );
    /** 做一次会重排的改动，读到的那一行留在原位 */
    const keep = (change: () => void) => {
        const probe = () => {
            const here = spot();
            return here ? () => heightOf(body, here) ?? undefined : undefined;
        };
        holdPlace(scroller, change, probe, focus.line());
    };
    provideLongText({
        text: () => body.textContent ?? "",
        bilingual: () => props.shown,
        layout: () => props.shown,
        hold(change) {
            if (!props.shown) {
                change();
                width = 0; // 露出来的时候重新量
                return;
            }
            keep(() => {
                change();
                measure();
            });
        },
    });

    paintSelection(
        () => scroller,
        () => article,
    );

    // ---------- 滚动、目录与进度 ----------

    let looking = 0;
    const look = () => {
        looking = 0;
        // 要去的地方还没排出来，眼前的不算
        if (!props.shown || !page || target) return;
        focus.look();
        finder.look();
        const sight = sightOf(scroller);
        seen = spot();
        const heads = entries();
        let passed = "";
        for (const { id } of heads) {
            const head = page.sheet.places.get(id);
            if (!head || head.getBoundingClientRect().top > lineY() + 4) break;
            passed = id;
        }
        setCurrent(passed || (heads[0]?.id ?? ""));
        const from = article.getBoundingClientRect().top;
        const end = page.sheet.places.get(lastMain());
        const to = end?.getBoundingClientRect().bottom;
        setProgress(
            to === undefined
                ? 0
                : Math.min(
                      Math.max(
                          (sight.top - from) /
                              Math.max(to - from - sight.height, 1),
                          0,
                      ),
                      1,
                  ),
        );
    };
    const scrolled = () => {
        looking ||= requestAnimationFrame(look);
        props.onScroll();
    };
    createEffect(
        on(createMemo(focusMode), (on) => {
            focus.set(on);
            look();
        }),
    );
    /** 焦点模式里点一段，就从那一段读起 */
    const pointed = (e: PointerEvent) => {
        if (e.button || !(e.target instanceof Element)) return;
        if (e.target.closest(".read-unit")) focus.aim(e.clientY);
    };

    /** 上一次量到的版心宽 */
    let column = 0;
    /** 上一次按什么条件安排的宽表宽式 */
    let fitted = "";
    /**
     * 版心旁边还空着多少，伸出版心的宽图也算在版心里；一行够长才两端对齐。宽表宽式按几个字宽来排，
     * 换字号时整页一起放大，这些都没变，不用再量。
     */
    const measure = () => {
        const style = getComputedStyle(article);
        const px = (name: string) => parseFloat(style.getPropertyValue(name));
        const em = px("font-size") || 1;
        const bleed = px("--read-bleed") || 0;
        column = article.offsetWidth;
        setRoom((scroller.clientWidth - column) / 2 - bleed);
        const { align, second } = typeLook();
        const letters = column / (view() === "side" ? 2 : 1) / em;
        pane.dataset.align =
            align !== "auto" ? align : letters >= EVEN ? "han" : "start";
        const now = [column, bleed, px("letter-spacing") || 0]
            .map((size) => (size / em).toFixed(2))
            .concat(style.fontFamily, style.fontWeight, view(), `${second}`)
            .join();
        if (now === fitted) return;
        fitted = now;
        fitWide([body]);
    };

    let width = 0;
    const resized = () => {
        if (!scroller.clientWidth) return;
        // 样式表晚到时，版心比窗口晚一步才变窄
        const same =
            scroller.clientWidth === width && article.offsetWidth === column;
        if (same) return;
        width = scroller.clientWidth;
        measure();
        if (!page) return;
        // 还停在题目那里，就不用动
        if (seen && !atStart(seen)) target ??= seen;
        land();
    };
    /** 少见的公式字体用到时才去取，取来后表格会变宽 */
    const inked = () => {
        if (page && props.shown && outgrown(body)) keep(() => fitWide([body]));
    };
    onMount(() => {
        const watch = new ResizeObserver(resized);
        watch.observe(scroller);
        // 量宽表会改变正文的高，盯着正文自己会在同一帧里再被叫醒一次
        watch.observe(gauge);
        onCleanup(() => watch.disconnect());
        document.fonts?.addEventListener("loadingdone", inked);
        onCleanup(() =>
            document.fonts?.removeEventListener("loadingdone", inked),
        );

        const handle: ReadingHandle = {
            get el() {
                return scroller;
            },
            bodyEl: () => body,
            spot: () => (props.shown ? spot() : seen),
            goTo(next) {
                target = next;
                // 藏着的时候量不出高度，露出来再过去
                if (page && props.shown) land(restY());
            },
            openFind,
            escOpen: (layer) => layer === "find" && finding(),
            escClose(layer) {
                if (layer === "find") closeFind();
            },
        };
        props.onReady(handle);
        onCleanup(() => props.onDispose(handle));
    });

    createEffect(
        on(
            () => props.shown,
            (shown) => {
                if (!shown) return closeFind();
                resized();
                if (page) land();
                look();
                scroller.focus({ preventScroll: true });
            },
            { defer: true },
        ),
    );

    // ---------- 翻屏 ----------

    const lineHeight = () => parseFloat(getComputedStyle(article).lineHeight);
    const onKey = (e: KeyboardEvent) => {
        if (!props.shown || e.defaultPrevented || e.metaKey || e.altKey) return;
        if (e.ctrlKey || composing(e) || typing(e.target) || overlayOpen())
            return;
        const at = e.target instanceof Element ? e.target : null;
        const space = e.key === " ";
        // 焦点在按钮或链接上时，空格是按下它
        if (space && at?.closest("button, a, summary, [role='button']")) return;
        const direction =
            e.key === "PageDown" || (space && !e.shiftKey)
                ? 1
                : e.key === "PageUp" || (space && e.shiftKey)
                  ? -1
                  : 0;
        if (!direction) return;
        e.preventDefault();
        if (space && focusMode()) focus.step(direction, lineHeight());
        else focus.aim(turn(scroller, direction, lineHeight()) + 1);
    };
    onMount(() => {
        document.addEventListener("keydown", onKey);
        onCleanup(() => document.removeEventListener("keydown", onKey));
    });

    /** 目录里点一节：标题停在顶上 */
    const pick = (id: string) => {
        const head = page?.sheet.places.get(id);
        if (!head) return;
        bringToTop(scroller, head);
        focus.aim(sightOf(scroller).top + INSET + 1);
        scroller.focus({ preventScroll: true });
    };

    /** 没排出来的一段：去看它的原文 */
    const onBodyClick = ({ target }: MouseEvent) => {
        if (!page || !(target instanceof Element)) return;
        const lost = target.closest("button")?.closest(".read-lost");
        if (!lost) return;
        const { top } = lost.getBoundingClientRect();
        props.onPanes("original", spotAt(page.tops, top) ?? undefined);
    };

    return (
        <section
            ref={(node) => (pane = node)}
            class="pane pane-reading read-type"
            style={{ display: props.shown ? "" : "none" }}
        >
            <div
                ref={(node) => (scroller = node)}
                class="read-scroll"
                tabindex="0"
                role="region"
                aria-label={props.title}
                aria-busy={!ready() && !stopped()}
                on:scroll={{ handleEvent: scrolled, passive: true }}
                on:pointerdown={pointed}
            >
                <article
                    ref={(node) => (article = node)}
                    class="read-page ty-sheet"
                    classList={{ ready: ready() }}
                >
                    <div ref={(node) => (gauge = node)} />
                    <Show when={doc()}>
                        {(shown) => (
                            <Masthead
                                doc={shown()}
                                english={view() === "en"}
                                arxivId={props.arxivId}
                                fallback={props.title}
                            />
                        )}
                    </Show>
                    <div
                        ref={(node) => (body = node)}
                        class="read-body"
                        on:click={onBodyClick}
                    />
                </article>
            </div>
            <FindBar
                eventBus={() => finder}
                open={finding()}
                querySeed={seed()}
                inputRef={(node) => (findInput = node)}
                onClose={closeFind}
            />
            <Show when={ready() && entries().length > 1}>
                <Contents
                    entries={entries()}
                    lang={view() === "en" ? "en" : "zh"}
                    current={current()}
                    progress={progress()}
                    room={room()}
                    onPick={pick}
                />
            </Show>
            <Show when={!ready() && !stopped() && slow()}>
                <div class="read-wait" role="status" aria-label={rd.loading}>
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                </div>
            </Show>
            <Show when={stopped()}>
                {(why) => (
                    <Stop
                        why={why()}
                        busy={props.reflow.busy()}
                        onRetry={() => props.reflow.retry()}
                        onPanes={() => props.onPanes("translated")}
                    />
                )}
            </Show>
        </section>
    );
}
