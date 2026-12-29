// 论文库使用全站任务索引，切换页面时复用已加载的任务。
import { createSignal, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { taskStore } from "../stores/tasks";
import { createLibrary } from "../library/controller";
import Groups from "../library/Groups";
import { tintOf } from "../library/ShelfViews";
import { groupPapers } from "../library";
import TaskList from "../components/TaskList";
import { labelColon, t } from "../i18n";
import "../styles/shelf.css";

/** 排版密度跟随内容区实际宽度：侧栏开合时视口不变，媒体查询感知不到。 */
type Room = "compact" | "regular" | "wide";

export default function Tasks() {
    let page: HTMLElement | undefined;
    let actions: HTMLDivElement | undefined;
    onMount(() => void taskStore.ensureFresh());
    const catalog = createLibrary(() => taskStore.state.tasks);
    const [room, setRoom] = createSignal<Room>("regular");
    const [host, setHost] = createSignal<HTMLElement>();

    onMount(() => {
        const root = page;
        if (!root || typeof ResizeObserver === "undefined") return;
        let watched: HTMLElement | null = null;
        const measure = (observer: ResizeObserver) => {
            const el = document.getElementById("library-sidebar");
            if (el !== watched) {
                if (watched) observer.unobserve(watched);
                if (el) observer.observe(el);
                watched = el;
            }
            setHost(
                el &&
                    el.offsetWidth > 0 &&
                    getComputedStyle(el).visibility !== "hidden"
                    ? el
                    : undefined,
            );
            const width = root.offsetWidth;
            if (width)
                setRoom(
                    width < 620 ? "compact" : width < 1140 ? "regular" : "wide",
                );
        };
        const observer = new ResizeObserver((_entries, self) => measure(self));
        observer.observe(root);
        measure(observer);
        onCleanup(() => observer.disconnect());
    });

    const scope = () =>
        catalog.groups().find((group) => group.id === catalog.selected());
    const groups = (inline: boolean) => (
        <div class="shelf-groups" classList={{ inline }}>
            <Groups catalog={catalog} />
        </div>
    );

    return (
        <main
            class="page paper-library shelf"
            data-room={room()}
            ref={(el) => (page = el)}
        >
            <header class="shelf-head">
                <h1 class="page-title">
                    {t.home.tasks}
                    <Show
                        when={
                            taskStore.state.loaded &&
                            taskStore.state.tasks.length > 0
                        }
                    >
                        <span class="task-count">
                            {groupPapers(taskStore.state.tasks).size}
                        </span>
                    </Show>
                </h1>
                <Show when={scope()}>
                    {(group) => (
                        <p
                            class="shelf-scope"
                            data-tint={tintOf(catalog, group().id)}
                        >
                            {group().name}
                        </p>
                    )}
                </Show>
                <div ref={(el) => (actions = el)} />
            </header>
            <Show when={taskStore.state.loadError}>
                {(err) => (
                    <p class="form-error">
                        {labelColon(t.home.loadFailed)}
                        {err()}{" "}
                        <button
                            type="button"
                            class="btn-ghost"
                            onClick={() => void taskStore.refresh()}
                        >
                            {t.home.retry}
                        </button>
                    </p>
                )}
            </Show>
            {/* 未加载完成先骨架——防闪「还没有任务」空态 */}
            <Show
                when={taskStore.state.loaded}
                fallback={
                    <div class="skel-rows" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                    </div>
                }
            >
                <div class="library-layout">
                    {/* 侧栏可见时研究组住进侧栏；收起、窄屏或独立挂载时留在正文 */}
                    <Show when={host()} keyed fallback={groups(true)}>
                        {(el) => <Portal mount={el}>{groups(false)}</Portal>}
                    </Show>
                    <TaskList
                        tasks={catalog.visible()}
                        catalog={catalog}
                        actions={actions}
                    />
                </div>
            </Show>
        </main>
    );
}
