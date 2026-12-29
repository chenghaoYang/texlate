// 星图的台面：地图铺满，标题、排列方式、搜索、图例、时间条和信息栏浮在上面。
// 这里把它们接到同一份状态上，并管网址。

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
import { contextMenu, showMenu, type MenuEntry } from "../../ui/menu";
import { openPaper } from "../papers";
import AtlasMap, { type MapHandle } from "./AtlasMap";
import { headOf, type Chart, type Isle } from "./chart";
import type { Coast } from "./coast";
import { LENSES, takeControls } from "./controls";
import Finder from "./Finder";
import Inspector from "./Inspector";
import Legend from "./Legend";
import type { Layout } from "./lenses";
import { createModel, type Choice } from "./model";
import Outline, { type OutlineHandle } from "./Outline";
import { Swatch } from "./parts";
import { createPlayer } from "./play";
import Quarters from "./Quarters";
import { quartersOf } from "./strip";
import { kindName, s, spanText } from "./strings";
import TimeStrip from "./TimeStrip";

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

/** 图重画时记下看到哪里：选中的几篇、正在找的词，以及焦点所在 */
export interface Held {
    papers: string[];
    query: string;
    focus?: "find" | "map";
}

// 从阅读器返回时，仍是离开前的地图或列表，四季度小图也照旧开着
const [listing, setListing] = createSignal(false);
const [comparing, setComparing] = createSignal(false);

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
    /** 后台正在做的事；没有在做时为空 */
    working: string;
    /** 更多菜单里与数据有关的几项 */
    jobs(): MenuEntry[];
    /** 刚换掉的那张图看到哪里；不是重画时没有 */
    held?: Held;
    hold(held: Held): void;
}) {
    let host!: HTMLElement;
    let find = () => {};
    const { chart, held } = props;
    const model = createModel(() => chart);
    if (held) {
        model.setQuery(held.query);
        model.choose(held.papers.flatMap((key) => chart.paper(key) ?? []));
    }
    onCleanup(() => {
        const at = document.activeElement;
        props.hold({
            papers: model.chosen().map(({ key }) => key),
            query: model.query(),
            focus: !host.contains(at)
                ? undefined
                : at?.matches("input")
                  ? "find"
                  : "map",
        });
    });
    const player = createPlayer(model);
    const [handle, setHandle] = createSignal<MapHandle>();
    const [outline, setOutline] = createSignal<OutlineHandle>();
    const [flat, setFlat] = createSignal(false);
    const [away, setAway] = createSignal(false);
    const [here, setHere] = createSignal<Isle>();
    const [width, setWidth] = createSignal(1200);
    const listed = () => listing() || flat();

    const quarters = createMemo(() => {
        const calendar = model.calendar();
        return calendar
            ? quartersOf(model.kept(), chart.isles, calendar[1])
            : [];
    });
    /** 小图正开着；筛得只剩一个季度时没有可比的，先收起 */
    const compared = () => comparing() && quarters().length > 0;
    const panel = () => Math.min(PANEL, Math.round(width() * 0.46));
    const rowed = () => model.lens() !== "meaning";
    const gutter = () => (rowed() ? GUTTER[width() < 860 ? 1 : 0] : 0);
    const inset = createMemo(
        (): [number, number, number, number] => [
            BAR + EDGE + (rowed() ? TICKS : 0),
            model.choice() ? panel() + EDGE * 2 : EDGE * 2,
            (model.calendar() ? STRIP + EDGE : 0) +
                (compared() ? QUARTERS + EDGE : 0) +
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
    /** 焦点交给地图或列表 */
    const enter = () =>
        listed()
            ? outline()?.focus()
            : host.querySelector<HTMLElement>(".atlas-map")?.focus();
    /** 地图与列表互换；焦点本来在里面的，跟着过去 */
    const turn = () => {
        const inside = document.activeElement?.closest(
            ".atlas-map, .atlas-outline",
        );
        setListing(!listing());
        if (inside) enter();
    };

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
                // 重画以后岛和空白可能已经换了，这时不必提
                else if (!held) toast.err(s.notHere);
            },
        ),
    );
    // 从别处带着论文过来，地图一就绪就飞到那里；重画时只保证还看得见
    createEffect(
        on(handle, (map) => {
            const choice = model.choice();
            const papers = choice?.kind === "papers";
            if (map && choice && (papers || !held))
                map.reveal(choice, papers && !held);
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

    // ---------- 键盘与菜单 ----------

    /** 一次退一层 */
    const back = () => {
        if (model.clock() !== undefined) player.stop();
        else if (model.query()) model.setQuery("");
        else if (compared()) setComparing(false);
        else if (model.choice()) model.setChoice(undefined);
        else if (listing()) turn();
        else if (away()) handle()?.home();
    };
    const { menuFor, menuOn } = takeControls({
        model,
        map: handle,
        listed,
        flat,
        turn,
        find: () => find(),
        go,
        step: (dx, dy) =>
            listed() ? outline()?.step(dx || dy) : handle()?.step(dx, dy),
        back,
        anchor: () => host.querySelector(".atlas-actions") ?? host,
        origin: () => host.querySelector(".atlas-paper"),
    });
    /** 一打开就选中着东西时，信息栏本来就在，不必滑进来 */
    let settled = false;
    onMount(() => {
        settled = true;
        const watch = new ResizeObserver(() => setWidth(host.clientWidth));
        watch.observe(host);
        onCleanup(() => watch.disconnect());
        setWidth(host.clientWidth || 1200);
        if (held?.focus === "find") find();
        else if (held?.focus) enter();
    });

    const spoken = () => {
        const [paper, more] = model.chosen();
        return paper && !more
            ? s.paperSpoken(
                  headOf(paper).filter(Boolean).join(" · "),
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
                        contextMenu(() => menuFor(target, e))(e)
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
                        onLeave={enter}
                    />
                    <div class="ui-tools">
                        <Show when={!flat()}>
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={listing() ? s.map : s.list}
                                title={listing() ? s.map : s.list}
                                onClick={turn}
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
                        still={!settled}
                        menu={menuOn}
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
                <Show when={compared()}>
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
                                          open: compared(),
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
