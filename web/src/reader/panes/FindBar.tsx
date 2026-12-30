// 页内查找条，分页的 PDF 和重排的正文共用：文档那一头都照 pdf.js 查找控制器的事件来。
// 给了译块就在原文和译文里一起查，列出命中的段落，点哪一段就去哪一段；译块里没有的，比如图里
// 的字，再交给文档自己去找。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    on,
    onCleanup,
    Show,
    untrack,
} from "solid-js";
import type { DualChunk } from "../../api/client";
import Icon from "../../components/Icon";
import { t } from "../../i18n";
import { composing } from "../../ui/keys";
import type { DocId } from "../logic/alignment";
import {
    searchBilingualChunks,
    type BilingualMatch,
} from "../logic/bilingualSearch";
import type { FindRules } from "../logic/findText";
import { FIND_STATE, findCountText, type FindCount } from "../logic/paneUtils";
import type { SeqPosMap } from "../pdf/pdfSeq";
import { fb } from "./findStrings";
import "./findbar.css";

export interface EventBusLike {
    on(ev: string, fn: (e: object) => void): void;
    off(ev: string, fn: (e: object) => void): void;
    dispatch(ev: string, data: object): void;
}

/** 从选区带来的词；`seq` 每次加一，同一个词再查一次也算新的 */
export interface FindQuerySeed {
    text: string;
    seq: number;
}

export interface FindOptions extends Required<FindRules> {
    highlightAll: boolean;
}

// ---------------------------------------------------------------- PDF 那一头

type ScrollToMatch = (...args: unknown[]) => void;
/** PDFFindController 带动页面的两处：滚到命中的字，还没画出来的先翻到那一页 */
interface FindMoves {
    scrollMatchIntoView?: ScrollToMatch;
    _linkService?: object;
}
const ownMoves = new WeakMap<object, FindMoves>();

/** 照样答现在是第几页，只是翻不动 */
const stillPages = (links: object): object =>
    new Proxy(links, {
        get: (own, name) => Reflect.get(own, name, own) as unknown,
        set: (own, name, value) =>
            name === "page" || Reflect.set(own, name, value, own),
    });

/** 从列表里跳段落时，不让 PDFFindController 自己滚到别处；关掉或改由它来找时恢复 */
export function setPdfFindScrollSuppressed(
    controller: object | null | undefined,
    suppressed: boolean,
): void {
    if (!controller) return;
    const target = controller as FindMoves;
    const own = ownMoves.get(controller);
    if (suppressed) {
        const { scrollMatchIntoView, _linkService } = target;
        if (own || typeof scrollMatchIntoView !== "function") return;
        ownMoves.set(controller, { scrollMatchIntoView, _linkService });
        target.scrollMatchIntoView = () => {};
        if (_linkService) target._linkService = stillPages(_linkService);
    } else if (own) {
        Object.assign(target, own);
        ownMoves.delete(controller);
    }
}

/** 在一栏 PDF 里标出命中的字，不滚动；词是空的就撤掉 */
export function highlightPdf(
    pdf: { eventBus: EventBusLike; findController: object },
    query: string,
    options: FindOptions,
): void {
    setPdfFindScrollSuppressed(pdf.findController, !!query);
    if (query)
        pdf.eventBus.dispatch("find", {
            query,
            phraseSearch: true,
            ...options,
            findPrevious: false,
        });
    else pdf.eventBus.dispatch("findbarclose", {});
}

// ---------------------------------------------------------------- 查找条

const DEBOUNCE_MS = 250;
/** 列表一次最多画这么多行，跟着当前的那一段往后换 */
const LISTED = 100;

export default function FindBar(props: {
    eventBus(): EventBusLike | null | undefined;
    open: boolean;
    inputRef?(el: HTMLInputElement): void;
    onClose(): void;
    querySeed?: FindQuerySeed | null;
    /** 给了就在两种语言的译块里查 */
    chunks?: readonly DualChunk[];
    seqpos?: SeqPosMap | null;
    activeSide?: DocId;
    /** 去列表里的这一段 */
    onJumpMatch?(match: BilingualMatch, query: string): void;
    /** 把两栏里的命中处标出来，见 `highlightPdf`；词是空的就撤掉 */
    onHighlightPdf?(query: string, options: FindOptions): void;
    /** 译块里没有，轮到文档自己找之前 */
    onBeforeFallbackFind?(): void;
}) {
    const [query, setQuery] = createSignal("");
    const [count, setCount] = createSignal<FindCount | null>(null);
    const [state, setState] = createSignal<number | null>(null);
    /** 眼前这种语言里没有，是在这一侧找到的 */
    const [elsewhere, setElsewhere] = createSignal<DocId>();
    const [hlAll, setHlAll] = createSignal(true);
    const [matchCase, setMatchCase] = createSignal(false);
    const [entireWord, setEntireWord] = createSignal(false);
    const [matchDiac, setMatchDiac] = createSignal(false);
    let results: HTMLDivElement | undefined;

    const rules = (): Required<FindRules> => ({
        caseSensitive: matchCase(),
        entireWord: entireWord(),
        matchDiacritics: matchDiac(),
    });
    const options = (): FindOptions => ({
        ...rules(),
        highlightAll: hlAll(),
    });

    // ---------- 译块里的命中 ----------

    const bilingual = createMemo(() => !!props.chunks?.length);
    const matches = createMemo<BilingualMatch[]>(() =>
        props.open && bilingual()
            ? searchBilingualChunks(props.chunks, query(), {
                  ...rules(),
                  seqpos: props.seqpos,
                  activeSide: props.activeSide,
              })
            : [],
    );
    const [picked, setPicked] = createSignal(0);
    /** 已经跳到 `picked` 那一段；刚查完时还停在原处 */
    let arrived = false;
    /** 译块里没有，已经让文档自己找过一次 */
    let handedOver = false;
    const at = () => Math.min(picked(), matches().length - 1);
    const first = createMemo(
        () => Math.floor(Math.max(at(), 0) / LISTED) * LISTED,
    );
    const listed = createMemo(() => matches().slice(first(), first() + LISTED));

    const jumpTo = (index: number) => {
        const match = matches()[index];
        if (!match) return;
        setPicked(index);
        arrived = true;
        queueMicrotask(() =>
            results
                ?.querySelector(".active")
                ?.scrollIntoView?.({ block: "nearest" }),
        );
        props.onJumpMatch?.(match, query().trim());
    };

    // ---------- 让文档去找 ----------

    let timer = 0;
    const settle = () => {
        window.clearTimeout(timer);
        timer = 0;
    };

    const emit = (type?: string, findPrevious = false) => {
        settle();
        const bus = props.eventBus();
        if (!bus || !props.open) return;
        bus.dispatch("find", {
            type,
            query: query(),
            phraseSearch: true,
            ...options(),
            findPrevious,
        });
    };
    const highlight = () => {
        settle();
        if (props.open) props.onHighlightPdf?.(query().trim(), options());
    };
    /** 现在就按输入框里的词查 */
    const search = (type?: string) => (bilingual() ? highlight() : emit(type));

    const changed = () => {
        setPicked(0);
        arrived = handedOver = false;
    };
    const take = (text: string) => {
        setQuery(text);
        changed();
        settle();
        if (bilingual()) {
            setCount(null);
            setState(null);
            if (!text.trim()) return highlight();
        }
        timer = window.setTimeout(() => search(), DEBOUNCE_MS);
    };
    /** 换一条规则，马上重查 */
    const rule = (set: (on: boolean) => void, on: boolean) => {
        set(on);
        changed();
        search();
    };

    const step = (back = false) => {
        const total = matches().length;
        if (total) {
            if (timer) highlight();
            const from = arrived ? at() : back ? total : -1;
            jumpTo((from + (back ? -1 : 1) + total) % total);
            return;
        }
        // 刚才只标了字没有滚动，头一次要停在第一处，不是第二处
        const fresh = bilingual() && !handedOver;
        if (bilingual()) props.onBeforeFallbackFind?.();
        handedOver = true;
        emit(fresh ? undefined : "again", back);
    };

    createEffect(() => {
        const bus = props.eventBus();
        if (!bus) return;
        const onCount = (e: object) =>
            setCount((e as { matchesCount: FindCount }).matchesCount);
        const onState = (e: object) => {
            const d = e as {
                state: number;
                matchesCount?: FindCount;
                elsewhere?: DocId;
            };
            setState(d.state);
            setElsewhere(d.elsewhere);
            if (d.matchesCount) setCount(d.matchesCount);
        };
        bus.on("updatefindmatchescount", onCount);
        bus.on("updatefindcontrolstate", onState);
        onCleanup(() => {
            bus.off("updatefindmatchescount", onCount);
            bus.off("updatefindcontrolstate", onState);
        });
    });

    // ---------- 打开与关上 ----------

    /** 不管从哪里关上，另一栏里标着的也要撤掉 */
    const leave = () => {
        settle();
        if (bilingual()) props.onHighlightPdf?.("", options());
    };
    const forget = () => {
        setCount(null);
        setState(null);
        setElsewhere(undefined);
        changed();
    };
    const close = () => {
        settle();
        props.eventBus()?.dispatch("findbarclose", {});
        forget();
        props.onClose();
    };

    let wasOpen = false;
    let lastSeed: number | undefined;
    createEffect(() => {
        const seed = props.querySeed;
        if (!seed || seed.seq === lastSeed) return;
        lastSeed = seed.seq;
        untrack(() => {
            setQuery(seed.text);
            changed();
            if (wasOpen) search();
        });
    });
    createEffect(() => {
        const now = props.open;
        untrack(() => {
            if (now && !wasOpen && query()) search();
            else if (!now && wasOpen) {
                leave();
                forget();
            }
            wasOpen = now;
        });
    });
    // 对照文件常常比查找条晚到，来了就把已经打好的词在两种语言里补查一遍
    createEffect(
        on(
            bilingual,
            (now) => {
                if (!now || !wasOpen || !query().trim()) return;
                changed();
                highlight();
            },
            { defer: true },
        ),
    );
    onCleanup(() => {
        if (wasOpen) leave();
        settle();
    });

    const onKeyDown = (e: KeyboardEvent) => {
        // 用回车选定拼音候选词时，字还没打完
        if (composing(e)) return;
        if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey);
        }
    };

    const missing = () => {
        if (!query().trim() || matches().length) return false;
        if (bilingual() && !props.eventBus()) return true;
        return state() === FIND_STATE.notFound;
    };
    const tally = () => {
        const total = matches().length;
        if (total) return `${at() + 1} / ${total}`;
        if (missing()) return t.pane.findNone;
        return query() ? findCountText(state(), count(), "") : "";
    };

    return (
        <Show when={props.open}>
            <div class="findbar" role="search">
                <div class="fb-row">
                    <input
                        ref={(el) => props.inputRef?.(el)}
                        type="text"
                        class="fb-input"
                        classList={{ notfound: missing() }}
                        placeholder={
                            bilingual()
                                ? fb.placeholder
                                : t.pane.findPlaceholder
                        }
                        aria-label={t.pane.find}
                        value={query()}
                        onInput={(e) => {
                            // 拼音还没选定，等 compositionend
                            if (!e.isComposing) take(e.currentTarget.value);
                        }}
                        onCompositionEnd={(e) => take(e.currentTarget.value)}
                        onKeyDown={onKeyDown}
                    />
                    <button
                        type="button"
                        class="fb-btn"
                        title={t.pane.findPrev}
                        aria-label={t.pane.findPrev}
                        disabled={!query()}
                        onClick={() => step(true)}
                    >
                        <Icon name="arrowUp" size={14} />
                    </button>
                    <button
                        type="button"
                        class="fb-btn"
                        title={t.pane.findNext}
                        aria-label={t.pane.findNext}
                        disabled={!query()}
                        onClick={() => step()}
                    >
                        <Icon name="arrowDown" size={14} />
                    </button>
                    <span class="fb-count" aria-live="polite">
                        {tally()}
                    </span>
                    <button
                        type="button"
                        class="fb-btn"
                        title={t.pane.findClose}
                        aria-label={t.pane.findClose}
                        onClick={close}
                    >
                        <Icon name="close" size={14} />
                    </button>
                </div>
                <div class="fb-opts">
                    <label>
                        <input
                            type="checkbox"
                            checked={hlAll()}
                            onChange={(e) => {
                                setHlAll(e.currentTarget.checked);
                                search("highlightallchange");
                            }}
                        />
                        {t.pane.highlightAll}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={matchCase()}
                            onChange={(e) =>
                                rule(setMatchCase, e.currentTarget.checked)
                            }
                        />
                        {t.pane.matchCase}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={entireWord()}
                            onChange={(e) =>
                                rule(setEntireWord, e.currentTarget.checked)
                            }
                        />
                        {t.pane.entireWord}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={matchDiac()}
                            onChange={(e) =>
                                rule(setMatchDiac, e.currentTarget.checked)
                            }
                        />
                        {t.pane.matchDiacritics}
                    </label>
                </div>
                <Show when={elsewhere()}>
                    {(side) => <p class="fb-note">{fb.elsewhere[side()]}</p>}
                </Show>
                <Show when={listed().length}>
                    <div
                        ref={(el) => (results = el)}
                        class="fb-results"
                        role="listbox"
                        aria-label={fb.results}
                    >
                        <For each={listed()}>
                            {(match, index) => {
                                const mine = () => first() + index();
                                return (
                                    <button
                                        type="button"
                                        role="option"
                                        class="fb-hit-row"
                                        classList={{ active: mine() === at() }}
                                        aria-selected={mine() === at()}
                                        onClick={() => jumpTo(mine())}
                                    >
                                        <span class="fb-hit-page">
                                            {match.page != null
                                                ? `P.${match.page}`
                                                : `#${match.seq + 1}`}
                                        </span>
                                        <span class="fb-hit-snip">
                                            {match.snippet.slice(
                                                0,
                                                match.matchStart,
                                            )}
                                            <mark class="fb-hit-mark">
                                                {match.snippet.slice(
                                                    match.matchStart,
                                                    match.matchEnd,
                                                )}
                                            </mark>
                                            {match.snippet.slice(
                                                match.matchEnd,
                                            )}
                                        </span>
                                    </button>
                                );
                            }}
                        </For>
                    </div>
                </Show>
            </div>
        </Show>
    );
}
