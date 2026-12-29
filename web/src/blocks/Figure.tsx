// 论文原图：说看图的重点，图注中英对照，点开放大看细节。

import { createResource, createSignal, For, Show } from "solid-js";
import {
    api,
    type FigureBlock,
    type PaperCard,
    type PaperFigure,
} from "../api/client";
import { tidySpaces } from "../text/typeset";
import Title from "../ui/Title";
import { paperOf, useBlocks } from "./context";
import { plain } from "./passage";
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

export default function Figure(props: { block: FigureBlock }) {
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
        <figure class="bk-figure">
            <Show when={props.block.text}>
                <h3 class="ui-headline">
                    <Title text={props.block.text} />
                </h3>
            </Show>
            <Show
                when={figure()}
                fallback={
                    <p class="bk-figure-none" data-state={figures.state}>
                        {figures.loading ? "" : s.figureMissing}
                    </p>
                }
            >
                {(item) => (
                    <>
                        <div
                            class="bk-figure-images"
                            style={{ "--count": item().images.length }}
                        >
                            <For each={item().images}>
                                {(image, i) => (
                                    <button
                                        type="button"
                                        title={s.zoom}
                                        style={{
                                            "--ratio":
                                                image.width / image.height || 1,
                                            "--natural": `${image.width}px`,
                                        }}
                                        onClick={(e) =>
                                            setShown({
                                                index: i(),
                                                from: e.currentTarget,
                                            })
                                        }
                                    >
                                        <img
                                            src={image.url}
                                            width={image.width}
                                            height={image.height}
                                            alt={plain(
                                                item().caption_zh ||
                                                    item().caption,
                                            )}
                                            loading="lazy"
                                            decoding="async"
                                            draggable={false}
                                        />
                                    </button>
                                )}
                            </For>
                        </div>
                        <Caption figure={item()} paper={paper()} />
                        <Viewer
                            images={item().images}
                            at={shown()?.index}
                            origin={shown()?.from}
                            label={item().label}
                            onClose={() => setShown(undefined)}
                            onTurn={(index) =>
                                setShown((was) => was && { ...was, index })
                            }
                        >
                            <Caption figure={item()} paper={paper()} />
                        </Viewer>
                    </>
                )}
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
    const zh = () => tidySpaces(plain(props.figure.caption_zh));
    const en = () => plain(props.figure.caption);
    return (
        <figcaption class="bk-caption">
            <p>
                <Show when={elsewhere()}>
                    {(paper) => (
                        <>
                            <PaperName paper={paper()} />{" "}
                        </>
                    )}
                </Show>
                <b>{props.figure.label}</b>{" "}
                <Inline text={original() || !zh() ? en() : zh()} />
            </p>
            <Show when={zh() && en()}>
                <button
                    type="button"
                    class="bk-paper-link"
                    onClick={() => setOriginal((on) => !on)}
                >
                    {original() ? s.translation : s.original}
                </button>
            </Show>
        </figcaption>
    );
}
