// 论文原图：说看图的重点，图注中英对照，点开放大看细节。

import { createMemo, createResource, createSignal, For, Show } from "solid-js";
import {
    api,
    type FigureBlock,
    type PaperCard,
    type PaperFigure,
} from "../api/client";
import { reachable } from "../api/reach";
import { elsewhere, paperOf, useBlocks } from "./context";
import { createWidth } from "./focus";
import Heading from "./Heading";
import { identifies } from "./naming";
import { Inline } from "./Rich";
import { s } from "./strings";
import PaperName from "./PaperName";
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
    // 有初值就不算等着加载：清单没到时只空着图的位置，整页不会退回加载中。
    // 断开时先不取，已有的留着；恢复后没取到的再取一次
    const [figures] = createResource(
        () => reachable() && paper()?.task_id,
        (taskId) => figuresOf(taskId).catch((): PaperFigure[] => []),
        { initialValue: [] },
    );
    const figure = () =>
        figures.latest.find((item) => item.id === props.block.figure);
    const [shown, setShown] = createSignal<{ index: number; from: Element }>();
    return (
        <figure ref={(el) => (root = el)} class="bk-figure">
            <Heading text={props.block.text} />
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
                    const perRow = createMemo(() => layout().perRow);
                    // 分行没变就还是那几张图，改窗口大小时只改高度
                    const rows = createMemo(() =>
                        item().images.flatMap((_, i, all) =>
                            i % perRow() ? [] : [all.slice(i, i + perRow())],
                        ),
                    );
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
                                                                        perRow() +
                                                                    x(),
                                                                from: e.currentTarget,
                                                            })
                                                        }
                                                    >
                                                        <img
                                                            class="paper-figure"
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

/** 图注写成一段：图号，说明，最后是切换原文 */
function Caption(props: { figure: PaperFigure; paper?: PaperCard }) {
    const blocks = useBlocks();
    const [original, setOriginal] = createSignal(false);
    const both = () => props.figure.caption_zh && props.figure.caption;
    const foreign = () => original() || !props.figure.caption_zh;
    const text = () =>
        foreign() ? props.figure.caption : props.figure.caption_zh;
    /** 谈到几篇论文、说明里又没提是哪篇时，写明这张图出自谁 */
    const owner = () => {
        const { mixed, papers } = blocks();
        const key = props.paper?.key ?? "";
        return mixed && !identifies(text(), key, papers)
            ? elsewhere(blocks(), key)
            : undefined;
    };
    return (
        <figcaption class="bk-caption">
            <p>
                <Show when={props.figure.label}>
                    <b>{s.figure(props.figure.label)}</b>{" "}
                </Show>
                <Show when={owner()}>
                    {(paper) => (
                        <>
                            <PaperName paper={paper()} />{" "}
                        </>
                    )}
                </Show>
                <span lang={foreign() ? "en" : undefined}>
                    <Inline text={text()} />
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
            </p>
        </figcaption>
    );
}
