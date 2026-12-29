// 方法流程图。图和每一步的说明同时在场：放得下就横排，说明写在各自那一列的下面；
// 放不下改竖排，说明写在旁边；又窄又有分支时，说明按顺序列在图下。
// 指到一步，它的来路与去处一起亮起，其余退后。

import {
    createMemo,
    createSignal,
    For,
    onCleanup,
    onMount,
    Show,
    type JSX,
} from "solid-js";
import type { FlowBlock } from "../api/client";
import Chart from "./Chart";
import CiteChip from "./Cite";
import { createFocus, createWidth, type Focus } from "./focus";
import {
    labelWidth,
    layersOf,
    layoutFlow,
    type Box,
    type Placed,
} from "./flowLayout";
import Title from "../ui/Title";
import { distinct, textWidth, wrappedLines } from "./plot";
import { Inline } from "./Rich";
import { s } from "./strings";

type Node = FlowBlock["nodes"][number];
type Mode = "row" | "beside" | "below";

const FONT = 13;
const LINE = 18;
const PAD_X = 24;
const PAD_Y = 24;
/** 说明的字号，和两栏说明之间的空 */
const NOTE_FONT = 14;
const GUTTER = 24;
/** 横排时一栏说明的宽度范围；太长的说明在窄栏里会拖得很高，改竖排 */
const NOTE_MIN = 132;
const NOTE_MAX = 250;
const NOTE_LINES = 9;

const clamp = (value: number, low: number, high: number) =>
    Math.max(low, Math.min(high, value));

/** 名字按给定宽度折行后的尺寸 */
function boxOf(node: Node, width: number): Box {
    const lines = wrappedLines(node.label, FONT, width - PAD_X);
    return { id: node.id, width, height: Math.min(lines, 4) * LINE + PAD_Y };
}

export interface FlowPlan {
    mode: Mode;
    /** 节点宽度 */
    node: number;
    /** 沿流程方向，层与层之间的空 */
    between: number;
    beside: number;
}

/** 按可用宽度挑一种排法 */
export function planFlow(block: FlowBlock, width: number): FlowPlan {
    const ids = block.nodes.map((node) => node.id);
    const sizes = new Map<number, number>();
    for (const at of layersOf(ids, block.edges).values())
        sizes.set(at, (sizes.get(at) ?? 0) + 1);
    const layers = sizes.size;
    const breadth = Math.max(...sizes.values());
    const natural = clamp(
        Math.max(...block.nodes.map((node) => textWidth(node.label, FONT))) +
            PAD_X +
            8,
        92,
        156,
    );
    // 连线上写着字时，线要长到放得下它
    const word = Math.max(
        0,
        ...block.edges.map(({ label }) => (label ? labelWidth(label) : 0)),
    );
    const gap = Math.max(40, word && word + 18);
    const detailed = block.nodes.some((node) => node.detail);

    const pitch = Math.min(
        (width + GUTTER) / layers,
        detailed ? NOTE_MAX + GUTTER : natural + 84,
    );
    const note = pitch - GUTTER;
    const lines = Math.max(
        ...block.nodes.map((node) => textWidth(node.detail, NOTE_FONT) / note),
    );
    const across = detailed
        ? pitch - gap >= Math.min(natural, 96) &&
          note >= NOTE_MIN &&
          lines <= NOTE_LINES
        : layers * Math.min(natural, 96) + (layers - 1) * gap <= width;
    if (across) {
        const node = Math.floor(Math.min(natural, pitch - gap));
        return {
            mode: "row",
            node,
            between: Math.floor(pitch) - node,
            beside: word ? 28 : 18,
        };
    }
    const roomy = width >= 600 || (breadth === 1 && width >= 280);
    const mode = detailed && roomy ? "beside" : "below";
    const share = mode === "below" ? 1 : breadth === 1 ? 0.36 : 0.52;
    const beside = 18;
    const room = (width * share - (breadth - 1) * beside) / breadth;
    return {
        mode,
        node: Math.floor(clamp(natural, 64, Math.max(64, room))),
        between: word ? 46 : 34,
        beside,
    };
}

export default function Flow(props: { block: FlowBlock }) {
    let holder!: HTMLDivElement;
    const width = createWidth(() => holder, 720);
    const focus = createFocus();
    const links = () => props.block.edges;
    const byId = createMemo(
        () => new Map(props.block.nodes.map((node) => [node.id, node])),
    );
    const plan = createMemo(() => planFlow(props.block, width()));
    const mode = () => plan().mode;

    /** 旁注的实际高度，量过之后每层给它留够位置 */
    const [tall, setTall] = createSignal<Record<number, number>>({});
    const layout = createMemo(() => {
        const { node, between, beside } = plan();
        const heights = mode() === "beside" ? tall() : {};
        return layoutFlow(
            props.block.nodes.map((item) => boxOf(item, node)),
            links(),
            {
                direction: mode() === "row" ? "right" : "down",
                between,
                beside,
                least: (layer) => (heights[layer] ?? 0) - 6,
            },
        );
    });

    const current = () => layout().order[focus.at()];
    const touches = (index: number) => {
        const link = links()[index];
        return link.source === current() || link.target === current();
    };
    const near = createMemo(
        () =>
            new Set(
                links()
                    .filter((_, index) => touches(index))
                    .flatMap((link) => [link.source, link.target]),
            ),
    );
    const layers = createMemo(() => {
        const rows: Placed[][] = [];
        for (const node of layout().nodes) (rows[node.layer] ??= []).push(node);
        return rows;
    });
    /** 一条直线上每层只有一步，说明紧挨着它，不必再写一遍名字 */
    const named = () =>
        mode() === "below" || layers().some((nodes) => nodes.length > 1);
    /** 图例只列看得出区别的几种；输入与输出画法相同，合成一项 */
    const legend = createMemo(() => {
        const kinds = distinct(props.block.nodes.map((item) => item.kind));
        const ends = kinds.includes("input") && kinds.includes("output");
        const shown = kinds.filter((kind) => !(ends && kind === "output"));
        return shown.length < 2
            ? []
            : shown.map((kind) => ({
                  kind,
                  label: ends && kind === "input" ? s.ends : s.kinds[kind],
              }));
    });
    const notes = (ids: string[]) => (
        <Notes
            nodes={ids.map((id) => byId().get(id)!)}
            order={layout().order}
            named={named()}
            focus={focus}
        />
    );

    return (
        <Chart
            kind="flow"
            icon="path"
            title={props.block.title}
            rest={
                legend().length ? (
                    <span class="bk-legend">
                        <For each={legend()}>
                            {({ kind, label }) => (
                                <span>
                                    <i data-kind={kind} />
                                    {label}
                                </span>
                            )}
                        </For>
                    </span>
                ) : null
            }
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
            onBlur={focus.clear}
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
                                    {/* 虚线按像素画，长短不随线长变；实线按比例，才能从头描到尾 */}
                                    <path
                                        d={route.path}
                                        pathLength={route.back ? undefined : 1}
                                    />
                                    <path
                                        class="trace"
                                        d={route.path}
                                        pathLength="1"
                                    />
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
                                <span>
                                    <Title
                                        text={byId().get(placed.id)!.label}
                                    />
                                </span>
                            </div>
                        )}
                    </For>
                </div>
                <Show when={mode() === "row"}>
                    <div
                        class="bk-flow-row"
                        style={{
                            "grid-template-columns": `repeat(${layers().length}, ${plan().node + plan().between}px)`,
                        }}
                    >
                        <For each={layers()}>
                            {(nodes) => (
                                <div>{notes(nodes.map((node) => node.id))}</div>
                            )}
                        </For>
                    </div>
                </Show>
                <Show when={mode() === "beside"}>
                    <For each={layers()}>
                        {(nodes, layer) => (
                            <Margin
                                left={layout().width + GUTTER}
                                middle={nodes[0].y + nodes[0].height / 2}
                                onHeight={(height) =>
                                    setTall((all) =>
                                        all[layer()] === height
                                            ? all
                                            : { ...all, [layer()]: height },
                                    )
                                }
                            >
                                {notes(nodes.map((node) => node.id))}
                            </Margin>
                        )}
                    </For>
                </Show>
                <Show when={mode() === "below"}>
                    <div class="bk-flow-list">{notes(layout().order)}</div>
                </Show>
            </div>
        </Chart>
    );
}

/** 几步的说明；没写说明也没有出处的不占地方 */
function Notes(props: {
    nodes: Node[];
    order: string[];
    named: boolean;
    focus: Focus;
}) {
    return (
        <For
            each={props.nodes.filter((node) => node.detail || node.cite?.found)}
        >
            {(node) => {
                const at = () => props.order.indexOf(node.id);
                return (
                    <p
                        classList={{ on: props.focus.at() === at() }}
                        onPointerEnter={() => props.focus.hover(at())}
                        onPointerLeave={() => props.focus.hover(-1)}
                        onClick={() => props.focus.pin(at())}
                    >
                        <Show when={props.named || !node.detail}>
                            {/* 隔一个空格，浏览器才不会把中西间隙画到名字前面 */}
                            <b>{node.label}</b>{" "}
                        </Show>
                        <Inline text={node.detail} />
                        <Show when={node.cite}>
                            {(cite) => <CiteChip cite={cite()} />}
                        </Show>
                    </p>
                );
            }}
        </For>
    );
}

/** 竖排时写在一层旁边的说明，与那一层居中对齐 */
function Margin(props: {
    left: number;
    middle: number;
    onHeight(height: number): void;
    children: JSX.Element;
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
            class="bk-flow-margin"
            style={{ left: `${props.left}px`, top: `${props.middle}px` }}
        >
            {props.children}
        </div>
    );
}
