// 阅读器的「精读」视图：整页读一篇精读，版心与重排视图一致。停在哪里、写了一半的
// 追问都与右栏是同一份。这里看不见原文，点出处先看原句，想看上下文再去原文那一处。

import { onMount, Show } from "solid-js";
import { setSpot, turnTo, useSpot } from "./column";
import Insight from "./Insight";
import "./page.css";
import { keepPlace } from "./place";
import { createReading } from "./reading";
import { s } from "./strings";

function Page(props: { id: string; title: string }) {
    // eslint-disable-next-line solid/reactivity -- 换一篇时整页重新挂载
    const { id } = props;
    const reading = createReading(id);
    let scroller!: HTMLElement;
    const spot = useSpot(() => id);
    keepPlace(reading, () => scroller);
    onMount(() => {
        // 没有别处占着焦点时放在正文上，空格和方向键直接就能翻页
        if (document.activeElement === document.body)
            scroller.focus({ preventScroll: true });
    });
    return (
        <section
            ref={(el) => (scroller = el)}
            class="insight-view"
            tabindex="0"
            aria-label={s.nameOf(props.title)}
        >
            <Insight
                reading={reading}
                away
                active={spot()?.target}
                onCite={(target, also) => {
                    setSpot({ taskId: id, target, also });
                    // 只有摘要的论文没有页码，摘要就在第一页
                    turnTo(id, target.page ?? 1);
                }}
            />
        </section>
    );
}

export default function InsightPage(props: { id: string; title: string }) {
    return (
        <Show when={props.id} keyed>
            {(id) => <Page id={id} title={props.title} />}
        </Show>
    );
}
