import {
    For,
    Match,
    Show,
    Switch,
    batch,
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    type JSX,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import Dialog from "../components/Dialog";
import {
    api,
    type Evidence,
    type Insight,
    type InsightState as State,
} from "../api/client";
import "../styles/insight-panel.css";

type Task = { kind: "analyze" } | { kind: "ask"; question: string };
type Notice = { text: string; live?: boolean; detail?: string; redo?: boolean };
type PageLink = (page: number) => JSX.Element;

// 关闭面板不会中断后台任务。草稿和在途请求记在内存里，重新打开时接着显示。
const drafts = new Map<string, string>();
const tasks = new Map<string, Task>();

const POLL_MS = 1500;
const RETRY_MS = 4000;

const SUGGESTIONS = [
    "和以往方法相比，关键差别在哪里？",
    "哪条结论的证据最薄弱？",
    "想复现的话，需要准备什么？",
];

const ICONS = {
    close: "M4 4l8 8M12 4l-8 8",
    send: "M8 13V3M3.5 7.5L8 3l4.5 4.5",
    out: "M6 4h6v6M12 4l-8 8",
};

const blank = (): State => ({
    status: "empty",
    result: null,
    thread: [],
    error: "",
});
const isActive = (status: State["status"]) =>
    status === "queued" || status === "running";
const reason = (e: unknown) =>
    e instanceof Error && e.message ? e.message : "请求没有成功";
const pagesOf = (items: readonly Evidence[]) =>
    Array.from(new Set(items.map((item) => item.page))).sort((a, b) => a - b);

function Icon(props: { d: string }) {
    return (
        <svg class="ip-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d={props.d} />
        </svg>
    );
}

function Blank(props: {
    title: string;
    reading?: boolean;
    children: JSX.Element;
}) {
    return (
        <div class="ip-blank">
            <div
                class="ip-sheet"
                classList={{ "is-reading": props.reading }}
                aria-hidden="true"
            >
                <i />
                <i />
                <i />
                <i />
                <i />
            </div>
            <h3>{props.title}</h3>
            {props.children}
        </div>
    );
}

function Quote(props: { item: Evidence; link: PageLink }) {
    return (
        <figure class="ip-quote">
            <blockquote lang="en">
                <mark>{props.item.quote}</mark>
            </blockquote>
            <figcaption>{props.link(props.item.page)}</figcaption>
        </figure>
    );
}

function Compare(props: { problem: string; method: string }) {
    const [open, setOpen] = createSignal(false);
    const [long, setLong] = createSignal(false);
    let box: HTMLDivElement | undefined;

    const measure = () => {
        if (!box || open()) return;
        const texts = Array.from(box.querySelectorAll("p"));
        setLong(texts.some((p) => p.scrollHeight > p.clientHeight + 2));
    };

    onMount(() => {
        const watcher = new ResizeObserver(measure);
        if (box) watcher.observe(box);
        onCleanup(() => watcher.disconnect());
    });
    createEffect(
        on([() => props.problem, () => props.method], measure, { defer: true }),
    );

    return (
        <section class="ip-compare" classList={{ "is-open": open() }}>
            <div
                class="ip-pair"
                ref={(el) => {
                    box = el;
                }}
            >
                <div>
                    <h3 class="ip-label">要解决的问题</h3>
                    <p>{props.problem}</p>
                </div>
                <div>
                    <h3 class="ip-label">这篇的做法</h3>
                    <p>{props.method}</p>
                </div>
            </div>
            <Show when={long()}>
                <button
                    type="button"
                    class="ip-text"
                    aria-expanded={open()}
                    onClick={() => setOpen(!open())}
                >
                    {open() ? "收起" : "展开全部"}
                </button>
            </Show>
        </section>
    );
}

function Findings(props: { items: Insight["findings"]; link: PageLink }) {
    const [picked, setPicked] = createSignal(0);
    const current = () => Math.min(picked(), props.items.length - 1);
    const pages = createMemo(() =>
        pagesOf(props.items.map((item) => item.evidence)),
    );
    const last = () => Math.max(...pages());

    return (
        <section>
            <header class="ip-head">
                <h3 class="ip-label">主要结论与原文依据</h3>
                <Show
                    when={pages().length > 1}
                    fallback={<small>摘录都来自第 {pages()[0]} 页</small>}
                >
                    <div class="ip-map" aria-hidden="true">
                        <span>第 1 页</span>
                        <div>
                            <For each={pages()}>
                                {(page) => (
                                    <i
                                        classList={{
                                            on:
                                                props.items[current()]?.evidence
                                                    .page === page,
                                        }}
                                        style={{
                                            left: `${((page - 1) / (last() - 1)) * 100}%`,
                                        }}
                                    />
                                )}
                            </For>
                        </div>
                        <span>第 {last()} 页</span>
                    </div>
                </Show>
            </header>
            <ol
                class="ip-findings"
                role="list"
                style={{ "--rows": props.items.length }}
            >
                <For each={props.items}>
                    {(item, i) => (
                        <li>
                            <button
                                type="button"
                                class="ip-claim"
                                aria-expanded={current() === i()}
                                onClick={() => setPicked(i())}
                            >
                                <b>{i() + 1}</b>
                                <span>{item.claim}</span>
                                <small>第 {item.evidence.page} 页</small>
                            </button>
                            <Show when={current() === i()}>
                                <div class="ip-evidence">
                                    <Quote
                                        item={item.evidence}
                                        link={props.link}
                                    />
                                </div>
                            </Show>
                        </li>
                    )}
                </For>
            </ol>
        </section>
    );
}

export default function InsightPanel(props: {
    id: string;
    title: string;
    onClose: () => void;
    onPage?: (page: number) => void;
}) {
    const [state, setState] = createStore<State>(blank());
    const [loaded, setLoaded] = createSignal(false);
    const [sending, setSending] = createSignal(false);
    const [offline, setOffline] = createSignal(false);
    const [failure, setFailure] = createSignal("");
    const [task, setTask] = createSignal<Task | null>(null);
    const [draft, setDraft] = createSignal("");

    let scroller: HTMLDivElement | undefined;
    let log: HTMLDivElement | undefined;
    let input: HTMLTextAreaElement | undefined;
    let timer = 0;
    let ticket = 0; // 只采纳最近一次请求的返回

    const busy = () => sending() || isActive(state.status);
    const error = () =>
        failure() ||
        (state.status === "error" ? state.error || "没有返回具体原因" : "");

    const answered = createMemo(() =>
        state.thread.filter((turn) => turn.answer),
    );
    const openQuestion = createMemo(() => {
        const current = task();
        if (current?.kind === "ask") return current.question;
        const last = state.thread[state.thread.length - 1];
        return last && !last.answer ? last.question : "";
    });
    const asking = () => openQuestion() !== "" && task()?.kind !== "analyze";
    const suggestions = createMemo(() =>
        SUGGESTIONS.filter(
            (text) => !state.thread.some((turn) => turn.question === text),
        ),
    );

    const notice = createMemo((): Notice | null => {
        const redo = task()?.kind === "analyze";
        if (offline())
            return { text: "暂时连不上本地服务，正在自动重试", live: true };
        if (!state.result || asking()) return null;
        if (busy()) {
            return {
                text: redo
                    ? "正在重新解读，完成前先显示上一次的结果"
                    : "上一次的请求还在处理，完成后会自动更新",
                live: true,
            };
        }
        if (error()) {
            return {
                text: redo
                    ? "重新解读没有完成，下面仍是上一次的结果"
                    : "上一次的请求没有完成，已有内容仍然保留",
                detail: error(),
                redo,
            };
        }
        return null;
    });

    const announcement = () => {
        if (busy()) return "正在生成";
        if (error()) return "这次没有完成";
        return state.result ? "内容已就绪" : "";
    };

    const write = (text: string) => {
        drafts.set(props.id, text);
        setDraft(text);
    };

    const track = (next: Task | null) => {
        if (next) tasks.set(props.id, next);
        else tasks.delete(props.id);
        setTask(next);
    };

    const atEnd = () =>
        !scroller ||
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <
            240;

    const revealLast = () => {
        requestAnimationFrame(() => {
            const turn = log?.lastElementChild;
            if (!scroller || !turn) return;
            const calm = window.matchMedia(
                "(prefers-reduced-motion: reduce)",
            ).matches;
            scroller.scrollBy({
                top:
                    turn.getBoundingClientRect().top -
                    scroller.getBoundingClientRect().top -
                    24,
                behavior: calm ? "auto" : "smooth",
            });
        });
    };

    function accept(next: State): void {
        const old = unwrap(state);
        const settled = next.status === "ready" || next.status === "empty";
        const current = task();
        const jump =
            current?.kind === "ask" &&
            (!loaded() || (!isActive(next.status) && atEnd()));

        batch(() => {
            setState(
                reconcile(
                    {
                        ...next,
                        // 后端没带回的旧内容继续留在屏幕上
                        result:
                            next.result ??
                            (next.status === "empty" ? null : old.result),
                        thread:
                            next.thread.length || settled
                                ? next.thread
                                : old.thread,
                    },
                    { key: null, merge: true },
                ),
            );
            setLoaded(true);
            setOffline(false);
            setFailure("");
            if (settled) {
                // 问题没有送达时放回输入框
                if (
                    current?.kind === "ask" &&
                    !draft() &&
                    !next.thread.some(
                        (turn) => turn.question === current.question,
                    )
                ) {
                    write(current.question);
                }
                track(null);
            }
        });

        if (isActive(next.status)) timer = window.setTimeout(load, POLL_MS);
        if (jump) revealLast();
    }

    async function load(): Promise<void> {
        const run = ++ticket;
        window.clearTimeout(timer);
        try {
            const next = await api.getInsight(props.id);
            if (run === ticket) accept(next);
        } catch (e) {
            if (run !== ticket) return;
            if (loaded()) {
                setOffline(true);
                timer = window.setTimeout(load, RETRY_MS);
            } else {
                setFailure(reason(e));
            }
        }
    }

    async function submit(next: Task): Promise<void> {
        if (busy()) return;
        const run = ++ticket;
        window.clearTimeout(timer);
        batch(() => {
            track(next);
            setFailure("");
            setSending(true);
        });
        (next.kind === "ask" ? input : scroller)?.focus({
            preventScroll: true,
        });
        if (next.kind === "ask") revealLast();

        try {
            const reply = await api.requestInsight(
                props.id,
                next.kind === "ask"
                    ? { action: "ask", question: next.question }
                    : { action: "analyze", force: Boolean(state.result) },
            );
            if (run !== ticket) return;
            batch(() => {
                setSending(false);
                accept(reply);
            });
        } catch (e) {
            if (run !== ticket) return;
            batch(() => {
                setSending(false);
                setFailure(reason(e));
            });
        }
    }

    const ask = (text: string) => {
        const question = text.trim();
        if (!question || busy()) return;
        if (text === draft()) write("");
        void submit({ kind: "ask", question });
    };

    const reload = () => {
        setFailure("");
        scroller?.focus({ preventScroll: true });
        void load();
    };

    const onKeyDown = (e: KeyboardEvent) => {
        // Safari 用回车确认候选词时 isComposing 已为 false，只能靠 229 识别
        if (
            e.key !== "Enter" ||
            e.shiftKey ||
            e.isComposing ||
            e.keyCode === 229
        )
            return;
        e.preventDefault();
        ask(draft());
    };

    createEffect(
        on(
            () => props.id,
            (id) => {
                setState(blank());
                setLoaded(false);
                setSending(false);
                setOffline(false);
                setFailure("");
                setTask(tasks.get(id) ?? null);
                setDraft(drafts.get(id) ?? "");
                void load();
            },
        ),
    );

    createEffect(
        on([draft, () => state.result !== null], () => {
            if (!input) return;
            input.style.height = "auto";
            input.style.height = `${input.scrollHeight}px`;
        }),
    );

    onMount(() => {
        requestAnimationFrame(() => scroller?.focus({ preventScroll: true }));
    });

    onCleanup(() => {
        ticket++;
        window.clearTimeout(timer);
    });

    const pageLink: PageLink = (page) => (
        <Show
            when={props.onPage}
            fallback={
                <a
                    class="ip-page"
                    href={`/api/files/${encodeURIComponent(props.id)}/en.pdf#page=${page}`}
                    target="_blank"
                    rel="noopener"
                >
                    打开原文第 {page} 页
                    <Icon d={ICONS.out} />
                </a>
            }
        >
            <button
                type="button"
                class="ip-page"
                onClick={() => {
                    props.onPage?.(page);
                    props.onClose();
                }}
            >
                回到原文第 {page} 页
            </button>
        </Show>
    );

    return (
        <Dialog
            open={true}
            onClose={props.onClose}
            ariaLabel={`单篇精读：${props.title}`}
            class="insight-panel"
        >
            <div class="ip-shell">
                <header class="ip-bar">
                    <div>
                        <h2 title={props.title}>{props.title}</h2>
                        <p>单篇精读</p>
                    </div>
                    <button
                        type="button"
                        class="ip-close"
                        aria-label="关闭"
                        onClick={() => props.onClose()}
                    >
                        <Icon d={ICONS.close} />
                    </button>
                </header>

                <p class="ip-sr" role="status">
                    {announcement()}
                </p>

                <Show when={notice()}>
                    {(item) => (
                        <div
                            class="ip-notice"
                            classList={{ "is-live": item().live }}
                        >
                            <p>
                                {item().text}
                                <Show when={item().detail}>
                                    <small>{item().detail}</small>
                                </Show>
                            </p>
                            <Show when={item().redo}>
                                <button
                                    type="button"
                                    class="ip-text"
                                    onClick={() =>
                                        void submit({ kind: "analyze" })
                                    }
                                >
                                    重试
                                </button>
                            </Show>
                        </div>
                    )}
                </Show>

                <div
                    class="ip-scroll"
                    ref={(el) => {
                        scroller = el;
                    }}
                    tabindex={0}
                    role="region"
                    aria-label="解读内容"
                >
                    <Switch>
                        <Match when={!loaded()}>
                            <Show
                                when={failure()}
                                fallback={
                                    <p class="ip-loading">
                                        正在读取已保存的解读
                                    </p>
                                }
                            >
                                <Blank title="暂时读不到这篇的解读">
                                    <p>这只是读取失败，不会触发重新生成。</p>
                                    <p class="ip-detail">{failure()}</p>
                                    <button
                                        type="button"
                                        class="ip-primary"
                                        onClick={reload}
                                    >
                                        重试
                                    </button>
                                </Blank>
                            </Show>
                        </Match>

                        <Match when={state.result}>
                            {(result) => (
                                <div class="ip-read">
                                    <section>
                                        <h3 class="ip-label">
                                            核心结论<small>据原文归纳</small>
                                        </h3>
                                        <p class="ip-takeaway">
                                            {result().takeaway}
                                        </p>
                                        <Show when={result().scope}>
                                            <p class="ip-scope">
                                                <span>资料范围</span>
                                                {result().scope}
                                            </p>
                                        </Show>
                                    </section>

                                    <Compare
                                        problem={result().problem}
                                        method={result().method}
                                    />

                                    <section class="ip-view">
                                        <h3 class="ip-label">
                                            模型判断
                                            <small>
                                                这是推断，不是作者原话
                                            </small>
                                        </h3>
                                        <p>{result().insight}</p>
                                    </section>

                                    <Show when={result().findings.length > 0}>
                                        <Findings
                                            items={result().findings}
                                            link={pageLink}
                                        />
                                    </Show>

                                    <Show
                                        when={result().limitations.length > 0}
                                    >
                                        <section>
                                            <h3 class="ip-label">
                                                边界与局限
                                                <small>
                                                    由模型整理，没有逐条标注出处
                                                </small>
                                            </h3>
                                            <ul class="ip-limits">
                                                <For
                                                    each={result().limitations}
                                                >
                                                    {(text) => <li>{text}</li>}
                                                </For>
                                            </ul>
                                        </section>
                                    </Show>

                                    <footer class="ip-foot">
                                        <p>
                                            由 {result().model || "Claude"}{" "}
                                            生成，引用前请核对原文。
                                        </p>
                                        <details class="ip-more">
                                            <summary>重新解读</summary>
                                            <p>
                                                会再次使用 Claude
                                                额度，完成后替换当前解读。
                                            </p>
                                            <button
                                                type="button"
                                                class="ip-text"
                                                disabled={busy()}
                                                onClick={(e) => {
                                                    e.currentTarget
                                                        .closest("details")
                                                        ?.removeAttribute(
                                                            "open",
                                                        );
                                                    void submit({
                                                        kind: "analyze",
                                                    });
                                                }}
                                            >
                                                确认重新解读
                                            </button>
                                        </details>
                                    </footer>

                                    <section class="ip-thread">
                                        <h3 class="ip-label">就这篇继续问</h3>
                                        <div
                                            ref={(el) => {
                                                log = el;
                                            }}
                                        >
                                            <For each={answered()}>
                                                {(turn) => (
                                                    <article class="ip-turn">
                                                        <p class="ip-ask">
                                                            {turn.question}
                                                        </p>
                                                        <p class="ip-answer">
                                                            {turn.answer}
                                                        </p>
                                                        <Show
                                                            when={
                                                                turn.evidence
                                                                    .length > 0
                                                            }
                                                            fallback={
                                                                <p class="ip-hint">
                                                                    这条回答没有附上原文依据，请当作模型判断。
                                                                </p>
                                                            }
                                                        >
                                                            <details class="ip-more">
                                                                <summary>
                                                                    原文依据：第{" "}
                                                                    {pagesOf(
                                                                        turn.evidence,
                                                                    ).join(
                                                                        "、",
                                                                    )}{" "}
                                                                    页
                                                                </summary>
                                                                <div class="ip-sources">
                                                                    <For
                                                                        each={
                                                                            turn.evidence
                                                                        }
                                                                    >
                                                                        {(
                                                                            item,
                                                                        ) => (
                                                                            <Quote
                                                                                item={
                                                                                    item
                                                                                }
                                                                                link={
                                                                                    pageLink
                                                                                }
                                                                            />
                                                                        )}
                                                                    </For>
                                                                </div>
                                                            </details>
                                                        </Show>
                                                    </article>
                                                )}
                                            </For>
                                            <Show when={openQuestion()}>
                                                {(question) => (
                                                    <article class="ip-turn">
                                                        <p class="ip-ask">
                                                            {question()}
                                                        </p>
                                                        <Show
                                                            when={
                                                                busy() &&
                                                                asking()
                                                            }
                                                            fallback={
                                                                <div class="ip-failed">
                                                                    <p>
                                                                        这次没有得到回答。
                                                                    </p>
                                                                    <Show
                                                                        when={error()}
                                                                    >
                                                                        <p class="ip-detail">
                                                                            {error()}
                                                                        </p>
                                                                    </Show>
                                                                    <button
                                                                        type="button"
                                                                        class="ip-text"
                                                                        disabled={busy()}
                                                                        onClick={() =>
                                                                            ask(
                                                                                question(),
                                                                            )
                                                                        }
                                                                    >
                                                                        重试
                                                                    </button>
                                                                </div>
                                                            }
                                                        >
                                                            <p class="ip-thinking">
                                                                正在对照原文
                                                            </p>
                                                        </Show>
                                                    </article>
                                                )}
                                            </Show>
                                        </div>
                                        <Show
                                            when={
                                                !busy() &&
                                                suggestions().length > 0
                                            }
                                        >
                                            <div class="ip-chips">
                                                <For each={suggestions()}>
                                                    {(text) => (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                ask(text)
                                                            }
                                                        >
                                                            {text}
                                                        </button>
                                                    )}
                                                </For>
                                            </div>
                                        </Show>
                                    </section>
                                </div>
                            )}
                        </Match>

                        <Match when={busy()}>
                            <Blank
                                title={
                                    state.status === "running"
                                        ? "正在阅读原文"
                                        : "等待开始"
                                }
                                reading={true}
                            >
                                <p>
                                    完成后会直接显示在这里。现在可以关闭面板，任务会在后台继续。
                                </p>
                            </Blank>
                        </Match>

                        <Match when={error()}>
                            <Blank title="这次解读没有完成">
                                <p>
                                    可以先确认本机 Claude Code
                                    已登录、额度可用，再重试。
                                </p>
                                <p class="ip-detail">{error()}</p>
                                <button
                                    type="button"
                                    class="ip-primary"
                                    onClick={() =>
                                        void submit({ kind: "analyze" })
                                    }
                                >
                                    重试
                                </button>
                            </Blank>
                        </Match>

                        <Match when={true}>
                            <Blank title="还没有这篇的解读">
                                <p>
                                    Claude
                                    会阅读原文，整理核心结论、方法和边界，并给每条结论附上原文摘录与页码。
                                </p>
                                <p class="ip-hint">
                                    分析会把论文内容发送给云端模型，使用本机已登录的
                                    Claude
                                    Code，并消耗该账号的额度。结果会保存，再次打开不会重复生成。
                                </p>
                                <button
                                    type="button"
                                    class="ip-primary"
                                    onClick={() =>
                                        void submit({ kind: "analyze" })
                                    }
                                >
                                    开始解读
                                </button>
                            </Blank>
                        </Match>
                    </Switch>
                </div>

                <Show when={state.result}>
                    <div class="ip-dock">
                        <form
                            class="ip-composer"
                            onSubmit={(e) => {
                                e.preventDefault();
                                ask(draft());
                            }}
                        >
                            <textarea
                                ref={(el) => {
                                    input = el;
                                }}
                                rows={1}
                                value={draft()}
                                placeholder="问问这篇论文"
                                aria-label="就这篇论文提问"
                                onInput={(e) => write(e.currentTarget.value)}
                                onKeyDown={onKeyDown}
                            />
                            <button
                                type="submit"
                                class="ip-send"
                                aria-label="发送"
                                disabled={busy() || !draft().trim()}
                            >
                                <Icon d={ICONS.send} />
                            </button>
                        </form>
                        <p>
                            问题和论文内容会发送给云端
                            Claude，并使用本机登录账号的额度。
                        </p>
                    </div>
                </Show>
            </div>
        </Dialog>
    );
}
