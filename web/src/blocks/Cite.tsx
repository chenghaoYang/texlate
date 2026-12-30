// 出处标签：安静地跟在数字或句子后面。停一会儿看原文那句，点一下打开那一页。没在原文里
// 找到的不冒充出处，写明没找到。

import { createMemo, Show } from "solid-js";
import type { Cite } from "../api/client";
import { foundIn, mismatched, type Backed } from "./backing";
import {
    citeLabel,
    elsewhere,
    sameTarget,
    shortName,
    targetOf,
    useBlocks,
    type BlockContext,
    type BlockSurroundings,
    type Naming,
} from "./context";
import { textWidth } from "./plot";
import { createSource, useDocked } from "./Source";
import { s } from "./strings";

export { merged } from "./backing";

interface ChipProps extends Naming, Omit<Backed, "cites"> {
    cite: Cite | readonly Cite[];
    /** 前面的全角标点右边本来就空着，不再加空格 */
    tight?: boolean;
}

export default function CiteChip(props: ChipProps) {
    const blocks = useBlocks();
    const docked = useDocked();
    const cites = createMemo(() => foundIn([props.cite].flat()));
    const missing = () => !cites()[0].found;
    /** 点标签先看卡片，卡片里的按钮才过去；没有原文可去时也只看卡片 */
    const action = () => (missing() ? undefined : blocks().citeAction);
    const backed = createMemo((): Backed => ({
        cites: cites(),
        about: props.about,
        says: props.says,
    }));
    /** 说的数和引文对不上，标签画成虚框 */
    const mismatch = createMemo(() => mismatched(backed()));
    let chip!: HTMLButtonElement;
    const source = createSource({ trigger: () => chip, backed });
    const enter = (e: PointerEvent) => {
        if (!docked) source.enter(e);
    };
    return (
        <Show when={cites()[0]}>
            {(first) => {
                const label = () => citeLabel(blocks(), first(), props);
                const point = (on: boolean) => {
                    if (missing()) return;
                    blocks().onPoint?.(...(on ? [targetOf(first())] : []));
                };
                return (
                    <>
                        {/* 用空格而不用外边距：标签折到下一行时，行首不会多出一截。
                            不加空格的也留个能折的地方，一栏放不下时用得上 */}
                        {props.tight ? "\u200b" : " "}
                        <button
                            ref={(el) => (chip = el)}
                            type="button"
                            class="bk-cite"
                            classList={{
                                "bk-missing": missing(),
                                "bk-mismatch": mismatch(),
                            }}
                            data-lit={
                                (!missing() &&
                                    first().paper === blocks().lit) ||
                                undefined
                            }
                            aria-current={
                                cites().some((cite) =>
                                    sameTarget(cite, blocks().active),
                                ) || undefined
                            }
                            aria-describedby={
                                source.shown() ? source.id : undefined
                            }
                            aria-haspopup={action() ? "dialog" : undefined}
                            aria-expanded={
                                action() ? !!source.shown() : undefined
                            }
                            aria-label={
                                missing()
                                    ? undefined
                                    : [
                                          s.openCite(
                                              nameOf(blocks(), first()),
                                              first().page,
                                          ),
                                          mismatch() && s.mismatch,
                                      ]
                                          .filter(Boolean)
                                          .join(s.pause)
                            }
                            onPointerEnter={(e) => {
                                enter(e);
                                point(true);
                            }}
                            onPointerMove={enter}
                            onPointerLeave={() => {
                                source.leave();
                                point(false);
                            }}
                            onBlur={source.blur}
                            // 空格看原句，回车打开那一页
                            onKeyDown={(e) => {
                                if (e.key !== " ") return;
                                e.preventDefault();
                                source.toggle();
                            }}
                            onKeyUp={(e) => e.key === " " && e.preventDefault()}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (action() || missing())
                                    source.toggle(e.detail === 0);
                                else source.go();
                            }}
                        >
                            <Show when={label().name}>
                                {(name) => (
                                    <>
                                        <span class="bk-cite-name">
                                            {name()}
                                        </span>{" "}
                                    </>
                                )}
                            </Show>
                            {label().place}
                        </button>
                        {source.card()}
                    </>
                );
            }}
        </Show>
    );
}

/** 标签连同它前面的空占多宽；论文名太长时照 .bk-cite-name 截断 */
export function chipWidth(
    context: BlockSurroundings,
    cite: Cite,
    naming: Naming,
): number {
    const { name, place } = citeLabel(context, cite, naming);
    const label = textWidth(place, 11) + 14;
    return name ? label + Math.min(textWidth(name, 11), 14 * 11) + 4 : label;
}

/** 读屏软件念的论文名；只谈一篇的页面里不必处处念一遍题目 */
const nameOf = (context: BlockContext, cite: Cite) => {
    const paper = elsewhere(context, cite.paper);
    return paper ? shortName(paper) : "";
};
