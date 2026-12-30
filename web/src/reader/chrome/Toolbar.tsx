// 工具栏：左边返回和换视图，中间标题，右边是页码和这个视图用得上的工具。
// 不常用的都收在「…」里，内容见 actions.ts，每一样在命令表里也找得到。

import { createMemo, Show } from "solid-js";
import Icon from "../../components/Icon";
import Segmented from "../../components/Segmented";
import InsightButton from "../../insight/InsightButton";
import { languageOf } from "../../library/Editions";
import { entryOf, titleOf, type Entry } from "../../library/entries";
import { paperOf } from "../../library/shelf";
import { a } from "../../library/strings";
import { ago } from "../../library/when";
import { goBack, navigate, route } from "../../router";
import { taskStore } from "../../stores/tasks";
import { onPaper } from "../../theme/onPaper";
import TypeButton from "../../typography/TypeButton";
import { showMenu, type MenuEntry } from "../../ui/menu";
import { openFind } from "../cmd/pageCommands";
import { rc } from "../cmd/strings";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import { isPaged } from "../state/views";
import Heading from "./Heading";
import Look from "./Look";
import PageBox from "./PageBox";
import { s } from "./strings";
import "./toolbar.css";

/** 从别的论文跳过来的，先回那一篇，再回之前的页面 */
function Back(props: { nav: NavController }) {
    const source = () => {
        const id = props.nav.fromTask();
        const task = id && taskStore.task(id);
        return task ? titleOf(entryOf(task, paperOf(id))) : id;
    };
    const label = () => {
        const name = source();
        return name ? s.backTo(name) : s.back;
    };
    return (
        <div class="ui-tools">
            <button
                type="button"
                class="ui-icon"
                title={label()}
                aria-label={label()}
                onClick={() => (source() ? props.nav.returnToSrc() : goBack())}
            >
                <Icon name="chevronLeft" size={17} />
            </button>
        </div>
    );
}

/** 五个视图里有内容的那几个。放不下时换成一个写着当前视图的菜单键 */
function Views(props: { store: ReaderStore; nav: NavController }) {
    const options = createMemo(() =>
        props.store.views().map((value) => ({ value, label: s.short[value] })),
    );
    const menu = (): MenuEntry[] =>
        options().map(({ value, label }, at) => ({
            label,
            keys: String(at + 1),
            checked: value === props.store.mode(),
            run: () => props.nav.planModeChange(value),
        }));
    return (
        <Show when={options().length > 1}>
            <div class="rd-views">
                <Segmented
                    ariaLabel={s.views}
                    options={options()}
                    value={props.store.mode()}
                    onChange={(mode) => props.nav.planModeChange(mode)}
                />
            </div>
            <button
                type="button"
                class="rd-view-key ui-tools"
                aria-haspopup="menu"
                aria-label={`${s.views}${s.comma}${s.short[props.store.mode()]}`}
                onClick={(e) => showMenu(e.currentTarget, menu())}
            >
                {s.short[props.store.mode()]}
                <Icon name="chevronDown" size={11} />
            </button>
        </Show>
    );
}

/** 同一篇有几个译本时，在标题旁边换 */
function EditionKey(props: { entry: Entry; taskId: string }) {
    const menu = (): MenuEntry[] => {
        const { editions } = props.entry;
        const arxivId = props.entry.task.arxiv_id;
        const now = route();
        const from = now.page === "reader" ? now.from : undefined;
        return [
            ...[...editions]
                .sort((a, b) => b.created_at - a.created_at)
                .map((task) => ({
                    label: [languageOf(task), task.model, ago(task.created_at)]
                        .filter(Boolean)
                        .join(" · "),
                    checked: task.task_id === props.taskId,
                    run: () =>
                        navigate(
                            { page: "reader", taskId: task.task_id, from },
                            { replace: true },
                        ),
                })),
            ...(arxivId
                ? ([
                      "-",
                      {
                          label: a.another,
                          run: () => navigate({ page: "home", arxivId }),
                      },
                  ] as const)
                : []),
        ];
    };
    return (
        <Show when={props.entry.editions.length > 1}>
            <button
                type="button"
                class="rd-editions"
                aria-haspopup="menu"
                onClick={(e) => showMenu(e.currentTarget, menu())}
            >
                {s.editions(props.entry.editions.length)}
                <Icon name="chevronDown" size={10} />
            </button>
        </Show>
    );
}

export default function Toolbar(props: {
    store: ReaderStore;
    nav: NavController;
    /** 「…」里的内容 */
    menu(): MenuEntry[];
    /** 点标题看译文信息 */
    onHeading(): void;
    /** 和正文是同一张纸 */
    paper: boolean;
    /** 让到窗口外面去了 */
    away: boolean;
    ref(el: HTMLElement): void;
    moreRef(el: HTMLElement): void;
}) {
    const mode = () => props.store.mode();
    /** 分页的原文和译文 */
    const paged = () => props.store.hasPaper() && isPaged(mode());
    const reflowed = () => props.store.hasPaper() && mode() === "reading";
    return (
        <header
            ref={(el) => props.ref(el)}
            class="rd-bar"
            {...onPaper(props.paper)}
            data-window-drag
            data-away={props.away ? "" : undefined}
        >
            <div class="rd-lead">
                <Back nav={props.nav} />
                <Views store={props.store} nav={props.nav} />
            </div>
            <div class="rd-title">
                <Heading
                    name={props.store.name()}
                    entry={props.store.entry()}
                    onOpen={() => props.onHeading()}
                />
                <Show when={props.store.entry()}>
                    {(entry) => (
                        <EditionKey
                            entry={entry()}
                            taskId={props.store.taskId()}
                        />
                    )}
                </Show>
            </div>
            <div class="rd-trail">
                <Show when={paged()}>
                    <PageBox store={props.store} nav={props.nav} />
                </Show>
                <div class="ui-tools">
                    <Show when={paged()}>
                        <button
                            type="button"
                            class="ui-icon rd-find-key"
                            title={rc.find}
                            aria-label={rc.find}
                            onClick={() => openFind(props.store)}
                        >
                            <Icon name="search" size={17} />
                        </button>
                        <Look store={props.store} nav={props.nav} />
                    </Show>
                    <Show when={reflowed() || mode() === "insight"}>
                        <TypeButton />
                    </Show>
                    <Show
                        when={
                            (paged() || reflowed()) &&
                            props.store.views().includes("insight")
                        }
                    >
                        <InsightButton class="ui-icon" />
                    </Show>
                    <button
                        ref={(el) => props.moreRef(el)}
                        type="button"
                        class="ui-icon"
                        title={s.more}
                        aria-label={s.more}
                        aria-haspopup="menu"
                        onClick={(e) => showMenu(e.currentTarget, props.menu())}
                    >
                        <Icon name="moreHorizontal" size={17} />
                    </button>
                </div>
            </div>
        </header>
    );
}
