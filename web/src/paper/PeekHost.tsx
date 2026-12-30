// PeekHost —— 全站唯一的论文速览。挂在应用根部，由 peekPaper() 打开。
// 与访达的快速查看一样：空格开合，方向键换篇，面板的大小不变。

import {
    createEffect,
    createMemo,
    createSignal,
    ErrorBoundary,
    on,
    onCleanup,
    Show,
    untrack,
} from "solid-js";
import type { PaperCard } from "../api/client";
import { showTopic } from "../explore/charts/chart";
import {
    alphaxivOf,
    closePeek,
    loadSaved,
    onlyOnAlphaxiv,
    openPaper,
    peek,
    readableTask,
    stepPeek,
    titleOf,
    toggleSaved,
    translatePaper,
    type Peek,
} from "../explore/papers";
import { currentLang } from "../i18n";
import { hrefOf, navigate, route } from "../router";
import { toast } from "../stores/toastStore";
import { matches } from "../ui/commands";
import { singleKeys } from "../ui/keys";
import Sheet from "../ui/Sheet";
import { fetchFaces, fetchGuide, forget, isReady, prepare } from "./glance";
import PeekBody from "./PeekBody";
import { frameOf } from "./peekFrame";
import { s } from "./strings";

/** 按住空格超过这么久算「看一眼」，松手就收起 */
const GLANCE_MS = 250;
/** 内容还没取到时最多等这么久，过后先放剪纸封面 */
const HOLD_MS = 120;
/** 在一篇上停这么久才去取，连着换篇时路过的不取 */
const REST_MS = 60;
/** 首页取图的上限，与接口一致 */
const MOST_PX = 2400;

const viewport = () => ({ width: innerWidth, height: innerHeight });

function Host() {
    let dismiss = closePeek;
    let piece: HTMLElement | undefined;
    const [view, setView] = createSignal(viewport());
    const frame = createMemo(() => frameOf(view()));
    const px = createMemo(() =>
        Math.min(
            MOST_PX,
            Math.round(frame().page * (window.devicePixelRatio || 1)),
        ),
    );
    /** 眼前显示的那一篇。内容取好才换上，最多等 HOLD_MS */
    const [shown, setShown] = createSignal<Peek>();
    const last = createMemo<Peek | undefined>((before) => shown() ?? before);
    const active = createMemo(() => !!peek());

    let overdue: number | undefined;
    const show = () => {
        window.clearTimeout(overdue);
        overdue = undefined;
        setShown(peek());
    };
    createEffect(
        on(peek, (next) => {
            if (!next) {
                show();
                forget();
                return;
            }
            if (isReady(next.paper, px())) return show();
            overdue ??= window.setTimeout(show, HOLD_MS);
            const rest = window.setTimeout(
                () => {
                    void prepare(next.paper, px()).then(
                        () => peek() === next && show(),
                    );
                },
                shown() ? REST_MS : 0,
            );
            onCleanup(() => window.clearTimeout(rest));
        }),
    );
    // 眼前这篇妥当了，再取它的另一面和旁边几篇
    createEffect(() => {
        const item = shown();
        const at = px();
        if (!item) return;
        const rest = window.setTimeout(() => {
            const near = untrack(() => peek()?.step?.near?.() ?? []);
            void (async () => {
                await prepare(item.paper, at);
                if (shown() !== item) return;
                void fetchGuide(item.paper);
                await fetchFaces(item.paper, at);
                for (const paper of near) {
                    if (shown() !== item) return;
                    await prepare(paper, at);
                }
            })();
        }, REST_MS);
        onCleanup(() => window.clearTimeout(rest));
    });

    const open = (paper: PaperCard) => {
        if (onlyOnAlphaxiv(paper))
            return void window.open(alphaxivOf(paper), "_blank", "noopener");
        closePeek();
        if (readableTask(paper)) openPaper(paper);
        else translatePaper(paper);
    };
    /** 收起后焦点落到最后看的那一篇，接着用方向键从它走 */
    const close = () => {
        const stop = peek()?.origin?.querySelector<HTMLElement>("[data-roam]");
        closePeek();
        stop?.focus({ preventScroll: true });
    };

    // 速览讲的是底下那一处的论文，去了别处就收起。星图里换篇时地址也跟着变，不算
    const place = createMemo(() => {
        const at = route();
        return at.page === "atlas" ? at.page : hrefOf(at);
    });
    createEffect(on(place, closePeek, { defer: true }));

    /** 空格按着还没松 */
    let space = false;
    const track = ({ key, type }: KeyboardEvent) => {
        if (key === " ") space = type === "keydown";
    };
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
    onCleanup(() => {
        window.removeEventListener("keydown", track, true);
        window.removeEventListener("keyup", track, true);
    });

    createEffect(() => {
        if (!active()) return;
        void loadSaved();
        setView(viewport());
        const since = performance.now();
        /** 是按着空格打开的，还没松手 */
        let held = space;
        const leave = () => (shown() ? dismiss() : closePeek());
        const down = (e: KeyboardEvent) => {
            // 打开速览的那一下按键接着就传到这里，别处已经用掉了
            if (e.defaultPrevented) return;
            const on = e.target instanceof Element ? e.target : null;
            // 分段控件自己用方向键，弹出的小面板里的按键也不归这里
            if (on?.closest("input, textarea, [role='radiogroup'], [popover]"))
                return;
            const pressing = on?.closest("a[href], button");
            const plain = !(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey);
            const paper = peek()!.paper;
            if (plain && stepPeek(e.key)) e.preventDefault();
            else if (plain && e.key === " " && !pressing) {
                e.preventDefault();
                if (!e.repeat) leave();
            } else if (plain && e.key === "Enter" && !pressing) {
                e.preventDefault();
                // 打开速览的那一下还按着时不算
                if (!e.repeat) open(paper);
            } else if (
                matches(e, "S") &&
                singleKeys.get() === "on" &&
                !onlyOnAlphaxiv(paper)
            ) {
                e.preventDefault();
                void toggleSaved(paper);
            }
        };
        const up = (e: KeyboardEvent) => {
            if (e.key !== " " || !held) return;
            held = false;
            if (performance.now() - since >= GLANCE_MS) leave();
        };
        const resize = () => setView(viewport());
        window.addEventListener("keydown", down);
        window.addEventListener("keyup", up);
        window.addEventListener("resize", resize);
        onCleanup(() => {
            window.removeEventListener("keydown", down);
            window.removeEventListener("keyup", up);
            window.removeEventListener("resize", resize);
        });
    });
    /** 来处是一整条时，对着它的封面 */
    const origin = () => {
        const from = peek()?.origin;
        return from?.querySelector(".paper-face") ?? from;
    };
    return (
        <Sheet
            open={!!shown()}
            onClose={close}
            closer={(leave) => (dismiss = leave)}
            origin={origin}
            match={() => piece}
            label={titleOf(last()!.paper, currentLang() === "zh")}
            class="peek-sheet"
            style={{
                "--sheet-width": `${frame().width}px`,
                "--peek-height": `${frame().height}px`,
                "--peek-stage": `${frame().stage}px`,
                "--peek-page": `${frame().page}px`,
            }}
        >
            <Show when={last()}>
                {(item) => (
                    <PeekBody
                        paper={item().paper}
                        frame={frame()}
                        px={px()}
                        piece={(el) => (piece = el)}
                        onOpen={() => open(item().paper)}
                        onAsk={() => {
                            closePeek();
                            navigate({
                                page: "ask",
                                scope: [item().paper.key],
                            });
                        }}
                        onTopic={(topic) => {
                            closePeek();
                            showTopic(topic);
                        }}
                    />
                )}
            </Show>
        </Sheet>
    );
}

/** 速览出了错只收起它自己，不连累整个窗口 */
export default function PeekHost() {
    return (
        <ErrorBoundary
            fallback={(cause, reset) => {
                console.error(cause);
                queueMicrotask(() => {
                    closePeek();
                    reset();
                    toast.err(s.broken, { key: "peek-broken" });
                });
                return null;
            }}
        >
            <Host />
        </ErrorBoundary>
    );
}
