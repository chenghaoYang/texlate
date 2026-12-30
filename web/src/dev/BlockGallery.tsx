// 内容块陈列：#/gallery/blocks 是一篇完整的回答，#/gallery/blocks/flow 是一种块的
// 全部样例，在 340、680、1000 三种宽度下各画一遍；再加一段宽度就只看那一种。

import { For, Show } from "solid-js";
import ask from "../../fixtures/explore/ask.json";
import type { AskThread, Block } from "../api/client";
import BlockView, { BlockList } from "../blocks/BlockView";
import { SAMPLES } from "./blockSamples";

const thread = ask as unknown as AskThread;
const WIDTHS = [340, 680, 1000];

export default function BlockGallery(props: { type?: string; width?: string }) {
    const context = { papers: thread.papers };
    const samples = () => SAMPLES[props.type as Block["type"]];
    const widths = () => (props.width ? [Number(props.width)] : WIDTHS);
    return (
        <Show
            when={samples()}
            fallback={
                <BlockList blocks={thread.turns[0].blocks} context={context} />
            }
        >
            {(list) => (
                <For each={list()}>
                    {({ what, block }) => (
                        <div style={{ margin: "0 0 72px" }}>
                            <p class="ui-note">{what}</p>
                            <For each={widths()}>
                                {(width) => (
                                    <div
                                        class="blocks"
                                        style={{
                                            width: `${width}px`,
                                            margin: "20px 0 48px",
                                        }}
                                    >
                                        <BlockView
                                            block={block}
                                            context={context}
                                        />
                                    </div>
                                )}
                            </For>
                        </div>
                    )}
                </For>
            )}
        </Show>
    );
}
