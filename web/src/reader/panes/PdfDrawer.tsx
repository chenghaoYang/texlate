// 工具条旁边的抽屉：缩略图、目录、书签或附件，列的是正在看的那一栏。

import {
    createEffect,
    createSignal,
    For,
    Match,
    onCleanup,
    onMount,
    Show,
    Switch,
    untrack,
} from "solid-js";
import Icon from "../../components/Icon";
import Segmented from "../../components/Segmented";
import { t } from "../../i18n";
import { fmtBytes } from "../../taskFiles";
import type { Drawer } from "../chrome/pdfTools";
import { s } from "../chrome/strings";
import type { DocId } from "../logic/alignment";
import { outlineColor } from "../logic/paneUtils";
import type { PdfOutlineNode, PdfSession } from "../pdf/pdfSession";
import { interfaceScheme } from "../../theme/preferences";
import DrawerEdge, { createDrawerSize } from "./DrawerEdge";
import PdfBookmarks from "./PdfBookmarks";

/** 还不知道页面大小时按 A4 留位置 */
const A4 = 297 / 210;

/** 一页的小样，滚到跟前才画 */
function Thumb(props: {
    page: number;
    width: number;
    ratio: number;
    current: boolean;
    session: PdfSession;
    onPick(): void;
}) {
    let canvas!: HTMLCanvasElement;
    let tile!: HTMLButtonElement;
    const [near, setNear] = createSignal(false);
    let drawn = "";

    onMount(() => {
        if (untrack(() => props.current))
            tile.scrollIntoView?.({ block: "center" });
        if (typeof IntersectionObserver !== "function") {
            setNear(true);
            return;
        }
        const watch = new IntersectionObserver(
            (entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                setNear(true);
                watch.disconnect();
            },
            { rootMargin: "200px 0px" },
        );
        watch.observe(tile);
        onCleanup(() => watch.disconnect());
    });
    // 尺寸归零后浏览器才会马上收回画布占的内存
    onCleanup(() => {
        canvas.width = 0;
        canvas.height = 0;
    });

    createEffect(() => {
        const doc = near() && props.session.document();
        const wide = props.width;
        const key = `${props.page}|${wide}|${props.session.themeEpoch()}`;
        if (!doc || drawn === key) return;
        let gone = false;
        let task: { cancel(): void; promise: Promise<void> } | undefined;
        const draw = async () => {
            const page = await doc.getPage(props.page);
            const context = canvas.getContext("2d");
            if (gone || !context) return;
            const sharp = Math.min(window.devicePixelRatio || 1, 2);
            const { width } = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({
                scale: (wide / width) * sharp,
            });
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            task = page.render({ canvasContext: context, canvas, viewport });
            await task.promise;
            if (!gone) drawn = key;
        };
        draw().catch(() => undefined); // 画到一半被取消也会走到这里
        onCleanup(() => {
            gone = true;
            task?.cancel();
        });
    });
    createEffect(() => {
        if (props.current) tile.scrollIntoView?.({ block: "nearest" });
    });

    return (
        <button
            ref={(el) => (tile = el)}
            type="button"
            class="rd-thumb"
            aria-current={props.current ? "page" : undefined}
            aria-label={`${s.page} ${props.page}`}
            onClick={() => {
                props.session.gotoPage(props.page);
                props.onPick();
            }}
        >
            <canvas
                ref={(el) => (canvas = el)}
                style={{
                    width: `${props.width}px`,
                    height: `${Math.round(props.width * props.ratio)}px`,
                }}
            />
            <span>{props.page}</span>
        </button>
    );
}

function OutlineItem(props: {
    item: PdfOutlineNode;
    onJump(dest: unknown): void;
}) {
    const [open, setOpen] = createSignal(true);
    const inner = () => props.item.items ?? [];
    const go = () => {
        const { url, dest } = props.item;
        if (url) window.open(url, "_blank", "noopener,noreferrer");
        else if (dest) props.onJump(dest);
    };
    return (
        <li>
            <div class="rd-outline-row">
                <button
                    type="button"
                    class="rd-outline-turn"
                    classList={{ open: open() }}
                    aria-label={open() ? t.pane.collapse : t.pane.expand}
                    aria-expanded={open()}
                    hidden={!inner().length}
                    onClick={() => setOpen((now) => !now)}
                >
                    <Icon name="chevronRight" size={10} />
                </button>
                <button
                    type="button"
                    class="rd-outline-item"
                    disabled={!props.item.dest && !props.item.url}
                    style={{
                        "font-weight": props.item.bold ? "700" : undefined,
                        "font-style": props.item.italic ? "italic" : undefined,
                        color: outlineColor(props.item.color, {
                            dark: interfaceScheme() === "dark",
                        }),
                    }}
                    onClick={go}
                >
                    {props.item.title || "—"}
                </button>
            </div>
            <Show when={inner().length && open()}>
                <ul>
                    <For each={inner()}>
                        {(item) => (
                            <OutlineItem item={item} onJump={props.onJump} />
                        )}
                    </For>
                </ul>
            </Show>
        </li>
    );
}

export default function PdfDrawer(props: {
    session: PdfSession;
    drawer: Drawer;
    side: DocId;
    /** 正读到第几页，与工具栏里的一致 */
    page: number;
    /** 左右对照时可以换着看两份 */
    onSide?(side: DocId): void;
    onJump(dest: unknown): void;
    /** 选好了去处，或者点了抽屉外面 */
    onYield(): void;
    onClose(): void;
    ref(el: HTMLElement): void;
}) {
    let panel!: HTMLElement;
    const size = createDrawerSize();
    const pages = () =>
        Array.from({ length: props.session.numPages() }, (_, i) => i + 1);
    const ratio = () => {
        const size = props.session.meta().pageSize;
        return size ? Number(size.height) / Number(size.width) : A4;
    };
    const outline = () => props.session.outline() ?? [];
    const attachments = () => props.session.attachments();
    const jump = (dest: unknown) => {
        props.onJump(dest);
        props.onYield();
    };

    onMount(() => {
        const away = ({ target }: Event) => {
            if (!(target instanceof Element) || panel.contains(target)) return;
            if (!target.closest(".rd-rail")) props.onYield();
        };
        window.addEventListener("pointerdown", away);
        onCleanup(() => window.removeEventListener("pointerdown", away));
    });

    return (
        <aside
            ref={(el) => {
                panel = el;
                props.ref(el);
            }}
            class="rd-drawer"
            style={{ width: `${size.now()}px` }}
            aria-label={s[props.drawer]}
        >
            <header>
                <h2>{s[props.drawer]}</h2>
                <Show when={props.onSide}>
                    {(onSide) => (
                        <Segmented
                            ariaLabel={s[props.drawer]}
                            value={props.side}
                            options={[
                                { value: "original", label: s.short.original },
                                {
                                    value: "translated",
                                    label: s.short.translated,
                                },
                            ]}
                            onChange={(side) => onSide()(side)}
                        />
                    )}
                </Show>
                <button
                    type="button"
                    class="ui-icon"
                    title={s.close}
                    aria-label={s.close}
                    onClick={() => props.onClose()}
                >
                    <Icon name="close" size={13} />
                </button>
            </header>
            <div class="rd-drawer-body">
                <Switch>
                    <Match when={props.drawer === "thumbs"}>
                        <For each={pages()}>
                            {(page) => (
                                <Thumb
                                    page={page}
                                    width={size.thumb()}
                                    ratio={ratio()}
                                    current={props.page === page}
                                    session={props.session}
                                    onPick={props.onYield}
                                />
                            )}
                        </For>
                    </Match>
                    <Match when={props.drawer === "outline"}>
                        <Show
                            when={outline().length}
                            fallback={
                                <p class="rd-drawer-none">{s.noOutline}</p>
                            }
                        >
                            <ul class="rd-outline">
                                <For each={outline()}>
                                    {(item) => (
                                        <OutlineItem
                                            item={item}
                                            onJump={jump}
                                        />
                                    )}
                                </For>
                            </ul>
                        </Show>
                    </Match>
                    <Match when={props.drawer === "bookmarks"}>
                        <PdfBookmarks
                            session={props.session}
                            page={props.page}
                        />
                    </Match>
                    <Match when={props.drawer === "attachments"}>
                        <ul class="rd-list">
                            <For
                                each={attachments()}
                                fallback={
                                    <p class="rd-drawer-none">
                                        {s.noAttachments}
                                    </p>
                                }
                            >
                                {(file) => (
                                    <li>
                                        <button
                                            type="button"
                                            title={file.filename}
                                            onClick={() =>
                                                props.session.openOrDownloadData(
                                                    file.content,
                                                    file.filename,
                                                )
                                            }
                                        >
                                            <span>{file.filename}</span>
                                            <small>
                                                {fmtBytes(file.content.length)}
                                            </small>
                                        </button>
                                    </li>
                                )}
                            </For>
                        </ul>
                    </Match>
                </Switch>
            </div>
            <DrawerEdge size={size} />
        </aside>
    );
}
