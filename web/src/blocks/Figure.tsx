// 论文原图：说看图的重点，图注中英对照，点开放大看细节。

import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import {
    api,
    type FigureBlock,
    type PaperCard,
    type PaperFigure,
} from "../api/client";
import Title from "../ui/Title";
import { paperOf, useBlocks } from "./context";
import { createWidth } from "./focus";
import { Inline } from "./Rich";
import { s } from "./strings";
import { PaperName } from "./Story";
import Viewer from "./Viewer";

const shelves = new Map<string, Promise<PaperFigure[]>>();

/** 一篇论文的原图清单，同一篇只取一次 */
function figuresOf(taskId: string): Promise<PaperFigure[]> {
    let found = shelves.get(taskId);
    if (!found) {
        found = api.figures(taskId).then((body) => body.figures);
        found.catch(() => shelves.delete(taskId));
        shelves.set(taskId, found);
    }
    return found;
}

const GAP = 12;
/** 图四周的白边 */
const MAT = 10;
/** 一幅小图至少这么大才看得出内容，细节点开再看 */
const PANEL_WIDTH = 120;
const PANEL_HEIGHT = 96;

type Size = Pick<PaperFigure["images"][number], "width" | "height">;

/** 几幅子图怎样分行：各幅等高，一行放得下就不折行，也不放得比原图还大 */
export function panels(
    images: readonly Size[],
    width: number,
): { perRow: number; height: number } {
    const ratios = images.map((image) => image.width / image.height || 1);
    const own = Math.max(
        160,
        Math.min(...images.map((image) => image.height || Infinity)),
    );
    for (let perRow = images.length; ; perRow--) {
        let height = own;
        for (let from = 0; from < ratios.length; from += perRow) {
            const row = ratios.slice(from, from + perRow);
            const room = width - (row.length - 1) * GAP - row.length * MAT * 2;
            height = Math.min(
                height,
                room / row.reduce((sum, ratio) => sum + ratio, 0),
            );
        }
        const clear =
            height >= PANEL_HEIGHT &&
            height * Math.min(...ratios) >= PANEL_WIDTH;
        if (perRow <= 1 || clear) return { perRow, height: Math.floor(height) };
    }
}

export default function Figure(props: { block: FigureBlock }) {
    let root!: HTMLElement;
    const width = createWidth(() => root);
    const blocks = useBlocks();
    const paper = () => paperOf(blocks(), props.block.paper);
    const [figures] = createResource(
        () => paper()?.task_id,
        (taskId) => figuresOf(taskId).catch((): PaperFigure[] => []),
    );
    const figure = () =>
        figures.latest?.find((item) => item.id === props.block.figure);
    const [shown, setShown] = createSignal<{ index: number; from: Element }>();
    return (
        <figure ref={(el) => (root = el)} class="bk-figure">
            <Show when={props.block.text}>
                <h3 class="ui-headline">
                    <Title text={props.block.text} />
                </h3>
            </Show>
            <Show
                when={figure()}
                fallback={
                    <p class="bk-figure-none">
                        <Show when={!figures.loading}>
                            {s.figureMissing}
                            <Show when={paper()}>
                                {(card) => (
                                    <>
                                        {" · "}
                                        <PaperName paper={card()} />
                                    </>
                                )}
                            </Show>
                        </Show>
                    </p>
                }
            >
                {(item) => {
                    const name = () =>
                        item().label ? s.figure(item().label) : s.figureUnnamed;
                    const layout = createMemo(() =>
                        panels(item().images, width()),
                    );
                    const rows = () => {
                        const { perRow } = layout();
                        return item().images.flatMap((_, i, all) =>
                            i % perRow ? [] : [all.slice(i, i + perRow)],
                        );
                    };
                    return (
                        <>
                            <div
                                class="bk-figure-images"
                                style={{ "--h": `${layout().height}px` }}
                            >
                                <For each={rows()}>
                                    {(row, y) => (
                                        <div>
                                            <For each={row}>
                                                {(image, x) => (
                                                    <button
                                                        type="button"
                                                        title={s.zoom}
                                                        onClick={(e) =>
                                                            setShown({
                                                                index:
                                                                    y() *
                                                                        layout()
                                                                            .perRow +
                                                                    x(),
                                                                from: e.currentTarget,
                                                            })
                                                        }
                                                    >
                                                        <img
                                                            src={image.url}
                                                            width={image.width}
                                                            height={
                                                                image.height
                                                            }
                                                            alt={name()}
                                                            loading="lazy"
                                                            decoding="async"
                                                            draggable={false}
                                                        />
                                                    </button>
                                                )}
                                            </For>
                                        </div>
                                    )}
                                </For>
                            </div>
                            <Caption figure={item()} paper={paper()} />
                            <Viewer
                                images={item().images}
                                at={shown()?.index}
                                origin={shown()?.from}
                                label={name()}
                                onClose={() => setShown(undefined)}
                                onTurn={(index) =>
                                    setShown((was) => was && { ...was, index })
                                }
                            >
                                <Caption figure={item()} paper={paper()} />
                            </Viewer>
                        </>
                    );
                }}
            </Show>
        </figure>
    );
}

function Caption(props: { figure: PaperFigure; paper?: PaperCard }) {
    const blocks = useBlocks();
    /** 谈的不止一篇时写明这张图出自哪篇 */
    const elsewhere = () =>
        props.paper?.key === blocks().current?.key ? undefined : props.paper;
    const [original, setOriginal] = createSignal(false);
    const both = () => props.figure.caption_zh && props.figure.caption;
    const foreign = () => original() || !props.figure.caption_zh;
    return (
        <figcaption class="bk-caption">
            <Show when={elsewhere()}>
                {(paper) => (
                    <>
                        <PaperName paper={paper()} />{" "}
                    </>
                )}
            </Show>
            <Show when={props.figure.label}>
                <b>{s.figure(props.figure.label)}</b>{" "}
            </Show>
            <span lang={foreign() ? "en" : undefined}>
                <Inline
                    text={
                        foreign()
                            ? props.figure.caption
                            : props.figure.caption_zh
                    }
                />
            </span>
            <Show when={both()}>
                {/* 中文句号自带半个字的空，后面不再加空格 */}
                {foreign() ? " " : ""}
                <button
                    type="button"
                    class="bk-paper-link bk-swap-text"
                    data-no-copy
                    onClick={() => setOriginal((on) => !on)}
                >
                    {original() ? s.translation : s.original}
                </button>
            </Show>
        </figcaption>
    );
}
