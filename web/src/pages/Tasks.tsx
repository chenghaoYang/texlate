// 论文库：继续阅读、筛选与清单。分组在侧栏里，见 library/SidebarGroups。

import {
    createMemo,
    createSignal,
    For,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import Icon from "../components/Icon";
import { loadSaved } from "../explore/papers";
import { createActions } from "../library/actions";
import Collection from "../library/Collection";
import ContinueReading from "../library/ContinueReading";
import { coverElement, createDesk } from "../library/desk";
import Editions from "../library/Editions";
import { titleOf, type State } from "../library/entries";
import { draftGroup } from "../library/filing";
import FilterBar from "../library/FilterBar";
import { hints } from "../library/hints";
import InsightBatch from "../insight/InsightBatch";
import InsightPanel from "../insight/InsightPanel";
import Nothing from "../library/Nothing";
import PaperInfo from "../library/PaperInfo";
import { keyOf } from "../library/paperCommands";
import { keepPlace } from "../library/place";
import RecentlyDeleted from "../library/RecentlyDeleted";
import { pickAll } from "../library/selection";
import SelectionBar from "../library/SelectionBar";
import {
    groupOf,
    keepShelfFresh,
    REVIEW,
    shelf,
    states,
    UNFILED,
} from "../library/shelf";
import { a, s } from "../library/strings";
import { canStudy } from "../library/study";
import Suggestion from "../library/Suggestion";
import { loadTrash, trash } from "../library/trash";
import { measure, slim, spare } from "../library/upkeep";
import { layout, LAYOUTS, zoom } from "../library/view";
import { keepTime } from "../library/when";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { fmtBytes } from "../taskFiles";
import { provideCommands, type Command } from "../ui/commands";
import { edgeScroll } from "../ui/edgeScroll";
import { showMenu, type MenuEntry } from "../ui/menu";
import PageHeader from "../ui/PageHeader";
import SearchField from "../ui/SearchField";
import "../styles/library.css";

const VIEW_ICON = { covers: "grid", list: "list" } as const;
/** 不到这么多篇，一眨眼就整理好了，不必说 */
const WORTH_SAYING = 15;

export default function Tasks() {
    let page!: HTMLElement;
    let focusSearch = () => {};
    const desk = createDesk();
    const actions = createActions(desk);
    const [binOpen, setBinOpen] = createSignal(false);
    const list = () => page.querySelector<HTMLElement>(".lib-list");

    keepTime();
    keepShelfFresh();
    keepPlace(() => page, desk);
    onMount(() => {
        void taskStore.ensureFresh();
        // 服务是不是在这台电脑上、有没有访达，问过才知道
        if (!settingsStore.loaded()) void settingsStore.refresh();
        if (!settingsStore.serverMode()) {
            void loadSaved();
            // 删掉的论文不算在「稍后读」里，要知道是哪些
            void loadTrash().catch(() => {});
        }
        onCleanup(actions.closeAll);
        onCleanup(edgeScroll(page));
        // 从别的页面回来时，方向键直接可用
        if (document.activeElement === document.body)
            list()?.focus({ preventScroll: true });
    });

    const group = () => groupOf(desk.scope());
    const title = () =>
        group()?.name ??
        (desk.scope() === UNFILED
            ? s.unfiled
            : desk.scope() === REVIEW
              ? s.review
              : s.library);
    const papersIn = (state: State) => {
        const now = states();
        return desk.inScope().filter(({ id }) => now.get(id) === state);
    };
    const note = createMemo(() => {
        const papers = desk.inScope().length;
        if (!papers) return "";
        if (desk.scope() === REVIEW) return s.reviewNote;
        const tidying = shelf.pending >= WORTH_SAYING;
        // 读到哪里也是整理时才知道的
        const reading = tidying ? 0 : papersIn("reading").length;
        const active = papersIn("active").length;
        return [
            s.total(papers),
            reading ? s.totalReading(reading) : "",
            active ? s.totalActive(active) : "",
            tidying ? s.tidying(shelf.pending) : "",
        ]
            .filter(Boolean)
            .join(s.of);
    });
    /** 库里还没有论文，正在存过的里面找。平时那块牌子上写着去处，不必再列筛选 */
    const seekingKept = () =>
        desk.outside().length > 0 &&
        (desk.tags().size > 0 || !!desk.query().trim());
    const failed = createMemo(() => papersIn("failed"));
    const studied = createMemo(() => desk.all().filter(canStudy));

    const more = (): MenuEntry[] => [
        {
            label: a.all,
            keys: "⌘A",
            disabled: !desk.ids().length,
            run: () => desk.select(pickAll(desk.selection(), desk.ids())),
        },
        {
            label: s.newGroupMenu,
            icon: "folderPlus",
            disabled: !shelf.loaded,
            run: () => draftGroup(),
        },
        "-",
        {
            label: trash().length ? s.trashMenu(trash().length) : s.trash,
            icon: "trash",
            run: () => setBinOpen(true),
        },
        {
            label: spare() ? s.slimSize(fmtBytes(spare())) : s.slim,
            icon: "slim",
            disabled: spare() === 0,
            run: () => void slim(),
        },
        ...(failed().length
            ? [
                  "-" as const,
                  {
                      label: s.removeFailed(failed().length),
                      danger: true,
                      run: () => actions.remove(failed()),
                  },
              ]
            : []),
    ];

    // -------------------------------------------------------- 命令

    provideCommands(() => {
        const papers = desk.current();
        return {
            subject:
                papers.length > 1
                    ? a.picked(papers.length)
                    : papers[0] && titleOf(papers[0]),
            papers: papers.map(keyOf),
            commands: papers.length
                ? actions
                      .parts(
                          papers,
                          () =>
                              coverElement(desk.selection().cursor ?? "") ??
                              document.body,
                      )
                      .flat()
                : [],
        };
    });
    provideCommands(() => {
        const views: Command[] = LAYOUTS.map((mode) => ({
            id: `library.view.${mode}`,
            label: mode === "covers" ? s.asCovers : s.asList,
            icon: VIEW_ICON[mode],
            checked: layout.get() === mode,
            run: () => layout.set(mode),
        }));
        const covers = layout.get() === "covers";
        return {
            hints: hints(),
            commands: [
                {
                    id: "library.search",
                    label: s.search,
                    icon: "search",
                    keys: "⌘F",
                    menu: "edit",
                    run: () => focusSearch(),
                },
                {
                    id: "library.all",
                    label: a.all,
                    keys: "⌘A",
                    menu: false,
                    run: () =>
                        desk.select(pickAll(desk.selection(), desk.ids())),
                },
                ...views,
                {
                    id: "library.bigger",
                    label: s.bigger,
                    icon: "zoomIn",
                    keys: "⌘+",
                    holds: true,
                    disabled: !covers,
                    run: () => zoom(1),
                },
                {
                    id: "library.smaller",
                    label: s.smaller,
                    icon: "zoomOut",
                    keys: "⌘-",
                    holds: true,
                    disabled: !covers,
                    run: () => zoom(-1),
                },
                {
                    id: "library.trash",
                    label: s.trash,
                    icon: "trash",
                    menu: "file",
                    aliases: ["trash", "restore", "废纸篓", "找回"],
                    run: () => setBinOpen(true),
                },
                {
                    id: "library.slim",
                    label: s.slim,
                    icon: "slim",
                    menu: "file",
                    rare: true,
                    aliases: ["disk", "空间", "磁盘"],
                    run: () => void slim(),
                },
            ],
        };
    });

    return (
        <main
            class="page headed wide lib"
            ref={(el) => (page = el)}
            data-ready={taskStore.state.loaded ? "" : undefined}
        >
            <PageHeader
                title={title()}
                over={group() && s.groups}
                note={note()}
                aside={
                    <Show when={desk.scope() !== REVIEW}>
                        <Suggestion desk={desk} />
                    </Show>
                }
                tools={
                    <>
                        <SearchField
                            value={desk.query()}
                            onSearch={desk.search}
                            label={
                                group() ? s.searchIn(group()!.name) : s.search
                            }
                            hint={s.searchHint}
                            ref={(focus) => (focusSearch = focus)}
                            leave={() => {
                                desk.flush();
                                list()?.focus({ preventScroll: true });
                            }}
                        />
                        <Show
                            when={
                                !settingsStore.serverMode() &&
                                studied().length > 0
                            }
                        >
                            <InsightBatch papers={studied()} />
                        </Show>
                        <div
                            class="ui-tools"
                            role="group"
                            aria-label={s.layout}
                        >
                            <For each={LAYOUTS}>
                                {(mode) => (
                                    <button
                                        type="button"
                                        class="ui-icon"
                                        aria-label={s[mode]}
                                        title={s[mode]}
                                        aria-pressed={layout.get() === mode}
                                        onClick={() => layout.set(mode)}
                                    >
                                        <Icon
                                            name={VIEW_ICON[mode]}
                                            size={18}
                                            weight={
                                                layout.get() === mode
                                                    ? "fill"
                                                    : "regular"
                                            }
                                        />
                                    </button>
                                )}
                            </For>
                        </div>
                        <div class="ui-tools">
                            <button
                                type="button"
                                class="ui-icon"
                                aria-label={s.more}
                                title={s.more}
                                aria-haspopup="menu"
                                onPointerEnter={measure}
                                onFocus={measure}
                                onClick={(e) =>
                                    showMenu(e.currentTarget, more())
                                }
                            >
                                <Icon name="moreHorizontal" size={18} />
                            </button>
                        </div>
                    </>
                }
            />
            <Show when={!desk.scope() && !desk.query().trim()}>
                <ContinueReading desk={desk} actions={actions} />
            </Show>
            <Show
                when={taskStore.state.loaded || taskStore.state.loadError}
                fallback={<div class="lib-waiting" aria-hidden="true" />}
            >
                <Show when={desk.inScope().length || seekingKept()}>
                    <FilterBar desk={desk} />
                </Show>
                <Show
                    when={desk.ids().length}
                    fallback={<Nothing desk={desk} />}
                >
                    <Collection
                        desk={desk}
                        actions={actions}
                        layout={layout.get()}
                        page={() => page}
                    />
                </Show>
            </Show>
            <SelectionBar desk={desk} actions={actions} />
            <Editions
                shown={actions.editions()}
                onClose={() => actions.setEditions(undefined)}
            />
            <PaperInfo desk={desk} actions={actions} />
            <RecentlyDeleted
                open={binOpen()}
                onClose={() => setBinOpen(false)}
            />
            <Show when={actions.insight()} keyed>
                {(entry) => (
                    <InsightPanel
                        id={entry.task.task_id}
                        title={titleOf(entry)}
                        origin={() => coverElement(entry.id)}
                        onClose={() => actions.setInsight(undefined)}
                        onPage={(originalPage) =>
                            navigate({
                                page: "reader",
                                taskId: entry.task.task_id,
                                originalPage,
                            })
                        }
                    />
                )}
            </Show>
        </main>
    );
}
