// 流程图挑一种排法：放得下就横排，说明写在各自那一列的下面；放不下改竖排，说明写在旁边；
// 又窄又有分支时，说明按顺序列在图下。

import type { FlowBlock } from "../../api/client";
import { titleWords } from "../../text/typeset";
import { textWidth } from "../plot";
import { layoutFlow, type Box, type FlowLayout } from "./layout";
import { layersOf } from "./rank";
import { labelWidth } from "./words";

type Node = FlowBlock["nodes"][number];

const FONT = 13;
const LINE = 18;
const PAD_X = 24;
const PAD_Y = 24;
/** 说明的字号，和两栏说明之间的空 */
const NOTE_FONT = 14;
export const GUTTER = 24;
/** 横排时一栏说明的宽度范围；太长的说明在窄栏里会拖得很高，改竖排 */
const NOTE_MIN = 132;
const NOTE_MAX = 250;
const NOTE_LINES = 9;
/** 竖排时旁边的说明至少这么宽；窄处退到一半 */
const MARGIN = 216;
/** 节点再窄就放不下字了 */
const NARROWEST = 64;

const clamp = (value: number, low: number, high: number) =>
    Math.max(low, Math.min(high, value));

const HYPHENATED =
    /[\p{Script=Latin}\p{Nd}(]+(?:-[\p{Script=Latin}\p{Nd})]+)+/gu;
/** 带连字符的词在节点里一行放不下时，从连字符后面断；放得下的仍是一整个词 */
export const labelIn = (label: string, width: number): string =>
    label.replace(HYPHENATED, (word) =>
        textWidth(word, FONT) > width - PAD_X
            ? word.replaceAll("-", "-\u200b")
            : word,
    );

/** 名字按词折行时占几行；一个词比一行还长时照样占满几行 */
function linesOf(label: string, width: number): number {
    const room = width - PAD_X;
    let lines = 1;
    let used = 0;
    for (const word of titleWords(labelIn(label, width)).flatMap(
        (part) => part.match(/\s*[^\s\u200b]+/gu) ?? [],
    )) {
        const wide = textWidth(word, FONT);
        if (used && used + wide > room) {
            lines++;
            used = 0;
        }
        lines += Math.max(0, Math.ceil(wide / room) - 1);
        used += wide > room ? wide % room : wide;
    }
    return lines;
}

/** 名字按给定宽度折行后的尺寸 */
const boxOf = ({ id, label }: Node, width: number): Box => ({
    id,
    width,
    height: Math.min(linesOf(label, width), 4) * LINE + PAD_Y,
});

export interface FlowPlan {
    mode: "row" | "beside" | "below";
    /** 节点宽度 */
    node: number;
    /** 沿流程方向，层与层之间的空 */
    between: number;
    beside: number;
    /** 图最多能占多宽 */
    room: number;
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
            room: Infinity,
        };
    }
    const roomy = width >= 600 || (breadth === 1 && width >= 280);
    const mode = detailed && roomy ? "beside" : "below";
    const share = mode === "below" ? 1 : breadth === 1 ? 0.36 : 0.52;
    const beside = 18;
    const wide = (width * share - (breadth - 1) * beside) / breadth;
    return {
        mode,
        node: Math.floor(clamp(natural, NARROWEST, Math.max(NARROWEST, wide))),
        between: word ? 46 : 34,
        beside,
        room:
            mode === "below"
                ? width
                : width - GUTTER - Math.min(MARGIN, width / 2),
    };
}

/** 按选定的排法画；heights 是竖排时每层说明的实际高度 */
export function drawFlow(
    block: FlowBlock,
    { mode, node, between, beside, room }: FlowPlan,
    heights: Record<number, number> = {},
): FlowLayout {
    const draw = (width: number) =>
        layoutFlow(
            block.nodes.map((item) => boxOf(item, width)),
            block.edges,
            {
                direction: mode === "row" ? "right" : "down",
                between,
                beside,
                least: (layer) => (heights[layer] ?? 0) - 6,
            },
        );
    const first = draw(node);
    const over = first.width - room;
    if (over <= 0) return first;
    // 绕行的线和连线上的字也占地方，超出多少就让最宽的那一层匀出来
    const most = Math.max(
        ...first.nodes.map(
            ({ layer }) =>
                first.nodes.filter((other) => other.layer === layer).length,
        ),
    );
    return draw(Math.max(NARROWEST, Math.floor(node - over / most)));
}
