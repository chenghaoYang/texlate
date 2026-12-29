// 星图的台面：地图铺满，标题、排列方式、搜索、图例、时间条和信息栏浮在上面。
// 这里把它们接到同一份状态上，并管键盘、网址与右键菜单。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import Icon from "../../components/Icon";
import Segmented from "../../components/Segmented";
import { navigate, route } from "../../router";
import { toast } from "../../stores/toastStore";
import { provideCommands, type Command } from "../../ui/commands";
import { contextMenu, showMenu, type MenuEntry } from "../../ui/menu";
import {
    ask,
    askGap,
    askIsle,
    groupMenu,
    openPaper,
    paperMenu,
    peekPaper,
    toggleSaved,
} from "./actions";
import AtlasMap, { type MapHandle } from "./AtlasMap";
import type { Chart, Isle } from "./chart";
import type { Coast } from "./coast";
import Finder from "./Finder";
import Inspector from "./Inspector";
import Legend from "./Legend";
import type { Layout, Lens } from "./lenses";
import { createModel, type Choice } from "./model";
import Outline, { type OutlineHandle } from "./Outline";
import { Swatch } from "./parts";
import { createPlayer } from "./play";
import Quarters from "./Quarters";
import { quartersOf } from "./strip";
import { kindName, s, spanText } from "./strings";
import type { Target } from "./tags";
import TimeStrip from "./TimeStrip";

const LENSES: Lens[] = ["meaning", "time", "citation"];
/** 浮层离窗口边的距离，以及顶栏、时间条、四季度小图各多高，与 atlas.css 一致 */
const EDGE = 12;
const BAR = 52;
const STRIP = 72;
const QUARTERS = 188;
const PANEL = 340;
/** 图例那一行，连同上面留的一点空；全图时岛屿不被它压住 */
const LEGEND = 50;
/** 分行的两种排列：行首多宽（窄窗口时窄一些），刻度字多高 */
const GUTTER = [136, 100] as const;
const TICKS = 22;

const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
};

/** 从阅读器返回时，仍是离开前的地图或列表 */
const [listing, setListing] = createSignal(false);

const focusOf = (choice: Choice | undefined): string | undefined => {
    if (choice?.kind === "isle") return choice.isle.id;
    if (choice?.kind === "gap") return choice.gap.id;
    const [paper, more] = choice?.papers ?? [];
    return more ? undefined : paper?.key;
};

export default function Desk(props: {
    chart: Chart;
    /** 按相似排列的位置，和那时的海岸 */
    home: Layout;
    coast: Coast;
    built: number;
    /** 后台正在做的事；没有在做时为空 */
    working: string;
    /** 更多菜单里与数据有关的几项 */
    jobs(): MenuEntry[];
}) {
    let host!: HTMLElement;
    let find = () => {};
    const { chart } = props;
    const model = createModel(() => chart);
    const player = createPlayer(() => chart, model);
    const [handle, setHandle] = createSignal<MapHandle>();
    const [outline, setOutline] = createSignal<OutlineHandle>();
    const [flat, setFlat] = createSignal(false);
    const [away, setAway] = createSignal(false);
    const [here, setHere] = createSignal<Isle>();
    const [comparing, setComparing] = createSignal(false);
    const [width, setWidth] = createSignal(1200);
    const listed = () => listing() || flat();

    const quarters = createMemo(() => {
        const calendar = model.calendar();
        return calendar
            ? quartersOf(chart.papers, chart.isles, calendar[1])
            : [];
    });
    const panel = () => Math.min(PANEL, Math.round(width() * 0.46));
    const rowed = () => model.lens() !== "meaning";
    const gutter = () => (rowed() ? GUTTER[width() < 860 ? 1 : 0] : 0);
    const inset = createMemo(
        (): [number, number, number, number] => [
            BAR + EDGE + (rowed() ? TICKS : 0),
            model.choice() ? panel() + EDGE * 2 : EDGE * 2,
            (model.calendar() ? STRIP + EDGE : 0) +
                (comparing() ? QUARTERS + EDGE : 0) +
                EDGE +
                LEGEND,
            EDGE * 2 + gutter(),
        ],
        undefined,
        { equals: (a, b) => a.join() === b.join() },
    );

    const go = (choice: Choice, closer = false) => {
        model.setChoice(choice);
        handle()?.reveal(choice, closer);
    };
    const toMap = () =>
        host.querySelector<HTMLElement>(".atlas-map, .atlas-outline")?.focus();

    // ---------- 网址 ----------

    const targetOf = (focus: string): Choice | undefined => {
        const paper = chart.paper(focus);
        if (paper) return { kind: "papers", papers: [paper] };
        const isle = chart.isle(focus);
        if (isle) return { kind: "isle", isle };
        const gap = chart.gaps.find(({ id }) => id === focus);
        return gap && { kind: "gap", gap };
    };
    createEffect(
        on(
            () => {
                const now = route();
                return now.page === "atlas" ? now.focus : undefined;
            },
            (focus) => {
                if (!focus || focus === focusOf(model.choice())) return;
                const choice = targetOf(focus);
                if (choice) model.setChoice(choice);
                else toast.err(s.notHere);
            },
        ),
    );
    // 地图就绪或网址指过来时飞到那里
    createEffect(
        on(handle, (map) => {
            const choice = model.choice();
            if (map && choice) map.reveal(choice, choice.kind === "papers");
        }),
    );
    createEffect(
        on(
            model.choice,
            (choice) =>
                navigate(
                    { page: "atlas", focus: focusOf(choice) },
                    { replace: true },
                ),
            { defer: true },
        ),
    );

    // ---------- 键盘 ----------

    const only = () => {
        const [paper, more] = model.chosen();
        return more ? undefined : paper;
    };
    /** 一次退一层 */
    const back = () => {
        if (model.clock() !== undefined) player.stop();
        else if (model.query()) model.setQuery("");
        else if (comparing()) setComparing(false);
        else if (model.choice()) model.setChoice(undefined);
        else if (away()) handle()?.home();
        else if (listing()) setListing(false);
    };
    const step = (dx: number, dy: number, extend: boolean) => {
        const next = listed()
            ? outline()?.step(dx || dy)
            : handle()?.step(dx, dy);
        if (!next) return;
        if (extend && model.chosen().length) model.toggle(next);
        else model.choose([next]);
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.defaultPrevented || e.isComposing) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target as HTMLElement;
        if (
            target.closest("input, textarea, [role=radiogroup], [role=menu]") ||
            document.querySelector("dialog[open]")
        )
            return;
        const way = ARROWS[e.key];
        if (way) step(...way, e.shiftKey);
        else if (e.key === "Escape") back();
        // 键盘上加号要按 Shift，单按等号也算放大
        else if (e.key === "=") handle()?.zoom(1.6);
        else return;
        e.preventDefault();
    };
    onMount(() => {
        window.addEventListener("keydown", onKey);
        onCleanup(() => window.removeEventListener("keydown", onKey));
        const watch = new ResizeObserver(() => setWidth(host.clientWidth));
        watch.observe(host);
        onCleanup(() => watch.disconnect());
        setWidth(host.clientWidth || 1200);
    });

    provideCommands(() => {
        const paper = only();
        const many = model.chosen().length > 1 ? model.chosen() : undefined;
        const commands: Command[] = [];
        if (paper)
            commands.push(
                {
                    id: "atlas-open",
                    label: s.open,
                    icon: "bookOpen",
                    keys: "↩",
                    run: () => openPaper(paper.card),
                },
                {
                    id: "atlas-peek",
                    label: s.peek,
                    icon: "eye",
                    keys: "␣",
                    run: () => peekPaper(paper.card),
                },
                {
                    id: "atlas-ask",
                    label: s.ask,
                    icon: "ask",
                    run: () => ask([paper]),
                },
            );
        if (paper && !paper.card.task_id)
            commands.push({
                id: "atlas-save",
                label: s.save,
                icon: "bookmark",
                keys: "S",
                run: () => void toggleSaved(paper.card),
            });
        if (many)
            commands.push({
                id: "atlas-ask-these",
                label: s.askThese,
                icon: "ask",
                run: () => ask(many),
            });
        commands.push(
            {
                id: "atlas-find",
                label: s.search,
                icon: "search",
                keys: "/",
                run: () => find(),
            },
            {
                id: "atlas-whole",
                label: s.whole,
                icon: "frame",
                keys: "0",
                disabled: listed(),
                run: () => handle()?.home(),
            },
            {
                id: "atlas-in",
                label: s.zoomIn,
                icon: "zoomIn",
                keys: "+",
                rare: true,
                disabled: listed(),
                run: () => handle()?.zoom(1.6),
            },
            {
                id: "atlas-out",
                label: s.zoomOut,
                icon: "zoomOut",
                keys: "-",
                rare: true,
                disabled: listed(),
                run: () => handle()?.zoom(1 / 1.6),
            },
            ...LENSES.map((lens, i): Command => ({
                id: `atlas-${lens}`,
                label: s.by[lens],
                keys: String(i + 1),
                checked: model.lens() === lens,
                disabled: listed(),
                run: () => model.setLens(lens),
            })),
            {
                id: "atlas-list",
                label: listed() ? s.map : s.list,
                icon: listed() ? "map" : "list",
                keys: "L",
                disabled: flat(),
                run: () => setListing(!listing()),
            },
        );
        return { subject: paper?.title ?? s.title, commands };
    });

    // ---------- 菜单 ----------

    const menuFor = (target: Target | undefined): MenuEntry[] => {
        if (target && "paper" in target) {
            const chosen = model.chosen();
            return chosen.length > 1 && chosen.includes(target.paper)
                ? groupMenu(chosen, model)
                : paperMenu(target.paper, model);
        }
        if (target && "isle" in target) {
            const { isle } = target;
            return [
                {
                    label: s.closer,
                    icon: "zoomIn",
                    run: () => go({ kind: "isle", isle }),
                },
                { label: s.isleAsk, icon: "ask", run: () => askIsle(isle) },
                {
                    label: s.chooseAll,
                    icon: "lasso",
                    run: () => model.choose(isle.papers),
                },
            ];
        }
        if (target && "gap" in target)
            return [
                {
                    label: s.gapAsk,
                    icon: "ask",
                    run: () => askGap(target.gap),
                },
            ];
        return [
            {
                label: s.whole,
                icon: "frame",
                keys: "0",
                run: () => handle()?.home(),
            },
            {
                group: s.lens,
                items: LENSES.map((lens, i) => ({
                    label: s[lens],
                    keys: String(i + 1),
                    checked: model.lens() === lens,
                    run: () => model.setLens(lens),
                })),
            },
        ];
    };

    const spoken = () => {
        const paper = only();
        return paper
            ? s.paperSpoken(
                  paper.title,
                  chart.isles[paper.isle].name,
                  kindName[paper.kind],
                  model.ties().length,
              )
            : "";
    };
    const whole = () => s.size(chart.papers.length, chart.isles.length);

    return (
        <main
            ref={(el) => (host = el)}
            class="page atlas"
            classList={{ "is-list": listed() }}
            style={{
                "--atlas-panel": `${panel()}px`,
                "--atlas-strip": `${STRIP}px`,
                "--atlas-quarters": `${QUARTERS}px`,
                "--atlas-low": `${inset()[2] - LEGEND}px`,
                "--atlas-aside": `${model.choice() ? panel() + EDGE : 0}px`,
                "--atlas-gutter": `${EDGE * 2 + gutter()}px`,
            }}
        >
            <Show
                when={!listed()}
                fallback={
                    <Outline
                        chart={chart}
                        model={model}
                        ready={setOutline}
                        onOpen={(paper) => openPaper(paper.card)}
                    />
                }
            >
                <AtlasMap
                    chart={chart}
                    home={props.home}
                    coast={props.coast}
                    built={props.built}
                    model={model}
                    inset={inset()}
                    gutter={gutter()}
                    ready={setHandle}
                    unable={() => setFlat(true)}
                    onView={(away, here) => {
                        setAway(away);
                        setHere(here);
                    }}
                    onOpen={(paper) => openPaper(paper.card)}
                    onMenu={(e, target) =>
                        contextMenu(() => menuFor(target))(e)
                    }
                    describedBy="atlas-help"
                />
            </Show>
            <p id="atlas-help" class="atlas-unseen">
                {s.help}
            </p>
            <p class="atlas-unseen" aria-live="polite">
                {spoken()}
            </p>

            <header class="atlas-head" data-window-drag>
                <div class="atlas-title">
                    <h1>{s.title}</h1>
                    <Show
                        when={!props.working}
                        fallback={
                            <p role="status">
                                <i class="spinner" aria-hidden="true" />
                                {props.working}
                            </p>
                        }
                    >
                        <Show
                            when={!listed() && here()}
                            fallback={<p>{whole()}</p>}
                        >
                            {(isle) => (
                                <p>
                                    <Swatch hue={isle().hue} />
                                    {s.here(isle().call)}
                                </p>
                            )}
                        </Show>
                    </Show>
                </div>
                <Show when={model.calendar()} fallback={<span />}>
                    <div class="atlas-lens ui-glass">
                        <Segmented
                            ariaLabel={s.lens}
                            value={model.lens()}
                            options={LENSES.map((value) => ({
                                value,
                                label: s[value],
                            }))}
                            onChange={model.setLens}
                        />
                    </div>
                </Show>
                <div class="atlas-head-tools">
                    <Finder
                        chart={chart}
                        model={model}
                        ref={(focus) => (find = focus)}
                        onPick={(choice) => go(choice, true)}
                        onLeave={toMap}
                    />
                    <div class="ui-tools">
                        <Show when={!flat()}>
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={listing() ? s.map : s.list}
                                title={listing() ? s.map : s.list}
                                onClick={() => setListing(!listing())}
                            >
                                <Icon
                                    name={listing() ? "map" : "list"}
                                    size={17}
                                />
                            </button>
                        </Show>
                        <button
                            type="button"
                            class="ui-icon"
                            aria-label={s.more}
                            aria-haspopup="menu"
                            onClick={(e) =>
                                showMenu(e.currentTarget, props.jobs())
                            }
                        >
                            <Icon name="moreHorizontal" size={18} />
                        </button>
                    </div>
                </div>
            </header>

            <Show when={model.choice()}>
                {(choice) => (
                    <Inspector
                        chart={chart}
                        model={model}
                        choice={choice()}
                        go={go}
                        search={(word) => {
                            model.setQuery(word);
                            find();
                        }}
                    />
                )}
            </Show>

            <div class="atlas-foot">
                <Show when={model.clock()}>
                    {(clock) => (
                        <p class="atlas-clock" aria-hidden="true">
                            {spanText([
                                Math.floor(clock()),
                                Math.floor(clock()),
                            ])}
                        </p>
                    )}
                </Show>
                <div class="atlas-corner">
                    <Legend chart={chart} model={model} />
                    <Show when={!listed()}>
                        <div class="ui-tools atlas-zoom">
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.zoomOut}
                                title={`${s.zoomOut}  -`}
                                disabled={!away()}
                                onClick={() => handle()?.zoom(1 / 1.8)}
                            >
                                <Icon name="minus" size={16} />
                            </button>
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.zoomIn}
                                title={`${s.zoomIn}  +`}
                                onClick={() => handle()?.zoom(1.8)}
                            >
                                <Icon name="plus" size={16} />
                            </button>
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.whole}
                                title={`${s.whole}  0`}
                                disabled={!away()}
                                onClick={() => handle()?.home()}
                            >
                                <Icon name="frame" size={16} />
                            </button>
                        </div>
                    </Show>
                </div>
                <Show when={comparing()}>
                    <Quarters
                        chart={chart}
                        layout={props.home}
                        model={model}
                        quarters={quarters()}
                        onClose={() => setComparing(false)}
                    />
                </Show>
                <Show when={model.calendar()}>
                    {(calendar) => (
                        <TimeStrip
                            chart={chart}
                            model={model}
                            calendar={calendar()}
                            player={player}
                            quarters={
                                quarters().length
                                    ? {
                                          open: comparing(),
                                          toggle: () =>
                                              setComparing(!comparing()),
                                      }
                                    : undefined
                            }
                        />
                    )}
                </Show>
            </div>
        </main>
    );
}
