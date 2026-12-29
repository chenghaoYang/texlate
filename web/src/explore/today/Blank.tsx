// Blank —— 眼前还没有一期可看时：在等、在编排、库是空的、论文太少、没排成、没连上，
// 各说各的，不把别的情形说成“库是空的”。

import { createEffect, createSignal, Match, onCleanup, Switch } from "solid-js";
import { navigate } from "../../router";
import type { Issue } from "./issue";
import Plaque from "./Plaque";
import { s } from "./strings";

/** 编排超过这么久才换成说明牌；本机版一秒左右就好，不值得闪一下 */
const PATIENCE = 1500;

export default function Blank(props: { issue: Issue }) {
    const step = () => props.issue.blank();
    const [long, setLong] = createSignal(false);
    createEffect(() => {
        if (step() !== "composing") return setLong(false);
        const timer = setTimeout(() => setLong(true), PATIENCE);
        onCleanup(() => clearTimeout(timer));
    });
    const Retry = () => (
        <button
            type="button"
            class="ui-pill solid lg"
            onClick={() => props.issue.retry()}
        >
            {s.retry}
        </button>
    );
    const Start = () => (
        <>
            <button
                type="button"
                class="ui-pill solid lg"
                onClick={() => navigate({ page: "home" })}
            >
                {s.addPaper}
            </button>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => navigate({ page: "charts" })}
            >
                {s.toCharts}
            </button>
        </>
    );
    return (
        <Switch
            fallback={
                <div class="today-waiting today-row" role="status">
                    <i />
                    <i class="narrow" />
                    <p>{s.arranging}</p>
                </div>
            }
        >
            <Match when={long()}>
                <Plaque
                    art={{ motif: "strata", hue: 165, seed: 7 }}
                    title={s.composing}
                    text={s.composingText}
                    job={props.issue.job()}
                />
            </Match>
            <Match when={step() === "empty"}>
                <Plaque
                    art={{ motif: "bloom", hue: 350, seed: 12 }}
                    title={s.emptyTitle}
                    text={s.emptyText}
                >
                    <Start />
                </Plaque>
            </Match>
            <Match when={step() === "few"}>
                <Plaque
                    art={{ motif: "bloom", hue: 350, seed: 12 }}
                    title={s.fewTitle}
                    text={s.fewText}
                >
                    <Start />
                </Plaque>
            </Match>
            <Match when={step() === "failed"}>
                <Plaque
                    art={{ motif: "wave", hue: 25, seed: 31 }}
                    title={s.failed}
                    text={props.issue.reason()}
                >
                    <Retry />
                </Plaque>
            </Match>
            <Match when={step() === "down"}>
                <Plaque
                    art={{ motif: "wave", hue: 25, seed: 31 }}
                    title={s.downTitle}
                    text={s.downText}
                >
                    <Retry />
                </Plaque>
            </Match>
        </Switch>
    );
}
