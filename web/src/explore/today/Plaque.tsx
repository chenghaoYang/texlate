// Plaque —— 一块大牌子：左边说发生了什么、可以做什么，右边是剪纸。
// 论文库为空、第一期还在编排、连不上服务时，用它代替整页内容。

import { Show, type JSX } from "solid-js";
import type { Art, Job } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import type { Design } from "../../art/scene";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { printed } from "./StoryCard";
import "./plaque.css";

export default function Plaque(props: {
    art: Art;
    design?: Design;
    title: string;
    text: string;
    /** 进行中的作业：写明在做什么、做到哪里 */
    job?: Job;
    children?: JSX.Element;
}) {
    return (
        <section
            class="today-plaque"
            data-stage
            data-scheme={interfaceScheme()}
            style={printed(props.art.hue)}
        >
            <PaperArt
                art={props.art}
                design={props.design}
                plate={0.46}
                plateAt="left"
                drift
            />
            <div>
                <h2>
                    <Title text={props.title} clauses />
                </h2>
                <p>
                    <Title text={props.text} />
                </p>
                <Show when={props.job}>
                    {(job) => (
                        <div class="today-progress" role="status">
                            <progress max="1" value={job().progress} />
                            <span>{job().stage}</span>
                        </div>
                    )}
                </Show>
                <Show when={props.children}>
                    <div class="today-actions">{props.children}</div>
                </Show>
            </div>
        </section>
    );
}
