// 页内查找条，和 pdf.js 的查找控制器用同一套事件。

import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js";
import Icon from "../../components/Icon";
import { t } from "../../i18n";
import { composing } from "../../ui/keys";
import { FIND_STATE, findCountText, type FindCount } from "../logic/paneUtils";

export interface EventBusLike {
    on(ev: string, fn: (e: object) => void): void;
    off(ev: string, fn: (e: object) => void): void;
    dispatch(ev: string, data: object): void;
}

export default function FindBar(props: {
    eventBus(): EventBusLike | null | undefined;
    open: boolean;
    inputRef?(el: HTMLInputElement): void;
    onClose(): void;
}) {
    const [query, setQuery] = createSignal("");
    const [count, setCount] = createSignal<FindCount | null>(null);
    const [state, setState] = createSignal<number | null>(null);
    const [hlAll, setHlAll] = createSignal(true);
    const [matchCase, setMatchCase] = createSignal(false);
    const [entireWord, setEntireWord] = createSignal(false);
    const [matchDiac, setMatchDiac] = createSignal(false);

    let debTimer = 0;
    const DEBOUNCE_MS = 250;
    onCleanup(() => window.clearTimeout(debTimer));

    const emit = (type?: string, findPrevious = false) => {
        window.clearTimeout(debTimer);
        debTimer = 0;
        const bus = props.eventBus();
        if (!bus || !props.open) return;
        bus.dispatch("find", {
            type,
            query: query(),
            phraseSearch: true,
            caseSensitive: matchCase(),
            entireWord: entireWord(),
            highlightAll: hlAll(),
            matchDiacritics: matchDiac(),
            findPrevious,
        });
    };

    const emitDebounced = () => {
        window.clearTimeout(debTimer);
        debTimer = window.setTimeout(() => emit(), DEBOUNCE_MS);
    };

    createEffect(() => {
        const bus = props.eventBus();
        if (!bus) return;
        const onCount = (e: object) =>
            setCount((e as { matchesCount: FindCount }).matchesCount);
        const onState = (e: object) => {
            const d = e as { state: number; matchesCount?: FindCount };
            setState(d.state);
            if (d.matchesCount) setCount(d.matchesCount);
        };
        bus.on("updatefindmatchescount", onCount);
        bus.on("updatefindcontrolstate", onState);
        onCleanup(() => {
            bus.off("updatefindmatchescount", onCount);
            bus.off("updatefindcontrolstate", onState);
        });
    });

    const close = () => {
        window.clearTimeout(debTimer);
        debTimer = 0;
        props.eventBus()?.dispatch("findbarclose", {});
        setCount(null);
        setState(null);
        props.onClose();
    };

    let wasOpen = false;
    createEffect(() => {
        const now = props.open;
        untrack(() => {
            if (now && !wasOpen && query()) emit();
            else if (!now && wasOpen) {
                setCount(null);
                setState(null);
            }
            wasOpen = now;
        });
    });

    const onKeyDown = (e: KeyboardEvent) => {
        // 用回车选定拼音候选词时，字还没打完
        if (composing(e)) return;
        if (e.key === "Enter") {
            e.preventDefault();
            emit("again", e.shiftKey);
        }
    };

    const notFound = () => state() === FIND_STATE.notFound && query() !== "";

    return (
        <Show when={props.open}>
            <div class="findbar" role="search">
                <div class="fb-row">
                    <input
                        ref={(el) => props.inputRef?.(el)}
                        type="text"
                        class="fb-input"
                        classList={{ notfound: notFound() }}
                        placeholder={t.pane.findPlaceholder}
                        aria-label={t.pane.find}
                        value={query()}
                        onInput={(e) => {
                            setQuery(e.currentTarget.value);
                            emitDebounced();
                        }}
                        onKeyDown={onKeyDown}
                    />
                    <button
                        type="button"
                        class="fb-btn"
                        title={t.pane.findPrev}
                        aria-label={t.pane.findPrev}
                        disabled={!query()}
                        onClick={() => emit("again", true)}
                    >
                        <Icon name="arrowUp" size={14} />
                    </button>
                    <button
                        type="button"
                        class="fb-btn"
                        title={t.pane.findNext}
                        aria-label={t.pane.findNext}
                        disabled={!query()}
                        onClick={() => emit("again")}
                    >
                        <Icon name="arrowDown" size={14} />
                    </button>
                    <span class="fb-count" aria-live="polite">
                        {findCountText(
                            state(),
                            count(),
                            query() ? t.pane.findNone : "",
                        )}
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
                                emit("highlightallchange");
                            }}
                        />
                        {t.pane.highlightAll}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={matchCase()}
                            onChange={(e) => {
                                setMatchCase(e.currentTarget.checked);
                                emit();
                            }}
                        />
                        {t.pane.matchCase}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={entireWord()}
                            onChange={(e) => {
                                setEntireWord(e.currentTarget.checked);
                                emit();
                            }}
                        />
                        {t.pane.entireWord}
                    </label>
                    <label>
                        <input
                            type="checkbox"
                            checked={matchDiac()}
                            onChange={(e) => {
                                setMatchDiac(e.currentTarget.checked);
                                emit();
                            }}
                        />
                        {t.pane.matchDiacritics}
                    </label>
                </div>
            </div>
        </Show>
    );
}
