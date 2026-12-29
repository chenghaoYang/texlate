// SidebarGroups —— 侧栏里的论文分组，在任何页面都在：点开一组、把论文拖进去、
// 拖动排序、双击改名，右键换色与删除。行的样子与侧栏其他行同一套。

import {
    createMemo,
    createSignal,
    For,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import Icon, { type IconName } from "../components/Icon";
import Link from "../components/Link";
import { carriesPapers, droppedPapers } from "../explore/papers";
import { navigate, route } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { provideCommands } from "../ui/commands";
import { composing, typing } from "../ui/keys";
import { contextMenu, type MenuEntry } from "../ui/menu";
import { REVIEW, UNFILED } from "./desk";
import { entriesOf } from "./entries";
import GroupEditor from "./GroupEditor";
import {
    arrangeGroups,
    deleteGroup,
    draftGroup,
    HUES,
    keepShelfFresh,
    moveTo,
    paperOf,
    recolorGroup,
    renameGroup,
    shelf,
} from "./shelf";
import { s } from "./strings";
import "../styles/library-groups.css";

/** 拖动分组排序时用的类型，与拖论文区分开 */
const GROUP = "application/x-texlate-group";
/** 拖着论文停在收起的小标题上，过这么久展开 */
const SPRING_MS = 500;
const LANDED_MS = 700;
const FOLDED = "texlate-library-groups-folded";

const readFolded = () => {
    try {
        return localStorage.getItem(FOLDED) === "1";
    } catch {
        return false;
    }
};

/** 拖来的论文换成任务 ID；没有收入论文库的不算 */
const tasksOf = (keys: readonly string[]): string[] =>
    keys.flatMap((key) => {
        const [kind, id] = [
            key.slice(0, key.indexOf(":")),
            key.slice(key.indexOf(":") + 1),
        ];
        if (kind === "task") return taskStore.task(id) ? [id] : [];
        return taskStore.taskByArxiv(id)?.task_id ?? [];
    });

export default function SidebarGroups() {
    let plus!: HTMLButtonElement;
    const [folded, setFolded] = createSignal(readFolded());
    const [renaming, setRenaming] = createSignal<string>();
    /** 拖着论文时鼠标所在的一行，以及刚落下的那一行 */
    const [over, setOver] = createSignal<string>();
    const [landed, setLanded] = createSignal<string>();
    /** 正在拖动排序的分组，和它会插到谁的前面；end 表示末尾 */
    const [moving, setMoving] = createSignal<string>();
    const [slot, setSlot] = createSignal<string>();

    keepShelfFresh();
    provideCommands(() => ({
        commands: [
            {
                id: "library.newGroup",
                label: s.newGroupMenu,
                icon: "folderPlus",
                menu: "file",
                aliases: ["group", "folder", "分类"],
                run: () => draftGroup(),
            },
        ],
    }));

    const counts = createMemo(() => {
        const at = new Map<string, number>();
        const add = (key: string) => at.set(key, (at.get(key) ?? 0) + 1);
        for (const { paper } of entriesOf(taskStore.state.tasks, paperOf)) {
            add(paper?.group_id ?? UNFILED);
            if (paper?.suggestion) add(REVIEW);
        }
        return at;
    });
    const here = () => {
        const now = route();
        return now.page === "tasks" ? now.group : undefined;
    };
    const order = () => shelf.groups.map((group) => group.id);

    const fold = (next: boolean) => {
        setFolded(next);
        try {
            localStorage.setItem(FOLDED, next ? "1" : "0");
        } catch {
            // 隐私模式下只在本次会话生效
        }
    };

    // -------------------------------------------------------- 接住拖来的论文

    let spring: number | undefined;
    /** 因为拖动才展开的，没放下就收回去 */
    let sprung = false;
    const unspring = (dropped: boolean) => {
        window.clearTimeout(spring);
        spring = undefined;
        if (sprung && !dropped) setFolded(true);
        sprung = false;
    };
    onMount(() => {
        const done = () => {
            setOver(undefined);
            setMoving(undefined);
            setSlot(undefined);
            unspring(false);
        };
        // 拖到一半取消或落在别处时，源元素可能已经不在，听窗口的
        window.addEventListener("dragend", done);
        window.addEventListener("drop", done);
        onCleanup(() => {
            window.removeEventListener("dragend", done);
            window.removeEventListener("drop", done);
            window.clearTimeout(spring);
        });
    });

    const receive = (row: string, papers: string[]) => {
        if (!papers.length) {
            toast.err(s.notInLibrary);
            return;
        }
        if (row === UNFILED) void moveTo(papers, null);
        else void moveTo(papers, row);
        setLanded(row);
        window.setTimeout(() => setLanded(undefined), LANDED_MS);
    };
    /** 一行作为落点要听的几个事件 */
    const target = (row: string) => ({
        onDragEnter: (e: DragEvent) => {
            if (carriesPapers(e)) setOver(row);
        },
        onDragOver: (e: DragEvent & { currentTarget: HTMLElement }) => {
            if (carriesPapers(e)) {
                e.preventDefault();
                e.dataTransfer!.dropEffect = "move";
                setOver(row);
            } else if (moving() && row !== UNFILED) {
                e.preventDefault();
                e.dataTransfer!.dropEffect = "move";
                const box = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > box.top + box.height / 2;
                const at = order().indexOf(row) + (after ? 1 : 0);
                setSlot(order()[at] ?? "end");
            }
        },
        onDragLeave: (e: DragEvent & { currentTarget: HTMLElement }) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                setOver((now) => (now === row ? undefined : now));
        },
        onDrop: (e: DragEvent) => {
            const moved = moving();
            if (carriesPapers(e)) {
                e.preventDefault();
                unspring(true);
                receive(row, tasksOf(droppedPapers(e)));
            } else if (moved && slot()) {
                e.preventDefault();
                shift(moved, slot()!);
            }
        },
    });

    // -------------------------------------------------------- 整理分组

    const shift = (id: string, before: string) => {
        if (id === before) return;
        const rest = order().filter((other) => other !== id);
        const at = before === "end" ? rest.length : rest.indexOf(before);
        void arrangeGroups([...rest.slice(0, at), id, ...rest.slice(at)]);
    };
    /** 往上或往下挪一位 */
    const nudge = (id: string, by: -1 | 1) => {
        const next = order();
        const at = next.indexOf(id);
        if (at + by < 0 || at + by >= next.length) return;
        next.splice(at, 1);
        next.splice(at + by, 0, id);
        void arrangeGroups(next);
    };
    const remove = async (id: string) => {
        const showing = here() === id;
        if ((await deleteGroup(id)) && showing)
            navigate({ page: "tasks" }, { replace: true });
    };
    const menu = (id: string): MenuEntry[] => {
        const group = shelf.groups.find((item) => item.id === id)!;
        const at = order().indexOf(id);
        return [
            { label: s.rename, icon: "edit", run: () => setRenaming(id) },
            {
                label: s.up,
                icon: "arrowUp",
                keys: "⌥↑",
                disabled: at === 0,
                run: () => nudge(id, -1),
            },
            {
                label: s.down,
                icon: "arrowDown",
                keys: "⌥↓",
                disabled: at === order().length - 1,
                run: () => nudge(id, 1),
            },
            {
                group: s.color,
                items: HUES.map((hue) => ({
                    label: s.hues[hue],
                    hue,
                    checked: group.hue === hue,
                    run: () => void recolorGroup(id, hue),
                })),
            },
            "-",
            {
                label: s.deleteGroup,
                icon: "trash",
                keys: "⌫",
                danger: true,
                run: () => void remove(id),
            },
        ];
    };
    const onRowKey = (id: string) => (e: KeyboardEvent) => {
        // 改名时的按键是在打字，不是对这一行的操作
        if (composing(e) || typing(e.target)) return;
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown"))
            nudge(id, e.key === "ArrowUp" ? -1 : 1);
        else if (e.key === "F2") setRenaming(id);
        else if (e.key === "Backspace") void remove(id);
        else return;
        e.preventDefault();
        e.stopPropagation();
    };

    // -------------------------------------------------------- 画出来

    const Name = (props: { id: string; name: string }) => {
        return (
            <Show
                when={renaming() === props.id}
                fallback={<span>{props.name}</span>}
            >
                <input
                    class="side-name"
                    aria-label={s.newGroupName}
                    value={props.name}
                    maxLength={80}
                    ref={(el) =>
                        queueMicrotask(() => {
                            el.focus();
                            el.select();
                        })
                    }
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                    }}
                    onKeyDown={(e) => {
                        if (composing(e)) return;
                        e.stopPropagation();
                        if (e.key !== "Enter" && e.key !== "Escape") return;
                        e.preventDefault();
                        if (e.key === "Escape")
                            e.currentTarget.value = props.name;
                        // 光标回到这一行，输入框随之失去焦点，名字在那时保存
                        e.currentTarget.closest("a")?.focus();
                    }}
                    onBlur={(e) => {
                        if (renaming() !== props.id) return;
                        setRenaming(undefined);
                        void renameGroup(props.id, e.currentTarget.value);
                    }}
                />
            </Show>
        );
    };
    const Plain = (props: { at: string; label: string; icon: IconName }) => (
        <Show when={counts().get(props.at)}>
            {(count) => (
                <Link
                    class="shell-row side-group"
                    to={{ page: "tasks", group: props.at }}
                    tabindex={here() === props.at ? 0 : -1}
                    aria-current={here() === props.at ? "page" : undefined}
                    data-over={over() === props.at ? "" : undefined}
                    data-landed={landed() === props.at ? "" : undefined}
                    draggable={false}
                    {...(props.at === UNFILED ? target(UNFILED) : {})}
                >
                    <Icon
                        name={props.icon}
                        size={18}
                        weight={here() === props.at ? "fill" : "regular"}
                    />
                    <span>{props.label}</span>
                    <small>{count()}</small>
                </Link>
            )}
        </Show>
    );

    return (
        <Show when={taskStore.state.tasks.length || shelf.groups.length}>
            <h2
                class="side-head"
                onDragEnter={(e) => {
                    if (!carriesPapers(e) || !folded() || spring) return;
                    spring = window.setTimeout(() => {
                        sprung = true;
                        setFolded(false);
                    }, SPRING_MS);
                }}
                onDragLeave={(e) => {
                    if (
                        e.currentTarget.contains(e.relatedTarget as Node | null)
                    )
                        return;
                    if (!sprung) unspring(false);
                }}
            >
                <button
                    type="button"
                    aria-expanded={!folded()}
                    onClick={() => fold(!folded())}
                >
                    {s.groups}
                    <Icon name="chevronDown" size={9} />
                </button>
                <button
                    type="button"
                    class="side-add"
                    ref={(el) => (plus = el)}
                    aria-label={s.newGroup}
                    title={s.newGroup}
                    data-over={over() === "new" ? "" : undefined}
                    onClick={() => draftGroup([], plus)}
                    onDragOver={(e) => {
                        if (!carriesPapers(e)) return;
                        e.preventDefault();
                        setOver("new");
                    }}
                    onDragLeave={() => setOver(undefined)}
                    onDrop={(e) => {
                        const papers = tasksOf(droppedPapers(e));
                        e.preventDefault();
                        if (papers.length) draftGroup(papers, plus);
                        else toast.err(s.notInLibrary);
                    }}
                >
                    <Icon name="plus" size={13} />
                </button>
            </h2>
            <Show when={!folded()}>
                <For each={order()}>
                    {(id) => {
                        const group = () =>
                            shelf.groups.find((item) => item.id === id);
                        return (
                            <Show when={group()}>
                                {(at) => (
                                    <Link
                                        class="shell-row side-group hued"
                                        style={{ "--hue": at().hue }}
                                        to={{ page: "tasks", group: id }}
                                        tabindex={here() === id ? 0 : -1}
                                        aria-current={
                                            here() === id ? "page" : undefined
                                        }
                                        data-over={
                                            over() === id ? "" : undefined
                                        }
                                        data-landed={
                                            landed() === id ? "" : undefined
                                        }
                                        data-moving={
                                            moving() === id ? "" : undefined
                                        }
                                        data-slot={
                                            slot() === id ? "" : undefined
                                        }
                                        draggable={renaming() !== id}
                                        onDragStart={(e) => {
                                            e.dataTransfer?.setData(GROUP, id);
                                            if (e.dataTransfer)
                                                e.dataTransfer.effectAllowed =
                                                    "move";
                                            setMoving(id);
                                        }}
                                        onDblClick={() => setRenaming(id)}
                                        onContextMenu={contextMenu(() =>
                                            menu(id),
                                        )}
                                        onKeyDown={onRowKey(id)}
                                        {...target(id)}
                                    >
                                        <Icon
                                            name="folder"
                                            size={18}
                                            weight={
                                                here() === id
                                                    ? "fill"
                                                    : "regular"
                                            }
                                        />
                                        <Name id={id} name={at().name} />
                                        <small>{counts().get(id) ?? 0}</small>
                                    </Link>
                                )}
                            </Show>
                        );
                    }}
                </For>
                <Show when={moving()}>
                    <i
                        class="side-end"
                        data-slot={slot() === "end" ? "" : undefined}
                    />
                </Show>
                <Show when={shelf.groups.length}>
                    <Plain at={UNFILED} label={s.unfiled} icon="archive" />
                </Show>
                <Plain at={REVIEW} label={s.review} icon="sparkle" />
                <Show when={shelf.failure}>
                    <p class="side-note">{s.loadFailed}</p>
                </Show>
            </Show>
            <GroupEditor home={() => plus} />
        </Show>
    );
}
