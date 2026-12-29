// 方法流程图。放得下就横排；放不下而页面宽，改成竖排并把每步说明写在旁边；
// 窄处竖排，说明跟在图下。指到一步，它的来路与去处一起亮起。

import {
    createMemo,
    createSignal,
    For,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import type { FlowBlock } from "../api/client";
import Icon from "../components/Icon";
import Chart from "./Chart";
import CiteChip from "./Cite";
import { createFocus, createWidth } from "./focus";
import { labelWidth, layersOf, layoutFlow, type Box } from "./flowLayout";
import { distinct, textWidth } from "./plot";
import { Inline } from "./Rich";
import { s } from "./strings";

type Node = FlowBlock["nodes"][number];
type Mode = "row" | "notes" | "column";

const FONT = 13;
const LINE = 18;
const PAD_X = 28;
const PAD_Y = 22;
/** 竖排时旁边写得下说明的最小宽度 */
const NOTES_MIN = 600;
const NOTE_GAP = 36;

/** 名字按给定宽度折行后的尺寸 */
function boxOf(node: Node, width: number): Box {
    const lines = Math.ceil(
        textWidth(node.label, FONT) / Math.max(24, width - PAD_X),
    );
    return { id: node.id, width, height: Math.min(lines, 4) * LINE + PAD_Y };
}

const clamp = (value: number, low: number, high: number) =>
    Math.max(low, Math.min(high, value));

export default function Flow(props: { block: FlowBlock }) {
    let holder!: HTMLDivElement;
    const width = createWidth(() => holder, 720);
    const focus = createFocus();
    const nodes = () => props.block.nodes;
    const links = () => props.block.edges;
    const byId = createMemo(
        () => new Map(nodes().map((node) => [node.id, node])),
    );

    const shape = createMemo(() => {
        const layer = layersOf(
            nodes().map((node) => node.id),
            links().filter(
                (link) => byId().has(link.source) && byId().has(link.target),
            ),
        );
        const sizes = new Map<number, number>();
        for (const at of layer.values())
            sizes.set(at, (sizes.get(at) ?? 0) + 1);
        return {
            layers: sizes.size,
            breadth: Math.max(...sizes.values()),
        };
    });
    const natural = createMemo(() =>
        clamp(
            Math.max(...nodes().map((node) => textWidth(node.label, FONT))) +
                PAD_X +
                4,
            92,
            156,
        ),
    );
    /** 连线上最长的字要多宽；都没有字时为 0 */
    const worded = createMemo(() =>
        Math.max(
            0,
            ...links().map(({ label }) => (label ? labelWidth(label) : 0)),
        ),
    );
    const detailed = () => nodes().some((node) => node.detail);

    const mode = createMemo<Mode>(() => {
        const { layers } = shape();
        const gap = Math.max(36, worded() + 16);
        const least = Math.min(natural(), 96);
        if (layers * least + (layers - 1) * gap <= width()) return "row";
        return width() >= NOTES_MIN && detailed() ? "notes" : "column";
    });

    /** 旁注的实际高度，量过之后每层给它留够位置 */
    const [tall, setTall] = createSignal<Record<number, number>>({});
    const layout = createMemo(() => {
        const { layers, breadth } = shape();
        const across = mode() === "row";
        const gap = across ? Math.max(40, worded() + 16) : 34;
        const beside = across ? 16 : 18;
        const room = across
            ? (width() - (layers - 1) * gap) / layers
            : ((mode() === "notes" ? width() * 0.52 : width()) -
                  (breadth - 1) * beside) /
              breadth;
        const each = Math.floor(clamp(natural(), 64, Math.max(64, room)));
        const spare = across
            ? (width() - layers * each) / Math.max(1, layers - 1)
            : gap;
        return layoutFlow(
            nodes().map((node) => boxOf(node, each)),
            links(),
            {
                direction: across ? "right" : "down",
                between: across
                    ? clamp(spare, gap, Math.max(gap, 84))
                    : worded()
                      ? 46
                      : 34,
                beside,
                least:
                    mode() === "notes"
                        ? (layer) => (tall()[layer] ?? 0) - 6
                        : undefined,
            },
        );
    });

    const current = () => layout().order[focus.at()];
    const node = () => byId().get(current());
    const touches = (index: number) => {
        const link = links()[index];
        return link.source === current() || link.target === current();
    };
    const near = createMemo(() => {
        const at = current();
        return new Set(
            at
                ? links()
                      .filter(
                          (link) => link.source === at || link.target === at,
                      )
                      .flatMap((link) => [link.source, link.target])
                : [],
        );
    });
    const layers = createMemo(() => {
        const out = new Map<number, string[]>();
        for (const placed of layout().nodes)
            out.set(placed.layer, [
                ...(out.get(placed.layer) ?? []),
                placed.id,
            ]);
        return [...out].map(([layer, ids]) => ({ layer, ids }));
    });
    /** 图例只列看得出区别的几种；输入与输出画法相同，合成一项 */
    const legend = createMemo(() => {
        const kinds = distinct(nodes().map((item) => item.kind));
        const ends = kinds.includes("input") && kinds.includes("output");
        const shown = kinds.filter((kind) => !(ends && kind === "output"));
        return shown.length < 2
            ? []
            : shown.map((kind) => ({
                  kind,
                  label: ends && kind === "input" ? s.ends : s.kinds[kind],
              }));
    });
    let next!: HTMLButtonElement;
    const walk = (step: number) => {
        const from = focus.at();
        const to = from < 0 ? 0 : from + step;
        if (to < 0 || to >= layout().order.length) return;
        focus.pin(to);
        // 「逐步看」换成了前后两个箭头，键盘焦点跟过去
        if (from < 0) queueMicrotask(() => next?.focus());
    };
    /** 说明区按最长的一条留高，换一步时下面的正文不动 */
    const reserve = createMemo(() => {
        const room = Math.max(160, Math.min(width(), 620) - 96);
        const lines = Math.max(
            0,
            ...nodes().map((item) =>
                Math.ceil(textWidth(item.detail, 15) / room),
            ),
        );
        return 26 + Math.min(lines, 5) * 25;
    });

    return (
        <Chart
            kind="flow"
            icon="path"
            title={props.block.title}
            rest={null}
            readout={undefined}
            data={{
                columns: [s.step, s.kind, s.detail, s.leads],
                rows: layout().order.map((id) => {
                    const item = byId().get(id)!;
                    return [
                        item.label,
                        s.kinds[item.kind],
                        item.detail,
                        links()
                            .filter((link) => link.source === id)
                            .map((link) => byId().get(link.target)?.label ?? "")
                            .join("、"),
                    ];
                }),
            }}
            note={props.block.note}
            onKey={(e) => focus.key(e, layout().order.length)}
            onLeave={() => focus.hover(-1)}
            after={
                <Show when={mode() !== "notes"}>
                    <div
                        class="bk-step"
                        classList={{ pinned: mode() === "column" }}
                        style={{
                            "min-height": `${reserve()}px`,
                            "max-width":
                                mode() === "row"
                                    ? `${Math.max(440, layout().width)}px`
                                    : undefined,
                        }}
                    >
                        <div class="bk-step-body" aria-live="polite">
                            <Show
                                when={node()}
                                fallback={
                                    <ul class="bk-legend">
                                        <For each={legend()}>
                                            {({ kind, label }) => (
                                                <li>
                                                    <i data-kind={kind} />
                                                    {label}
                                                </li>
                                            )}
                                        </For>
                                    </ul>
                                }
                            >
                                {(item) => <Step node={item()} />}
                            </Show>
                        </div>
                        <span class="bk-step-walk" data-no-copy>
                            <Show
                                when={focus.at() >= 0}
                                fallback={
                                    <button
                                        type="button"
                                        class="ui-link"
                                        onClick={() => walk(1)}
                                    >
                                        {s.walk}
                                        <Icon name="chevronRight" size={12} />
                                    </button>
                                }
                            >
                                <button
                                    type="button"
                                    class="ui-icon"
                                    title={s.previousStep}
                                    disabled={focus.at() < 1}
                                    onClick={() => walk(-1)}
                                >
                                    <Icon name="chevronLeft" size={14} />
                                </button>
                                <span>
                                    {focus.at() + 1}/{layout().order.length}
                                </span>
                                <button
                                    ref={(el) => (next = el)}
                                    type="button"
                                    class="ui-icon"
                                    title={s.nextStep}
                                    disabled={
                                        focus.at() >= layout().order.length - 1
                                    }
                                    onClick={() => walk(1)}
                                >
                                    <Icon name="chevronRight" size={14} />
                                </button>
                            </Show>
                        </span>
                    </div>
                </Show>
            }
        >
            <div
                ref={(el) => (holder = el)}
                class="bk-flow-holder"
                data-mode={mode()}
                classList={{ aimed: focus.at() >= 0 }}
                onClick={(e) => {
                    if (!(e.target as Element).closest(".bk-node, p"))
                        focus.clear();
                }}
            >
                <div
                    class="bk-flow-map"
                    style={{
                        width: `${layout().width}px`,
                        height: `${layout().height}px`,
                    }}
                >
                    <svg
                        width={layout().width}
                        height={layout().height}
                        aria-hidden="true"
                    >
                        <For each={layout().routes}>
                            {(route) => (
                                <g
                                    class="bk-edge"
                                    classList={{
                                        back: route.back,
                                        on: touches(route.index),
                                    }}
                                >
                                    <path d={route.path} pathLength="1" />
                                    <path
                                        class="head"
                                        d="M0 0L-7.5 -4L-6 0L-7.5 4Z"
                                        transform={`translate(${route.head.x} ${route.head.y}) rotate(${route.head.angle})`}
                                    />
                                </g>
                            )}
                        </For>
                    </svg>
                    <For each={layout().routes}>
                        {(route) => (
                            <Show when={links()[route.index].label}>
                                {(label) => (
                                    <span
                                        class="bk-edge-label"
                                        classList={{ on: touches(route.index) }}
                                        style={{
                                            left: `${route.label.x}px`,
                                            top: `${route.label.y}px`,
                                        }}
                                    >
                                        {label()}
                                    </span>
                                )}
                            </Show>
                        )}
                    </For>
                    <For each={layout().nodes}>
                        {(placed, i) => (
                            <div
                                class="bk-node"
                                data-kind={byId().get(placed.id)!.kind}
                                classList={{
                                    on: focus.at() === i(),
                                    near: near().has(placed.id),
                                }}
                                style={{
                                    left: `${placed.x}px`,
                                    top: `${placed.y}px`,
                                    width: `${placed.width}px`,
                                    height: `${placed.height}px`,
                                }}
                                onPointerEnter={() => focus.hover(i())}
                                onPointerLeave={() => focus.hover(-1)}
                                onClick={() => focus.pin(i())}
                            >
                                <span>{byId().get(placed.id)!.label}</span>
                            </div>
                        )}
                    </For>
                </div>
                <Show when={mode() === "notes"}>
                    <For each={layers()}>
                        {({ layer, ids }) => (
                            <Margin
                                layer={layer}
                                nodes={ids
                                    .map((id) => byId().get(id)!)
                                    .filter((item) => item.detail)}
                                left={layout().width + NOTE_GAP}
                                middle={middleOf(layout().nodes, layer)}
                                current={current()}
                                onHeight={(height) =>
                                    setTall((all) =>
                                        all[layer] === height
                                            ? all
                                            : { ...all, [layer]: height },
                                    )
                                }
                                onHover={(id) =>
                                    focus.hover(
                                        id ? layout().order.indexOf(id) : -1,
                                    )
                                }
                                onPick={(id) =>
                                    focus.pin(layout().order.indexOf(id))
                                }
                            />
                        )}
                    </For>
                </Show>
            </div>
        </Chart>
    );
}

const middleOf = (
    nodes: { layer: number; y: number; height: number }[],
    layer: number,
): number => {
    const first = nodes.find((node) => node.layer === layer)!;
    return first.y + first.height / 2;
};

function Step(props: { node: Node }) {
    return (
        <>
            <p class="bk-step-name">
                <b>{props.node.label}</b>
                <span>{s.kinds[props.node.kind]}</span>
                <Show when={props.node.cite}>
                    {(cite) => <CiteChip cite={cite()} />}
                </Show>
            </p>
            <Show when={props.node.detail}>
                <p class="bk-step-text">
                    <Inline text={props.node.detail} />
                </p>
            </Show>
        </>
    );
}

/** 竖排时写在一层旁边的说明，与那一层居中对齐 */
function Margin(props: {
    layer: number;
    nodes: Node[];
    left: number;
    middle: number;
    current: string | undefined;
    onHeight(height: number): void;
    onHover(id: string): void;
    onPick(id: string): void;
}) {
    let root!: HTMLDivElement;
    onMount(() => {
        const read = () => props.onHeight(root.offsetHeight);
        read();
        if (typeof ResizeObserver === "undefined") return;
        const watch = new ResizeObserver(read);
        watch.observe(root);
        onCleanup(() => watch.disconnect());
    });
    return (
        <div
            ref={(el) => (root = el)}
            class="bk-flow-notes"
            style={{ left: `${props.left}px`, top: `${props.middle}px` }}
        >
            <For each={props.nodes}>
                {(node) => (
                    <p
                        classList={{ on: props.current === node.id }}
                        onPointerEnter={() => props.onHover(node.id)}
                        onPointerLeave={() => props.onHover("")}
                        onClick={() => props.onPick(node.id)}
                    >
                        <b>{node.label}</b>
                        <Inline text={node.detail} />
                        <Show when={node.cite}>
                            {(cite) => <CiteChip cite={cite()} />}
                        </Show>
                    </p>
                )}
            </For>
        </div>
    );
}
