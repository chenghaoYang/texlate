// 速览的图：完整的首页，有两面时可以换着看。首页还在路上，或根本没有首页时，
// 放剪纸封面。

import { createMemo, Show } from "solid-js";
import type { PaperCard } from "../api/client";
import PaperArt from "../art/PaperArt";
import Segmented from "../components/Segmented";
import { tilt } from "../ui/tilt";
import { pageOf, setSide, side, type Side } from "./glance";
import PaperFace from "./PaperFace";
import { s } from "./strings";

export default function PeekStage(props: {
    paper: PaperCard;
    /** 首页高多少像素 */
    px: number;
    /** 上图下文时，封面铺满整块，不再印题目 */
    tall: boolean;
    sides: readonly Side[];
    /** 交出封面所在的那一块，面板从它长出来 */
    piece(el: HTMLElement): void;
}) {
    const page = createMemo<{ of: string; image?: HTMLImageElement | null }>(
        (last) => {
            const of = props.paper.key;
            const image = pageOf(props.paper, props.px);
            // 换一面、或窗口大小变了要重新取图时，新的到了再换下旧的
            return image === undefined && last.of === of ? last : { of, image };
        },
        { of: "" },
    );
    /** 封面上不放首页小图，它就是首页的替身 */
    const cover = () => ({ ...props.paper, image: "" });
    return (
        <div class="peek-stage">
            <div class="peek-piece" ref={(el) => props.piece(el)}>
                <Show
                    when={page().image}
                    fallback={
                        <Show
                            when={props.tall}
                            fallback={
                                <div class="peek-cover" ref={tilt}>
                                    <PaperFace paper={cover()} />
                                </div>
                            }
                        >
                            <PaperArt art={props.paper.art} class="peek-art" />
                        </Show>
                    }
                >
                    {page().image}
                </Show>
            </div>
            <Show when={page().image && props.sides.length > 1}>
                <div class="peek-sides">
                    <Segmented
                        options={[
                            { value: "zh", label: s.zh },
                            { value: "en", label: s.en },
                        ]}
                        value={side()}
                        onChange={setSide}
                        ariaLabel={s.side}
                    />
                </div>
            </Show>
        </div>
    );
}
