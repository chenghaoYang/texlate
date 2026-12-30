// 早期文字版顶上的一张卡片：新版长什么样、要等多久，点了才换。

import { For } from "solid-js";
import { timeFor, type Reading, type View } from "./reading";
import { s } from "./strings";

/** 样图照着 MARS 那篇的新版精读画：左边是流程图的五步，最后一步回到第三步；右边是三档
 *  难度下的奖牌率，每档依次是 AIDE、AIRA-dojo 和 MARS */
const STEPS = [8, 20, 32, 44, 56];
const RATES = [53, 56.1, 74.2, 26.3, 29.8, 52.6, 17.8, 31.1, 37.8];
const EACH = 3;
const LONGEST = 32;

function Sample() {
    return (
        <svg class="insight-sample" viewBox="0 0 72 72" aria-hidden="true">
            <For each={STEPS}>
                {(y) => <rect x="8" y={y} width="13" height="8" rx="2" />}
            </For>
            <path d="M14.5 17v2m0 10v2m0 10v2m0 10v2M22 60h2.5a2 2 0 0 0 2-2V38a2 2 0 0 0-2-2H22" />
            <For each={RATES}>
                {(rate, at) => (
                    <rect
                        classList={{ ours: at() % EACH === EACH - 1 }}
                        x="33"
                        y={8 + at() * 5 + Math.floor(at() / EACH) * 5.5}
                        width={(rate / Math.max(...RATES)) * LONGEST}
                        height="4"
                        rx="1"
                    />
                )}
            </For>
        </svg>
    );
}

export default function Upgrade(props: { reading: Reading; view: View }) {
    /** 写过新版、又换回文字版的，新版还在，换上就好，不必再写一遍 */
    const ready = () => !!props.view.previous;
    return (
        <div class="insight-notice insight-upgrade">
            <Sample />
            <p>{s.upgrade}</p>
            <small>
                {ready()
                    ? s.upgradeReady
                    : s.upgradeCost(timeFor(props.view.pace))}
            </small>
            <button
                type="button"
                class="ui-pill"
                onClick={() =>
                    void (ready()
                        ? props.reading.swap()
                        : props.reading.rewrite())
                }
            >
                {s.renew}
            </button>
        </div>
    );
}
