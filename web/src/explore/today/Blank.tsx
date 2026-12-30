// Blank —— 眼前还没有一期可看时：在等、在编排、论文库排不出一期、没排成、没连上，
// 各说各的，不把别的情形说成“库是空的”。论文库排不出来的，选几个方向当场排一期。

import {
    createEffect,
    createSignal,
    Match,
    on,
    onCleanup,
    Show,
    Switch,
} from "solid-js";
import { navigate } from "../../router";
import { AREAS } from "../interests/areas";
import { interests, loadDirections, settle } from "../interests/directions";
import Choose from "./Choose";
import { stocked, type Issue } from "./issue";
import Plaque from "./Plaque";
import { s } from "./strings";

/** 打开页面时在编排的，超过这么久才换成说明牌；本机版一秒左右就好，不值得闪一下 */
const PATIENCE = 1500;
const SKIPPED = "texlate-today-skipped";

const remembered = (): boolean => {
    try {
        return localStorage.getItem(SKIPPED) === "1";
    } catch {
        return false;
    }
};

export default function Blank(props: { issue: Issue }) {
    const step = () => props.issue.blank();
    const [long, setLong] = createSignal(false);
    createEffect(
        on(step, (now, before = "waiting") => {
            if (now !== "composing") return setLong(false);
            // 眼前本来就是一张说明牌，再排的时候直接换成进度，不退回占位
            if (before !== "waiting") return setLong(true);
            const timer = setTimeout(() => setLong(true), PATIENCE);
            onCleanup(() => clearTimeout(timer));
        }),
    );

    // ---------------------------------------------------------- 选方向

    /** 单靠论文库排不出一期 */
    const bare = () => step() === "empty" || step() === "few";
    createEffect(() => bare() && void loadDirections());
    const known = () => interests.loaded || interests.failed;
    /** 选过方向，也查得到论文，却什么都没有：多半是没有联网 */
    const searched = () =>
        interests.list.some(({ muted, queries }) => !muted && queries.length);
    const [skipped, setSkipped] = createSignal(remembered());
    const [changing, setChanging] = createSignal(false);
    const skip = (value: boolean) => {
        setSkipped(value);
        setChanging(!value);
        try {
            localStorage.setItem(SKIPPED, value ? "1" : "0");
        } catch {
            // 存不下时只在这次会话里记得
        }
    };
    /** 从按下到排完，那张剪纸一直在眼前 */
    const [busy, setBusy] = createSignal(false);
    const choosing = () =>
        busy() ||
        (bare() &&
            interests.loaded &&
            (changing() || !(searched() || skipped())));
    const start = async (names: string[]) => {
        setBusy(true);
        const among = AREAS.map(({ name }) => name);
        if (await settle(names, among)) {
            setChanging(false);
            await props.issue.build("local");
        }
        if (step() !== "composing") setBusy(false);
    };
    createEffect(
        on(step, (_, before) => before === "composing" && setBusy(false), {
            defer: true,
        }),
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
            <Show when={interests.loaded}>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => skip(false)}
                >
                    {s.toChoose}
                </button>
            </Show>
        </>
    );
    const Retry = (own: { run(): void }) => (
        <button
            type="button"
            class="ui-pill solid lg"
            onClick={() => own.run()}
        >
            {s.retry}
        </button>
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
            <Match when={choosing()}>
                <Choose
                    few={step() === "few"}
                    busy={busy()}
                    job={props.issue.job()}
                    onStart={(names) => void start(names)}
                    onSkip={() => skip(true)}
                />
            </Match>
            <Match when={long()}>
                <Plaque
                    art={{ motif: "strata", hue: 165, seed: 7 }}
                    title={s.composing}
                    text={
                        stocked() === false ? s.searchingText : s.composingText
                    }
                    job={props.issue.job()}
                />
            </Match>
            <Match when={bare() && known() && searched()}>
                <Plaque
                    art={{ motif: "wave", hue: 25, seed: 31 }}
                    title={s.nothingTitle}
                    text={s.nothingText}
                >
                    <Retry run={() => void props.issue.build("local")} />
                    <button
                        type="button"
                        class="ui-pill lg"
                        onClick={() => setChanging(true)}
                    >
                        {s.rechoose}
                    </button>
                </Plaque>
            </Match>
            <Match when={bare() && known()}>
                <Plaque
                    art={{ motif: "bloom", hue: 350, seed: 12 }}
                    title={step() === "few" ? s.fewTitle : s.emptyTitle}
                    text={step() === "few" ? s.fewText : s.emptyText}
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
                    <Retry run={() => props.issue.retry()} />
                </Plaque>
            </Match>
            <Match when={step() === "down"}>
                <Plaque
                    art={{ motif: "wave", hue: 25, seed: 31 }}
                    title={s.downTitle}
                    text={s.downText}
                >
                    <Retry run={() => props.issue.retry()} />
                </Plaque>
            </Match>
        </Switch>
    );
}
