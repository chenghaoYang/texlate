// ToastHost —— 提示条的画法：内容区底部居中，新的在最前，旧的叠在后面露出一线；
// 指针移上去就全部展开并停止倒数。对话框开着时画进对话框里，上面的按钮照样点得到。

import {
    createEffect,
    createMemo,
    createRenderEffect,
    createSignal,
    For,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import { docked, width } from "../shell/sideState";
import { toast, type Toast } from "../stores/toastStore";
import { tidySpaces } from "../text/typeset";
import { topLayer } from "../ui/modal";
import Raised from "../ui/Raised";
import { ui } from "../ui/strings";
import Icon from "./Icon";
import Link from "./Link";

/** 展开后两条之间的距离，收拢时后一条露出的高度 */
const GAP = 10;
const PEEK = 9;
/** 与 toast.css 里的离场时长一致 */
const LEAVE_MS = 180;
const ICONS = { ok: "done", err: "warning", note: "info" } as const;

interface Size {
    width: number;
    height: number;
}
const NONE: Size = { width: 0, height: 0 };

function Action(props: { item: Toast }) {
    return (
        <Show when={props.item.action}>
            {(action) => (
                <Show
                    when={action().href}
                    fallback={
                        <button
                            type="button"
                            class="toast-act"
                            onClick={() => toast.act(props.item.id)}
                        >
                            {action().label}
                        </button>
                    }
                >
                    {(href) => (
                        <Link
                            class="toast-act"
                            to={href()}
                            onNavigate={() => toast.dismiss(props.item.id)}
                        >
                            {action().label}
                        </Link>
                    )}
                </Show>
            )}
        </Show>
    );
}

export default function ToastHost() {
    let host!: HTMLElement;
    /** 画着的提示条，包括正在离场的；旧的在前 */
    const [rows, setRows] = createSignal<number[]>([]);
    const [sizes, setSizes] = createSignal<ReadonlyMap<number, Size>>(
        new Map(),
    );
    const [open, setOpen] = createSignal(false);
    const [hidden, setHidden] = createSignal(document.hidden);

    const live = createMemo(() => toast.toasts().map((item) => item.id));
    createRenderEffect(() => {
        const ids = live();
        setRows((list) => [...new Set([...list, ...ids])]);
    });
    const sizeOf = (id: number) => sizes().get(id) ?? NONE;
    const front = () => sizeOf(live().at(-1) ?? 0);
    /** 展开后这几条一共占多高 */
    const span = (ids: number[]) => {
        let sum = 0;
        for (const id of ids) sum += sizeOf(id).height + GAP;
        return sum;
    };
    /** 比它新的提示条，从最新的数起 */
    const above = (id: number) => {
        const ids = live();
        const at = ids.indexOf(id);
        return at < 0 ? [] : ids.slice(at + 1);
    };

    createEffect(() => toast.hold(open() || hidden()));
    // 换到另一层时浏览器会把它收起来，重新弹一次。指针还在上面的话，一动就又展开
    createEffect(
        on(topLayer, () => {
            host.showPopover?.();
            setOpen(false);
        }),
    );
    onMount(() => {
        const seen = () => setHidden(document.hidden);
        document.addEventListener("visibilitychange", seen);
        onCleanup(() => {
            document.removeEventListener("visibilitychange", seen);
            toast.hold(false);
        });
    });
    createEffect(
        on(live, (ids) => {
            if (!ids.length) setOpen(false);
        }),
    );

    function Row(props: { id: number }) {
        let body!: HTMLDivElement;
        /** 量好尺寸之后才让宽高参与过渡，否则一出现就会从零撑开 */
        const [placed, setPlaced] = createSignal(false);
        const item = createMemo<Toast>(
            (last) =>
                toast.toasts().find((entry) => entry.id === props.id) ?? last!,
        );
        const icon = () => {
            const { kind } = item();
            return kind === "wait" ? undefined : ICONS[kind];
        };
        const gone = () => !live().includes(props.id);
        const newer = createMemo<number[]>(
            (last) => (gone() ? last : above(props.id)),
            [],
        );
        const lift = () => (open() ? span(newer()) : newer().length * PEEK);
        /** 收拢时叠在后面的与最前一条同宽同高，边缘才整齐 */
        const box = () =>
            open() || !newer().length ? sizeOf(props.id) : front();

        const measure = () => {
            const { id } = props;
            const size = { width: body.offsetWidth, height: body.offsetHeight };
            setSizes((map) => new Map(map).set(id, size));
        };
        onMount(() => {
            measure();
            const frame = requestAnimationFrame(() => setPlaced(true));
            onCleanup(() => cancelAnimationFrame(frame));
            if (typeof ResizeObserver === "undefined") return;
            const watch = new ResizeObserver(measure);
            watch.observe(body);
            onCleanup(() => watch.disconnect());
        });
        createEffect(() => {
            if (!gone()) return;
            const timer = window.setTimeout(() => {
                setRows((list) => list.filter((id) => id !== props.id));
                setSizes((map) => {
                    const next = new Map(map);
                    next.delete(props.id);
                    return next;
                });
                // 焦点跟着这一条一起撤下时，WebKit 不发失焦事件，剩下的会一直不倒数
                const held =
                    host.matches(":hover") ||
                    host.contains(document.activeElement);
                if (!held) setOpen(false);
            }, LEAVE_MS);
            onCleanup(() => window.clearTimeout(timer));
        });

        return (
            <div
                class={`toast t-${item().kind}`}
                role={item().kind === "err" ? "alert" : undefined}
                data-gone={gone() ? "" : undefined}
                data-behind={newer().length ? "" : undefined}
                data-placed={placed() ? "" : undefined}
                style={{
                    "--depth": newer().length,
                    "--lift": `${lift()}px`,
                    width: `${box().width}px`,
                    height: `${box().height}px`,
                }}
            >
                <div class="toast-body" ref={(el) => (body = el)}>
                    <Show when={icon()} fallback={<span class="spinner" />}>
                        {(name) => (
                            <Icon name={name()} size={17} weight="fill" />
                        )}
                    </Show>
                    <span class="toast-msg">{tidySpaces(item().text)}</span>
                    <Action item={item()} />
                    <Show when={item().kind === "err"}>
                        <button
                            type="button"
                            class="toast-close"
                            aria-label={ui.close}
                            onClick={() => toast.dismiss(props.id)}
                        >
                            <Icon name="close" size={13} />
                        </button>
                    </Show>
                </div>
            </div>
        );
    }

    return (
        <Raised>
            <section
                ref={(el) => (host = el)}
                popover="manual"
                class="toast-host"
                aria-live="polite"
                data-open={open() ? "" : undefined}
                style={{
                    "--content-left": docked() ? `${width()}px` : "0px",
                    "--stack": `${span(live())}px`,
                }}
                onPointerEnter={() => setOpen(true)}
                onPointerLeave={() => setOpen(false)}
                onFocusIn={() => setOpen(true)}
                onFocusOut={(e) => {
                    if (!host.contains(e.relatedTarget as Node | null))
                        setOpen(false);
                }}
            >
                <For each={rows()}>{(id) => <Row id={id} />}</For>
            </section>
        </Raised>
    );
}
