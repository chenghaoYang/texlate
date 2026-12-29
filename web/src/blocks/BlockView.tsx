// BlockView —— 可视化内容块的渲染入口。提问、今日故事与单篇精读共用。

import { For, Switch, Match } from "solid-js";
import type { Block, PaperCard } from "../api/client";

export interface BlockContext {
    /** 块内 paper 键对应的名片 */
    papers: Record<string, PaperCard>;
    /** 出处省略 paper 时所指的论文；单篇精读传当前论文 */
    current?: PaperCard;
    /** 点开出处：跳到原文页并高亮引文；缺省时打开阅读器对应页 */
    onCite?: (cite: {
        paper: string;
        page: number | null;
        quote: string;
    }) => void;
}

export default function BlockView(props: {
    block: Block;
    context: BlockContext;
}) {
    return (
        <Switch
            fallback={<section class={`block block-${props.block.type}`} />}
        >
            <Match when={props.block.type === "prose" && props.block}>
                {(block) => <p class="block block-prose">{block().text}</p>}
            </Match>
        </Switch>
    );
}

export function BlockList(props: { blocks: Block[]; context: BlockContext }) {
    return (
        <div class="blocks">
            <For each={props.blocks}>
                {(block) => <BlockView block={block} context={props.context} />}
            </For>
        </div>
    );
}
