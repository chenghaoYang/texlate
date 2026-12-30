// BlockView —— 可视化内容块的渲染入口。提问、今日故事与单篇精读共用。
// 每一块自成一个容器，按自己的宽度排版；块与块之间的距离见 blocks.css。

import { createMemo, ErrorBoundary, For, Show, type JSX } from "solid-js";
import type { Block, ProseBlock } from "../api/client";
import Bars from "./Bars";
import "./blocks.css";
import "./charts.css";
import {
    BlockScope,
    introduced,
    isMixed,
    openingOf,
    type BlockContext,
    type BlockSurroundings,
    type CiteTarget,
    type Picked,
} from "./context";
import Equation from "./Equation";
import Explorer from "./Explorer";
import Figure from "./Figure";
import Flow from "./flow/Flow";
import Heatmap from "./Heatmap";
import Lines from "./Lines";
import { Rich } from "./Rich";
import Scatter from "./Scatter";
import Stats from "./Stats";
import { Callout, Papers, Quote, Timeline, Tree } from "./Story";
import Table from "./Table";

export type { BlockContext, CiteTarget, Picked };

function Prose(props: { block: ProseBlock }) {
    return (
        <Rich
            class="bk-prose"
            text={props.block.text}
            cites={props.block.cites}
        />
    );
}

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;

const VIEWS: {
    [T in Block["type"]]: (props: { block: Of<T> }) => JSX.Element;
} = {
    prose: Prose,
    stats: Stats,
    bars: Bars,
    lines: Lines,
    scatter: Scatter,
    heatmap: Heatmap,
    table: Table,
    flow: Flow,
    timeline: Timeline,
    tree: Tree,
    papers: Papers,
    quote: Quote,
    callout: Callout,
    equation: Equation,
    explorer: Explorer,
    figure: Figure,
};

export default function BlockView(props: {
    block: Block;
    context: BlockSurroundings;
}) {
    // 指来指去时上下文常变，论文名片不变，不必每次重算
    const papers = createMemo(() => props.context.papers);
    const names = createMemo(() => introduced(props.block, papers()));
    const scope = createMemo(() => ({ ...props.context, ...names() }));
    return (
        <section class={`block block-${props.block.type}`}>
            <BlockScope value={scope}>
                {/* 一块画不出来时只少这一块，不拖垮整篇 */}
                <ErrorBoundary
                    fallback={(error) => {
                        console.error(props.block.type, error);
                        return null;
                    }}
                >
                    <Show when={props.block.type} keyed>
                        {(type) => {
                            const View = VIEWS[type] as (props: {
                                block: Block;
                            }) => JSX.Element;
                            return <View block={props.block} />;
                        }}
                    </Show>
                </ErrorBoundary>
            </BlockScope>
        </section>
    );
}

export function BlockList(props: { blocks: Block[]; context: BlockContext }) {
    const mixed = createMemo(() => isMixed(props.blocks, props.context));
    const opening = createMemo(() => openingOf(props.blocks));
    return (
        <div class="blocks">
            <For each={props.blocks}>
                {(block, i) => (
                    <BlockView
                        block={block}
                        context={{
                            ...props.context,
                            mixed: mixed(),
                            plain: !mixed() && i() > opening(),
                        }}
                    />
                )}
            </For>
        </div>
    );
}
