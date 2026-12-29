// 榜单里的一篇：名次、封面、题目，和它跟你有什么关系。前三名用大封面，其余一行一篇。

import { Show } from "solid-js";
import type { ChartSort, PaperCard } from "../../api/client";
import { gistOf } from "../../paper/gist";
import PaperKeys from "../../paper/PaperKeys";
import PaperLockup from "../../paper/PaperLockup";
import Why from "../../paper/Why";
import Title from "../../ui/Title";
import { s as paperText } from "../../paper/strings";
import { onlyOnAlphaxiv, readableTask, runningTask } from "../papers";
import { isRelated, type Listing } from "./chart";
import { dayOf, s } from "./strings";

/** 按哪个数排的榜就写哪个数；热门和讨论没有现成的数，写哪天提交的 */
const HEAT: Partial<Record<ChartSort, "views" | "likes" | "stars">> = {
    Views: "views",
    Likes: "likes",
    GitHub: "stars",
};
function factOf(paper: PaperCard, sort: ChartSort): string {
    const name = HEAT[sort];
    const n = name && paper[name];
    return n ? paperText[name](n) : dayOf(paper.published);
}

/** 条目右端：平时写机构与日期，指到或用键盘停在上面时换成能做的事，占的地方不变 */
export function Tail(props: { paper: PaperCard; fact: string }) {
    return (
        <div
            class="charts-tail"
            classList={{ busy: !!runningTask(props.paper) }}
        >
            <span class="charts-facts">
                <span>
                    {props.paper.org ||
                        (onlyOnAlphaxiv(props.paper) && "alphaXiv")}
                </span>
                <span>{props.fact}</span>
            </span>
            <span class="charts-keys">
                <PaperKeys paper={props.paper} />
            </span>
        </div>
    );
}

export default function Entry(props: {
    paper: PaperCard;
    chart: Listing;
    /** 榜上第几名；新近的没有名次 */
    rank?: number;
    /** 前三名 */
    large?: boolean;
}) {
    const claim = () => gistOf(props.paper).lead;
    const related = () => isRelated(props.paper);
    /** 收进论文库以后就不必再说和哪篇有关 */
    const reason = () => !readableTask(props.paper) && props.paper.reasons[0];
    return (
        <PaperLockup
            class="charts-entry"
            paper={props.paper}
            rank={props.rank}
            size={props.large ? "cover" : "m"}
            brief={props.large}
            gist={props.large && related() ? claim() : undefined}
            note={
                <Show when={related()} fallback={<Title text={claim()} />}>
                    <span
                        class="charts-tie hued"
                        style={{ "--hue": props.chart.hues[props.paper.key] }}
                    >
                        <Show when={reason()} fallback={s.inLibrary}>
                            {(why) => (
                                <Why
                                    reason={why()}
                                    known={props.chart.library}
                                />
                            )}
                        </Show>
                    </span>
                </Show>
            }
            end={
                <Tail
                    paper={props.paper}
                    fact={factOf(props.paper, props.chart.sort)}
                />
            }
        />
    );
}
