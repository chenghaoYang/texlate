// 今日 —— 每天一期：几张大卡，后面跟着按同一个理由排在一起的书架。
// 故事页盖在这一页上面，返回时还在原来的位置。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    For,
    Match,
    on,
    onCleanup,
    onMount,
    Show,
    Switch,
} from "solid-js";
import type { AgentName, Story } from "../../api/client";
import Icon from "../../components/Icon";
import { paperFocus } from "../../paper/menu";
import { roam } from "../../paper/roam";
import { currentHistoryIdx, goBack, navigate, route } from "../../router";
import { assistantName } from "../../stores/assistants";
import { settingsStore } from "../../stores/settings";
import { toast } from "../../stores/toastStore";
import { did } from "../../stores/undo";
import { provideCommands, type Command } from "../../ui/commands";
import { showMenu, type MenuEntry } from "../../ui/menu";
import PageHeader from "../../ui/PageHeader";
import SwitchAssistant from "../../ui/SwitchAssistant";
import Title from "../../ui/Title";
import { arrange, columnsFor } from "./arrange";
import Blank from "./Blank";
import End, { toSettings } from "./End";
import Invite from "./Invite";
import { createIssue } from "./issue";
import Shelves from "./Shelves";
import StoryCard from "./StoryCard";
import StoryPage from "./StoryPage";
import { dayText, localDate, monthText, s } from "./strings";
import "./today.css";

const INVITE = { id: "invite", format: "invite" } as const;
/** 说明卡排在第几张 */
const INVITE_AT = 2;
const DECLINED = "texlate-today-declined";
/** 按键之后这么久内的打开与返回算键盘触发，不做动画 */
const TYPED_MS = 400;

const remembered = (): boolean => {
    try {
        return localStorage.getItem(DECLINED) === "1";
    } catch {
        return false;
    }
};

export default function TodayPage() {
    let main!: HTMLElement;
    let rows: HTMLDivElement | undefined;
    let shelves: HTMLDivElement | undefined;
    const issue = createIssue();
    const [columns, setColumns] = createSignal(2);
    const [declined, setDeclined] = createSignal(remembered());
    const [online, setOnline] = createSignal(navigator.onLine);
    const busy = () => issue.job().status === "running";
    const stories = createMemo(() => issue.shown()?.stories ?? []);
    /** 故事里的论文随故事定下来，书架换了也不重画 */
    const cast = createMemo(on(stories, () => issue.shown()?.papers ?? {}));
    const papersOf = (story: Story) =>
        story.papers.flatMap((key) => cast()[key] ?? []);

    onMount(() => {
        const measure = () =>
            rows?.clientWidth && setColumns(columnsFor(rows.clientWidth));
        const watch = new ResizeObserver(measure);
        createEffect(() => {
            if (!issue.shown() || !rows) return;
            watch.disconnect();
            watch.observe(rows);
            measure();
        });
        const link = () => setOnline(navigator.onLine);
        window.addEventListener("online", link);
        window.addEventListener("offline", link);
        onCleanup(() => {
            watch.disconnect();
            window.removeEventListener("online", link);
            window.removeEventListener("offline", link);
        });
    });

    // 书架在眼前时不替人换，等滚出去，或者点一下
    const inView = (el: Element) => {
        const { top, bottom } = el.getBoundingClientRect();
        const view = main.getBoundingClientRect();
        return bottom > view.top && top < view.bottom;
    };
    createEffect(() => {
        if (!issue.restocked() || story()) return;
        const settle = () => (!shelves || !inView(shelves)) && issue.restock();
        settle();
        main.addEventListener("scroll", settle, { passive: true });
        onCleanup(() => main.removeEventListener("scroll", settle));
    });

    // ---------------------------------------------------------- 请助手撰写

    /** 能来写的助手，设置里选的那家在前；还不知道装了哪些时为空 */
    const agents = createMemo(() => {
        const chosen = issue.agent();
        return settingsStore
            .agents()
            ?.toSorted((a, b) => +(b === chosen) - +(a === chosen));
    });
    const inviting = () =>
        !!agents()?.length && !issue.daily() && !declined() && !issue.date();
    const decline = (value: boolean) => {
        setDeclined(value);
        try {
            localStorage.setItem(DECLINED, value ? "1" : "0");
        } catch {
            // 存不下时只在这次会话里不再问
        }
    };
    const accept = (agent: AgentName) => {
        void issue.allow(true, agent);
        did({
            label: s.inviteDone(assistantName(agent)),
            key: "today-daily",
            undo: () => issue.allow(false),
            redo: () => issue.allow(true, agent),
        });
    };
    const askAgain = () => {
        decline(false);
        main.querySelector(".story-invite")?.scrollIntoView({
            block: "center",
            behavior: "smooth",
        });
    };
    const cards = createMemo(() => {
        const list: (Story | typeof INVITE)[] = [...stories()];
        if (list.length && inviting())
            list.splice(Math.min(INVITE_AT, list.length), 0, INVITE);
        return list;
    });
    const layout = createMemo(() => arrange(cards(), columns()));

    // ---------------------------------------------------------- 打开故事

    const wanted = () => {
        const to = route();
        return to.page === "discover" ? to.story : undefined;
    };
    const story = createMemo(() => stories().find(({ id }) => id === wanted()));
    /** 留在屏幕上的那一则，收回卡片之后才撤下 */
    const [reading, setReading] = createSignal<Story>();
    let direct = true;
    let typedAt = -Infinity;
    let opened = -1;
    onMount(() => {
        const note = () => (typedAt = performance.now());
        window.addEventListener("keydown", note, true);
        onCleanup(() => window.removeEventListener("keydown", note, true));
    });
    createEffect(
        on(story, (now) => {
            if (!now) return;
            setReading(now);
            issue.opened.add(now.id);
            // 新的一页已经按这次的方式出现，之后的返回照常收回卡片
            queueMicrotask(() => (direct = false));
        }),
    );
    createEffect(() => {
        if (!wanted() || !issue.shown() || story()) return;
        navigate({ page: "discover" }, { replace: true });
        toast.err(s.gone, { key: "story-gone" });
    });
    const cardOf = (id: string, reveal: boolean) => {
        const card = [
            ...main.querySelectorAll<HTMLElement>("[data-story]"),
        ].find((el) => el.dataset.story === id);
        if (card && reveal) {
            const { top, bottom } = card.getBoundingClientRect();
            const view = main.getBoundingClientRect();
            const seen =
                Math.min(bottom, view.bottom) - Math.max(top, view.top);
            if (seen < (bottom - top) / 2)
                card.scrollIntoView({ block: "center" });
        }
        return card;
    };
    const open = (id: string) => {
        direct = false;
        navigate({ page: "discover", story: id });
        opened = currentHistoryIdx();
    };
    const leave = () => {
        direct = false;
        if (opened === currentHistoryIdx()) goBack();
        else navigate({ page: "discover" }, { replace: true });
    };

    // ---------------------------------------------------------- 工具与命令

    const pastItems = (): (Command & { date: string })[] =>
        issue.dates().map((date) => ({
            id: `today-${date}`,
            date,
            label: dayText(date),
            checked: date === issue.shown()?.date,
            run: () => {
                issue.visit(date);
                main.scrollTo({ top: 0 });
            },
        }));
    const pastMenu = (): MenuEntry[] => {
        const months = new Map<string, Command[]>();
        for (const item of pastItems()) {
            const group = monthText(item.date);
            months.set(group, [...(months.get(group) ?? []), item]);
        }
        return [...months].map(([group, items]) => ({ group, items }));
    };
    const buildItems = (): Command[] => {
        const name = assistantName(issue.agent());
        return [
            {
                id: "today-build",
                label: s.rebuildLocal,
                icon: "retry",
                disabled: busy(),
                run: () => void issue.build("local"),
            },
            ...(issue.daily()
                ? [
                      {
                          id: "today-write",
                          label: s.rebuildAgent(name),
                          icon: "edit",
                          disabled: busy(),
                          run: () => void issue.build("agent"),
                      } as const,
                  ]
                : []),
        ];
    };
    /** 知道一家都没装时为真 */
    const alone = () => agents()?.length === 0;
    const dailyItem = (): Command =>
        issue.daily()
            ? {
                  id: "today-daily",
                  label: s.daily(assistantName(issue.agent())),
                  checked: true,
                  run: () =>
                      void issue.allow(false).then(() => toast.ok(s.dailyOff)),
              }
            : {
                  id: "today-daily",
                  label: s.invite,
                  run: alone() ? toSettings : askAgain,
              };
    provideCommands(() => ({
        commands: story()
            ? []
            : [
                  ...buildItems(),
                  dailyItem(),
                  {
                      id: "today-past",
                      label: s.past,
                      icon: "history",
                      disabled: !issue.dates().length,
                      children: pastItems,
                      run: () => {},
                  },
              ],
    }));
    const focus = paperFocus();

    return (
        <div class="today-stage">
            <main
                class="page headed wide today"
                ref={(el) => (main = el)}
                inert={!!story()}
                onKeyDown={roam}
                {...focus}
            >
                <PageHeader
                    title={issue.date() ? s.past : s.title}
                    over={dayText(issue.shown()?.date ?? localDate())}
                    note={issue.shown()?.intro || issue.shown()?.headline}
                    tools={
                        <>
                            <Show when={issue.date()}>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => issue.visit("")}
                                >
                                    {s.backToday}
                                </button>
                            </Show>
                            <Switch>
                                <Match when={issue.fresh()}>
                                    <button
                                        type="button"
                                        class="ui-pill solid today-fresh"
                                        onClick={() => {
                                            issue.turn();
                                            main.scrollTo({ top: 0 });
                                        }}
                                    >
                                        {s.freshReady}
                                    </button>
                                </Match>
                                <Match when={issue.restocked()}>
                                    <button
                                        type="button"
                                        class="ui-pill today-fresh"
                                        onClick={() => issue.restock()}
                                    >
                                        {s.restocked}
                                    </button>
                                </Match>
                                <Match when={busy() && issue.shown()}>
                                    <span class="today-job" role="status">
                                        <i
                                            style={{
                                                "--done": issue.job().progress,
                                            }}
                                        />
                                        {issue.job().stage}
                                    </span>
                                </Match>
                            </Switch>
                            <span class="ui-tools">
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={s.past}
                                    title={s.past}
                                    disabled={!issue.dates().length}
                                    onClick={(e) =>
                                        showMenu(e.currentTarget, pastMenu())
                                    }
                                >
                                    <Icon name="history" size={17} />
                                </button>
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={s.rebuild}
                                    title={s.rebuild}
                                    disabled={!issue.ready()}
                                    onClick={(e) =>
                                        showMenu(e.currentTarget, [
                                            ...buildItems(),
                                            "-",
                                            dailyItem(),
                                        ])
                                    }
                                >
                                    <Icon name="retry" size={17} />
                                </button>
                            </span>
                        </>
                    }
                />
                <Show when={issue.shown()} fallback={<Blank issue={issue} />}>
                    {(edition) => (
                        <>
                            <Show
                                when={issue.job().status === "error"}
                                fallback={
                                    <Show when={!online()}>
                                        <p class="today-notice">
                                            <Title text={s.offline} />
                                        </p>
                                    </Show>
                                }
                            >
                                <p class="today-notice" role="status">
                                    <span>
                                        <b>{s.unwritten}</b>
                                        <Title
                                            text={s.failedText(
                                                issue.job().error,
                                            )}
                                        />
                                    </span>
                                    <SwitchAssistant
                                        reason={issue.job().error}
                                        agent={issue.agent()}
                                        onRetry={() => issue.build("agent")}
                                    />
                                    <button
                                        type="button"
                                        class="ui-pill"
                                        onClick={() =>
                                            void issue.build(
                                                issue.daily()
                                                    ? "agent"
                                                    : "local",
                                            )
                                        }
                                    >
                                        {s.retry}
                                    </button>
                                </p>
                            </Show>
                            <div class="today-rows" ref={(el) => (rows = el)}>
                                <For each={layout()}>
                                    {(row) => (
                                        <div class="today-row">
                                            <For each={row}>
                                                {({ item, span }) =>
                                                    item.format === "invite" ? (
                                                        <Invite
                                                            span={span}
                                                            agents={
                                                                agents() ?? []
                                                            }
                                                            onAccept={accept}
                                                            onDecline={() =>
                                                                decline(true)
                                                            }
                                                        />
                                                    ) : (
                                                        <StoryCard
                                                            story={item}
                                                            papers={papersOf(
                                                                item,
                                                            )}
                                                            span={span}
                                                            onOpen={() =>
                                                                open(item.id)
                                                            }
                                                        />
                                                    )
                                                }
                                            </For>
                                        </div>
                                    )}
                                </For>
                            </div>
                            <div ref={(el) => (shelves = el)}>
                                <Shelves edition={edition()} />
                            </div>
                            <End
                                edition={edition()}
                                left={
                                    stories().filter(
                                        ({ id }) => !issue.opened.has(id),
                                    ).length
                                }
                                past={!!issue.date()}
                                alone={alone()}
                            />
                        </>
                    )}
                </Show>
            </main>
            <Show when={issue.shown() && reading()} keyed>
                {(now) => (
                    <StoryPage
                        story={now}
                        edition={issue.shown()!}
                        open={story()?.id === now.id}
                        card={(reveal) => cardOf(now.id, reveal)}
                        still={() =>
                            direct || performance.now() - typedAt < TYPED_MS
                        }
                        onLeave={leave}
                        onGone={() => {
                            batch(() => setReading(undefined));
                            cardOf(now.id, false)
                                ?.querySelector<HTMLElement>(".story-open")
                                ?.focus({ preventScroll: true });
                        }}
                        onTurn={(next) => {
                            direct = true;
                            navigate(
                                { page: "discover", story: next.id },
                                { replace: true },
                            );
                        }}
                    />
                )}
            </Show>
        </div>
    );
}
