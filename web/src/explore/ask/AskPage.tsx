// 提问：向自己的论文库提问，回答排成一篇有图有出处的文章。
// 没有提问时是首页；问了以后，问题变成标题，输入框滑到底部，随时可以接着问。

import {
    createEffect,
    createMemo,
    createSignal,
    Index,
    on,
    onCleanup,
    Show,
} from "solid-js";
import type { PaperCard } from "../../api/client";
import type { BlockContext } from "../../blocks/BlockView";
import { copyText } from "../../blocks/capture";
import Icon from "../../components/Icon";
import { isLive } from "../../insight/reading";
import { keepTime } from "../../library/when";
import { navigate, route } from "../../router";
import { holdPlace } from "../../typography/hold";
import { provideLongText } from "../../typography/settings";
import TypeButton from "../../typography/TypeButton";
import { provideCommands, type Command } from "../../ui/commands";
import { Empty } from "../../ui/controls";
import { showMenu } from "../../ui/menu";
import PageHeader from "../../ui/PageHeader";
import { loadSaved } from "../papers";
import "./ask.css";
import Composer, { type ComposerHandle } from "./Composer";
import Dock from "./Dock";
import {
    addPapers,
    clearWords,
    item,
    papers,
    setItem,
    setPapers,
    setText,
    text,
    web,
    wording,
} from "./draft";
import { createDrop } from "./drop";
import History from "./History";
import Home from "./Home";
import { cardsOf, libraryPapers, offered } from "./library";
import { tooLong } from "./Room";
import { createSession } from "./session";
import { rehearse } from "./stage";
import { s } from "./strings";
import { transcript } from "./transcript";
import Turn, { Ghost, sizeOf } from "./Turn";

/** 一段提问读不出来：服务没答应时可以再试，已经没有了的去问新的 */
function Unread(props: { missing: boolean; reason: string; onRetry(): void }) {
    return (
        <Show
            when={props.missing}
            fallback={
                <Empty title={s.unopened} text={props.reason}>
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        onClick={() => props.onRetry()}
                    >
                        {s.retry}
                    </button>
                </Empty>
            }
        >
            <Empty title={s.missing} text={s.missingWhy}>
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => navigate({ page: "ask" })}
                >
                    {s.another}
                </button>
            </Empty>
        </Show>
    );
}

/** 问过这么几次之后，步骤一开始就收成一行 */
const NOVICE = 3;

export default function AskPage() {
    let main!: HTMLElement;
    let column!: HTMLDivElement;
    let recall!: HTMLButtonElement;
    let parts: ComposerHandle | undefined;
    const session = createSession(() => {
        // 都从头看起，不留在上一篇滚到的地方
        if (main) main.scrollTop = 0;
    });
    const library = createMemo(libraryPapers);
    const cited = () => session.thread.data()?.papers ?? {};
    const choices = createMemo(() =>
        offered(Object.values(cited()), library()),
    );
    const drop = createDrop(
        () => [...choices(), ...Object.values(cited())],
        (more) => {
            addPapers(more);
            parts?.field.focus();
        },
    );
    const [listing, setListing] = createSignal(false);
    /** 这次打开页面以后问到第几问 */
    const [asked, setAsked] = createSignal(-1);
    void loadSaved();
    keepTime();
    provideLongText({
        text: () => main.textContent,
        hold: (change) => holdPlace(main, change),
    });

    const open = () => !!session.id() || !!session.pending();
    const title = () =>
        session.turns()[0]?.question ??
        session.threads()?.find(({ id }) => id === session.id())?.title ??
        "";
    const context = createMemo((): BlockContext => ({
        papers: cited(),
        // 只填进输入框，问不问由人定
        onPick: (picked) => {
            setItem(picked);
            parts?.field.focus({ preventScroll: true });
        },
    }));

    const ask = (
        question: string,
        scope = papers().map(({ key }) => key),
    ): Promise<boolean> => {
        if (session.live()) return Promise.resolve(false);
        const home = !open();
        const moves = parts && rehearse(parts);
        const sending = session.ask({ question, scope, web: web() });
        setAsked(session.turns().length - 1);
        parts?.field.focus({ preventScroll: true });
        if (home) moves?.opening(main.querySelector("h1")!);
        else moves?.following(main, column);
        return sending;
    };
    const send = async () => {
        const question = wording();
        if (!question || tooLong(question) || session.live()) return;
        const kept = { text: text(), item: item() };
        clearWords();
        // 没送出去就把字还回来，除非已经在写别的
        if ((await ask(question)) || text()) return;
        setText(kept.text);
        setItem(kept.item);
    };

    /** 名片到了就选上；这中间去了别处就算了 */
    const take = (cards: Promise<PaperCard[]>) => {
        let gone = false;
        onCleanup(() => (gone = true));
        void cards.then((list) => gone || setPapers(list));
    };
    // 带着问题来的直接开始问，只带着论文来的先替人选好
    createEffect(
        on(route, (now) => {
            if (now.page !== "ask" || now.thread) return;
            const { question, scope = [] } = now;
            if (question)
                void ask(question, scope).then((arrived) => {
                    // 没送到就留在输入框里，改一改还能再问
                    if (!arrived && !text()) setText(question);
                });
            if (scope.length) take(cardsOf(scope, choices()));
        }),
    );
    // 看着哪段提问，就接着用它当初的范围；离开它时从头选，不带进下一问
    createEffect(
        on(
            () => session.thread.data()?.id,
            (now) => {
                if (!now) return;
                const { scope, papers } = session.thread.data()!;
                take(cardsOf(scope, Object.values(papers)));
                onCleanup(() => setPapers([]));
            },
        ),
    );
    createEffect(
        on(open, (now) => {
            if (!now) queueMicrotask(() => parts?.field.focus());
        }),
    );

    const fresh = (): Command => ({
        id: "ask.new",
        label: s.fresh,
        icon: "edit",
        disabled: !open(),
        run: () => navigate({ page: "ask" }),
    });
    const copy = (): Command => ({
        id: "ask.copy",
        label: s.copy,
        icon: "copy",
        disabled: !session.turns().some(({ blocks }) => blocks.length),
        run: () => void copyText(transcript(session.turns(), context())),
    });
    const remove = (): Command => ({
        id: "ask.remove",
        label: s.remove,
        icon: "trash",
        danger: true,
        disabled: !session.id() || session.closed(),
        run: () => void session.remove({ id: session.id(), title: title() }),
    });
    provideCommands(() => ({
        subject: title() || undefined,
        commands: [
            {
                id: "ask.stop",
                label: s.stop,
                icon: "stop",
                keys: "⌘.",
                disabled: !session.live(),
                run: session.stop,
            },
            {
                id: "ask.write",
                label: s.ask,
                icon: "ask",
                keys: "/",
                rare: true,
                disabled: session.closed(),
                run: () => parts?.field.focus(),
            },
            fresh(),
            copy(),
            remove(),
        ],
    }));

    const type = (
        <Show when={open() && !session.closed()}>
            <div class="ui-tools">
                <TypeButton />
            </div>
        </Show>
    );
    const tools = (
        <div class="ui-tools">
            <button
                type="button"
                class="ui-icon"
                title={s.fresh}
                aria-label={s.fresh}
                disabled={!open()}
                onClick={() => navigate({ page: "ask" })}
            >
                <Icon name="edit" size={17} />
            </button>
            <button
                ref={(el) => (recall = el)}
                type="button"
                class="ui-icon"
                title={s.history}
                aria-label={s.history}
                aria-expanded={listing()}
                onClick={() => {
                    void session.list.refresh();
                    setListing((on) => !on);
                }}
            >
                <Icon name="history" size={17} />
            </button>
            <Show when={session.id() && !session.closed()}>
                <button
                    type="button"
                    class="ui-icon"
                    title={s.more}
                    aria-label={s.more}
                    onClick={(e) =>
                        showMenu(e.currentTarget, [copy(), "-", remove()])
                    }
                >
                    <Icon name="moreHorizontal" size={17} />
                </button>
            </Show>
        </div>
    );
    // 首页的大框和底部的胶囊是同一个，换页时跟着走
    const composer = (
        <Composer
            large={!open()}
            answering={session.live()}
            choices={choices()}
            over={drop.over()}
            ref={(handle) => (parts = handle)}
            onSend={() => void send()}
            onStop={session.stop}
        />
    );

    return (
        <main
            ref={(el) => (main = el)}
            class={`page headed ask ${open() ? sizeOf(title()) : "home"}`}
            onDragEnter={drop.accept}
            onDragOver={drop.accept}
            onDrop={drop.drop}
        >
            <Show
                when={open()}
                fallback={
                    <Home
                        session={session}
                        library={library()}
                        composer={composer}
                        tools={tools}
                        onAsk={(question) => void ask(question)}
                        onHistory={() => setListing(true)}
                    />
                }
            >
                <PageHeader title={title()} tools={[type, tools]} />
                <div class="ask-column" ref={(el) => (column = el)}>
                    <Index
                        each={session.turns()}
                        fallback={
                            <Show
                                when={session.thread.error()}
                                fallback={<Ghost />}
                            >
                                {(reason) => (
                                    <Unread
                                        missing={session.missing()}
                                        reason={reason()}
                                        onRetry={() =>
                                            void session.thread.refresh()
                                        }
                                    />
                                )}
                            </Show>
                        }
                    >
                        {(turn, i) => (
                            <Turn
                                turn={turn()}
                                context={context()}
                                untitled={i === 0}
                                fresh={i > 0 && i === asked()}
                                former={session.isFormer(turn())}
                                unfolded={
                                    isLive(turn()) &&
                                    (session.threads()?.length ?? NOVICE) <
                                        NOVICE
                                }
                                offline={
                                    !!session.thread.error() &&
                                    !session.missing()
                                }
                                onAsk={
                                    i === session.turns().length - 1
                                        ? (question) => void ask(question)
                                        : undefined
                                }
                                onResume={() => void session.resume()}
                            />
                        )}
                    </Index>
                </div>
                <Show when={!session.closed()}>
                    <Dock
                        scroller={() => main}
                        column={() => column}
                        live={session.live}
                    >
                        {composer}
                    </Dock>
                </Show>
            </Show>
            <History
                session={session}
                open={listing()}
                anchor={() => recall}
                onClose={() => setListing(false)}
            />
        </main>
    );
}
