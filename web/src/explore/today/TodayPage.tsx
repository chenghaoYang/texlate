// 今日 —— 每天一期：几张大卡，后面跟着按同一个理由排在一起的书架。
// 故事页盖在这一页上面，返回时还在原来的位置。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    ErrorBoundary,
    For,
    Match,
    on,
    onCleanup,
    onMount,
    Show,
    Switch,
} from "solid-js";
import { errText, type AgentName, type Story } from "../../api/client";
import Icon from "../../components/Icon";
import { calmMotion } from "../../motion/spring";
import { paperFocus } from "../../paper/menu";
import { roam } from "../../paper/roam";
import {
    currentHistoryIdx,
    goBack,
    navigate,
    route,
    type Route,
} from "../../router";
import { assistantName } from "../../stores/assistants";
import { settingsStore } from "../../stores/settings";
import { toast } from "../../stores/toastStore";
import { did } from "../../stores/undo";
import { provideCommands, type Command } from "../../ui/commands";
import { showMenu, type MenuEntry } from "../../ui/menu";
import PageHeader from "../../ui/PageHeader";
import { arrange, columnsFor } from "./arrange";
import Blank from "./Blank";
import End, { toSettings } from "./End";
import Invite from "./Invite";
import { createIssue } from "./issue";
import Notice from "./Notice";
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
    /** 网址里的日期与故事；去了别的页面，收起之前还照原来的画 */
    const at = createMemo<Extract<Route, { page: "discover" }>>(
        (before) => {
            const to = route();
            return to.page === "discover" ? to : before;
        },
        { page: "discover" },
    );
    const move = (date: string, replace = false) =>
        navigate({ page: "discover", date }, { replace });
    const issue = createIssue({ date: () => at().date ?? "", move });
    const [columns, setColumns] = createSignal(2);
    const [declined, setDeclined] = createSignal(remembered());
    const busy = () => issue.job().status === "running";
    const stories = createMemo(() => issue.shown()?.stories ?? []);
    // 换上另一期时从头看起
    const built = createMemo(() => issue.shown()?.built_at);
    createEffect(
        on(built, (now, before) => now && before && main.scrollTo({ top: 0 }), {
            defer: true,
        }),
    );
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
        onCleanup(() => watch.disconnect());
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
        !!agents()?.length && !issue.daily() && !declined() && !issue.past();
    const decline = (value: boolean) => {
        setDeclined(value);
        try {
            localStorage.setItem(DECLINED, value ? "1" : "0");
        } catch {
            // 存不下时只在这次会话里不再问
        }
    };
    /** 存上了才算数；没存上时说明原因 */
    const allow = async (on: boolean, agent?: AgentName): Promise<boolean> => {
        try {
            await issue.allow(on, agent);
            return true;
        } catch (cause) {
            toast.err(errText(cause), { key: "today-daily" });
            return false;
        }
    };
    const accept = async (agent: AgentName) => {
        if (!(await allow(true, agent))) return;
        did({
            label: s.inviteDone(assistantName(agent)),
            key: "today-daily",
            undo: () => issue.allow(false),
            redo: () => issue.allow(true, agent),
        });
    };
    const stop = async () => {
        if (await allow(false)) toast.ok(s.dailyOff, { key: "today-daily" });
    };
    /** 从菜单里来找说明卡；它只在今天这一期里，出现了再滚过去 */
    const [seeking, setSeeking] = createSignal(false);
    const askAgain = () => {
        decline(false);
        if (issue.past()) move("");
        setSeeking(true);
    };
    createEffect(() => {
        if (!seeking() || !inviting()) return;
        setSeeking(false);
        main.querySelector(".story-invite")?.scrollIntoView({
            block: "center",
            behavior: calmMotion() ? "auto" : "smooth",
        });
    });
    const cards = createMemo(() => {
        const list: (Story | typeof INVITE)[] = [...stories()];
        if (list.length && inviting())
            list.splice(Math.min(INVITE_AT, list.length), 0, INVITE);
        return list;
    });
    const layout = createMemo(() => arrange(cards(), columns()));

    // ---------------------------------------------------------- 打开故事

    const story = createMemo(() =>
        issue.here()
            ? stories().find(({ id }) => id === at().story)
            : undefined,
    );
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
    /** 正在看的这一期的网址。故事总带着日期，过了零点再回来也还找得到 */
    const here = (story?: string): Route => ({
        page: "discover",
        date: story || issue.past() ? issue.shown()?.date : "",
        story,
    });
    createEffect(() => {
        if (!at().story || !issue.shown() || !issue.here() || story()) return;
        navigate(here(), { replace: true });
        toast.err(s.gone, { key: "story-gone" });
    });
    /** 有一则画不出来时只少这一则，不拖垮整页 */
    const lose = ({ id, format }: Story, error: unknown) => {
        console.error(format, error);
        queueMicrotask(() => {
            setReading((now) => (now?.id === id ? undefined : now));
            issue.drop(id);
        });
        return null;
    };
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
        navigate(here(id));
        opened = currentHistoryIdx();
    };
    const leave = () => {
        direct = false;
        if (opened === currentHistoryIdx()) goBack();
        else navigate(here(), { replace: true });
    };

    // ---------------------------------------------------------- 工具与命令

    const visit = (date: string) => {
        const other = date !== issue.shown()?.date;
        if (other && date === issue.fresh()?.date) return issue.turn();
        move(date === issue.dates()[0] ? "" : date);
    };
    const pastItems = (): (Command & { date: string })[] =>
        issue.dates().map((date) => ({
            id: `today-${date}`,
            date,
            label: dayText(date),
            checked: date === issue.shown()?.date,
            run: () => visit(date),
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
    /** 还不知道装了哪些、或连的是别的机器时，没有这一项 */
    const dailyItems = (): Command[] => {
        if (issue.daily())
            return [
                {
                    id: "today-daily",
                    label: s.daily(assistantName(issue.agent())),
                    checked: true,
                    run: () => void stop(),
                },
            ];
        if (!agents()) return [];
        return [
            {
                id: "today-daily",
                label: s.invite,
                run: alone() ? toSettings : askAgain,
            },
        ];
    };
    const makeMenu = (): MenuEntry[] => {
        const daily = dailyItems();
        return [
            ...buildItems(),
            ...(daily.length ? ["-" as const] : []),
            ...daily,
        ];
    };
    provideCommands(() => ({
        commands: story()
            ? []
            : [
                  ...buildItems(),
                  ...dailyItems(),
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
                    title={issue.past() ? s.past : s.title}
                    over={dayText(issue.shown()?.date ?? localDate())}
                    note={issue.shown()?.intro || issue.shown()?.headline}
                    tools={
                        <>
                            <Show when={issue.past()}>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => move("")}
                                >
                                    {s.backToday}
                                </button>
                            </Show>
                            <Switch>
                                <Match when={issue.fresh()}>
                                    <button
                                        type="button"
                                        class="ui-pill solid today-fresh"
                                        onClick={() => issue.turn()}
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
                                <Match
                                    when={
                                        busy() && issue.shown() && !issue.past()
                                    }
                                >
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
                                        showMenu(e.currentTarget, makeMenu())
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
                            <Notice issue={issue} />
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
                                                        <ErrorBoundary
                                                            fallback={(error) =>
                                                                lose(
                                                                    item,
                                                                    error,
                                                                )
                                                            }
                                                        >
                                                            <StoryCard
                                                                story={item}
                                                                papers={papersOf(
                                                                    item,
                                                                )}
                                                                span={span}
                                                                onOpen={() =>
                                                                    open(
                                                                        item.id,
                                                                    )
                                                                }
                                                            />
                                                        </ErrorBoundary>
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
                                past={issue.past()}
                                alone={alone()}
                            />
                        </>
                    )}
                </Show>
            </main>
            <Show when={issue.shown() && reading()} keyed>
                {(now) => (
                    <ErrorBoundary fallback={(error) => lose(now, error)}>
                        <StoryPage
                            story={now}
                            edition={issue.shown()!}
                            past={issue.past()}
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
                                navigate(here(next.id), { replace: true });
                            }}
                        />
                    </ErrorBoundary>
                )}
            </Show>
        </div>
    );
}
