// 榜单 —— 大家这一阵在看什么，哪些和你在读的有关。排法、时间和方向收成一行，
// 搜索时整页换成结果。

import { createEffect, on, onCleanup, onMount, Show } from "solid-js";
import Icon from "../../components/Icon";
import Segmented from "../../components/Segmented";
import { keepTime } from "../../library/when";
import { paperFocus } from "../../paper/menu";
import { roam } from "../../paper/roam";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { provideCommands, type Command } from "../../ui/commands";
import { showMenu } from "../../ui/menu";
import PageHeader from "../../ui/PageHeader";
import SearchField from "../../ui/SearchField";
import Title from "../../ui/Title";
import { loadSaved } from "../papers";
import {
    choice,
    choose,
    current,
    isRanked,
    MORE_SORTS,
    onlyMine,
    open,
    place,
    query,
    related,
    reload,
    setOnlyMine,
    setQuery,
    SORTS,
    SPANS,
} from "./chart";
import { isBare } from "./mine";
import Ranking from "./Ranking";
import Results from "./Results";
import { s, spanText } from "./strings";
import TopicMenu from "./TopicMenu";
import "./charts.css";

/** 连着点几个方向时，停下来才去取 */
const PICKING_MS = 350;

export default function ChartsPage() {
    let main!: HTMLElement;
    let focusSearch = () => {};
    let openTopics = () => {};
    const searching = () => !!query().trim();
    const ranked = () => isRanked(choice().sort);
    keepTime();

    onMount(() => {
        void taskStore.ensureFresh();
        if (!settingsStore.serverMode()) void loadSaved();
        if (!searching()) main.scrollTop = place.top;
        const back = () => !document.hidden && open();
        document.addEventListener("visibilitychange", back);
        onCleanup(() => document.removeEventListener("visibilitychange", back));
    });
    createEffect(
        on(choice, (now, before) => {
            if (before) main.scrollTop = 0;
            const wait =
                before && before.topics !== now.topics ? PICKING_MS : 0;
            const timer = window.setTimeout(open, wait);
            onCleanup(() => window.clearTimeout(timer));
        }),
    );

    // ---------------------------------------------------------- 标题下的一句话

    /** 能不能说出哪些和自己有关：库里要有论文，榜也要取到了 */
    const known = () =>
        !settingsStore.serverMode() && !isBare() && current().listing;
    const summary = () => {
        if (searching()) return s.searchNote;
        const about = s.about(choice().sort, spanText(choice().span));
        const chart = known();
        if (!settingsStore.serverMode() && isBare()) return s.bare(about);
        if (!chart || !chart.papers.length) return s.plain(about);
        const n = related().length;
        if (onlyMine()) return n ? s.only(about, n) : s.plain(about);
        const top = chart.papers.length;
        return n
            ? s.mine(about, top, n, ranked())
            : s.none(about, top, ranked());
    };

    // ---------------------------------------------------------- 工具与命令

    const spanItems = (): Command[] =>
        SPANS.map((span) => ({
            id: `charts-span-${span}`,
            label: s.spans[span],
            checked: choice().span === span,
            run: () => choose({ span }),
        }));
    const sortItems = (sorts = [...SORTS, ...MORE_SORTS]): Command[] =>
        sorts.map((sort) => ({
            id: `charts-sort-${sort}`,
            label: s.sortBy[sort],
            checked: choice().sort === sort,
            run: () => choose({ sort }),
        }));
    const mineItem = (): Command => ({
        id: "charts-mine",
        label: s.onlyMine,
        checked: onlyMine(),
        disabled: settingsStore.serverMode() || isBare(),
        run: () => setOnlyMine(!onlyMine()),
    });
    const reloadItem = (): Command => ({
        id: "charts-reload",
        label: s.refresh,
        icon: "retry",
        disabled: !!current().busy,
        run: () => {
            main.scrollTop = 0;
            reload();
        },
    });
    provideCommands(() => ({
        commands: [
            {
                id: "charts-search",
                label: s.search,
                icon: "search",
                keys: "⌘F",
                menu: "edit",
                run: () => focusSearch(),
            },
            {
                id: "charts-sort",
                label: s.sort,
                icon: "sort",
                submenu: true,
                children: () => sortItems(),
                run: () => {},
            },
            {
                id: "charts-span",
                label: s.span,
                icon: "calendar",
                submenu: true,
                disabled: !ranked(),
                children: spanItems,
                run: () => {},
            },
            {
                id: "charts-topics",
                label: s.chooseTopics,
                icon: "filter",
                run: () => openTopics(),
            },
            mineItem(),
            reloadItem(),
        ],
    }));

    const enter = () => main.querySelector<HTMLElement>("[data-roam]")?.focus();

    return (
        <main
            class="page headed wide charts"
            ref={(el) => (main = el)}
            onScroll={() => {
                if (!searching()) place.top = main.scrollTop;
            }}
            onKeyDown={roam}
            {...paperFocus()}
        >
            <PageHeader
                title={s.title}
                note={
                    <>
                        <Title text={summary()} />
                        <Show
                            when={
                                !searching() &&
                                (onlyMine() || (known() && related().length))
                            }
                        >
                            <button
                                type="button"
                                class="ui-link"
                                aria-pressed={onlyMine()}
                                onClick={() => setOnlyMine(!onlyMine())}
                            >
                                {onlyMine()
                                    ? s.showAll
                                    : s.showOnly(related().length)}
                            </button>
                        </Show>
                    </>
                }
                tools={
                    <>
                        <SearchField
                            value={query()}
                            label={s.search}
                            onSearch={(text) => {
                                setQuery(text);
                                main.scrollTop = searching() ? 0 : place.top;
                            }}
                            ref={(focus) => (focusSearch = focus)}
                            leave={enter}
                        />
                        <span class="ui-tools">
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.more}
                                aria-haspopup="menu"
                                title={s.more}
                                onClick={(e) =>
                                    showMenu(e.currentTarget, [
                                        ...sortItems([...MORE_SORTS]),
                                        "-",
                                        mineItem(),
                                        reloadItem(),
                                    ])
                                }
                            >
                                <Icon name="moreHorizontal" size={17} />
                            </button>
                        </span>
                    </>
                }
            />
            <Show when={!searching()} fallback={<Results />}>
                <div class="charts-bar">
                    <Segmented
                        ariaLabel={s.sort}
                        value={choice().sort}
                        options={[
                            ...SORTS,
                            ...MORE_SORTS.filter(
                                (sort) => sort === choice().sort,
                            ),
                        ].map((sort) => ({
                            value: sort,
                            label: s.sorts[sort],
                        }))}
                        onChange={(sort) => choose({ sort })}
                    />
                    <span>
                        <Show when={ranked()}>
                            <button
                                type="button"
                                class="ui-pick"
                                aria-haspopup="menu"
                                onClick={(e) =>
                                    showMenu(e.currentTarget, spanItems())
                                }
                            >
                                {s.spans[choice().span]}
                                <Icon name="chevronDown" size={11} />
                            </button>
                        </Show>
                        <TopicMenu ref={(show) => (openTopics = show)} />
                    </span>
                </div>
                <Ranking />
            </Show>
        </main>
    );
}
