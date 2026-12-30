// 翻译页的台面：左边说话，右边两页纸。粘贴、选文件、开始、看进度、译好，都在这一处。

import {
    createEffect,
    createMemo,
    createSignal,
    lazy,
    on,
    onCleanup,
    onMount,
    Show,
    Suspense,
} from "solid-js";
import { isTerminal } from "../api/client";
import PaperArt from "../art/PaperArt";
import Link from "../components/Link";
import { printed } from "../explore/today/StoryCard";
import { calmMotion } from "../motion/spring";
import { showing } from "../stores/announce";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import Sheet from "../ui/Sheet";
import Title from "../ui/Title";
import { choices, langOf } from "./choices";
import ChoiceRow from "./ChoiceRow";
import { coverUrl, isHeld } from "./covers";
import { fan } from "./cuts";
import Field from "./Field";
import type { Finder } from "./find";
import PageStrip from "./PageStrip";
import { createProof } from "./proof";
import Ready from "./Ready";
import Running from "./Running";
import Sheets from "./Sheets";
import { existingOf, front, phase, stage } from "./stage";
import { s } from "./strings";

const ProofPage = lazy(() => import("./ProofPage"));

/** 台面的色相，译文那页与它同色 */
const HUE = 45;
/** 左边留给字的宽度，各个阶段都一样，铺在底下的纸边才不会跳；与 home.css 一致 */
const SHARE = 0.41;

export default function Tabletop(props: {
    finder: Finder;
    dropping: boolean;
    onChoose(): void;
}) {
    let floor!: HTMLElement;
    let words!: HTMLDivElement;
    /** 窄的时候纸在上、字在下，这里是字的高度；左右并排时为 0 */
    const [foot, setFoot] = createSignal(0);
    onMount(() => {
        const watch = new ResizeObserver(() => {
            const beside = getComputedStyle(floor).flexDirection === "row";
            setFoot(beside ? 0 : words.offsetHeight);
        });
        watch.observe(floor);
        watch.observe(words);
        onCleanup(() => watch.disconnect());
    });
    const plate = createMemo(() =>
        foot() ? (_: number, height: number) => foot() / height : SHARE,
    );

    // ------------------------------------------------ 台上的任务

    const task = () => taskStore.task(stage.task);
    createEffect(() => {
        if (phase() !== "running" || !stage.task) return;
        const id = stage.task;
        const channel = taskStore.watch(id);
        onCleanup(() => {
            channel.close();
            const row = taskStore.task(id);
            // 让出台面后仍在下面的清单里更新
            if (row && !isTerminal(row.status)) taskStore.track(id);
        });
    });
    // 结果就写在这里，不用再弹提示
    createEffect(() => {
        if (stage.task) onCleanup(showing(stage.task));
    });
    const [large, setLarge] = createSignal<Element>();
    /** 译完并取到首页图以后就改看首页图；正放大看着的那页，合上了再换 */
    const view = createProof(() => {
        const row = task();
        const settled =
            row &&
            isTerminal(row.status) &&
            isHeld(coverUrl(row, "translation")) &&
            !large();
        return settled ? undefined : row;
    });
    createEffect(() => {
        if (view.blank()) setLarge(undefined);
    });

    // ------------------------------------------------ 焦点

    // 内容换了就把焦点交给主按钮，回车接着往下走；人在页面别处时不抢
    createEffect(
        on(
            () => {
                const one = stage.items.length === 1 && front();
                return [
                    phase(),
                    stage.needsKey,
                    stage.waiting,
                    // 读完文件才知道译过了，主按钮从「开始」换成「打开」
                    ...(one ? [one.id, one.again, !!existingOf(one)] : []),
                ].join();
            },
            () => {
                const at = document.activeElement;
                if (at && at !== document.body && !floor.contains(at)) return;
                queueMicrotask(() =>
                    words
                        .querySelector<HTMLElement>("[data-first]")
                        ?.focus({ preventScroll: true }),
                );
            },
        ),
    );

    // 在页面下方点开一篇，或往页面上贴了一篇，都回到台面来看
    createEffect(
        on(
            () => [stage.task, stage.items.length].join(),
            () =>
                floor.scrollIntoView({
                    block: "nearest",
                    behavior: calmMotion() ? "auto" : "smooth",
                }),
            { defer: true },
        ),
    );

    /** 没有另选模型，也没有填一次性的密钥，用的是设置里的那一套 */
    const usual = () => !choices.channel && !choices.key.trim();
    return (
        <section
            ref={(el) => (floor = el)}
            class="home-stage"
            aria-label={s.title}
            data-stage
            data-phase={phase()}
            data-dropping={props.dropping ? "" : undefined}
            style={printed(HUE)}
        >
            <div class="home-floor">
                <PaperArt
                    art={{ motif: "field", hue: HUE, seed: 11 }}
                    design={fan}
                    plate={plate()}
                    plateAt={foot() ? "bottom" : "left"}
                />
            </div>
            <div ref={(el) => (words = el)} class="home-words">
                <Show when={!stage.task} fallback={<Running view={view} />}>
                    <Show
                        when={stage.items.length}
                        fallback={
                            <>
                                <h2>
                                    <Title
                                        text={s.headline(langOf())}
                                        clauses
                                    />
                                </h2>
                                <p class="home-lead">{s.lead}</p>
                            </>
                        }
                    >
                        <Ready />
                    </Show>
                    <Show when={!stage.items.length || stage.adding}>
                        <Field
                            finder={props.finder}
                            dropping={props.dropping}
                            onChoose={props.onChoose}
                        />
                    </Show>
                    <Show
                        when={
                            usual() && settingsStore.hasCredential() === false
                        }
                    >
                        <p class="home-nokey">
                            {s.noKey}{" "}
                            <Link class="ui-link" to={{ page: "settings" }}>
                                {s.addKey}
                            </Link>
                        </p>
                    </Show>
                    <Show when={usual() && settingsStore.resting()}>
                        <p class="home-nokey">{s.resting}</p>
                    </Show>
                    <ChoiceRow />
                </Show>
            </div>
            <Sheets view={view} onEnlarge={setLarge} />
            <Sheet
                open={!!large()}
                onClose={() => setLarge(undefined)}
                origin={large}
                label={s.proof}
                size="page"
                class="home-spread"
                // 面板挂在台面外面，颜色要再给一次
                style={{ "--sheet-width": "1240px", ...printed(HUE) }}
            >
                <Show when={view.proof()}>
                    {(proof) => (
                        <>
                            <div class="home-pair">
                                <Suspense>
                                    <div class="home-leaf">
                                        <ProofPage proof={proof()} />
                                    </div>
                                    <div class="home-leaf">
                                        <ProofPage
                                            proof={proof()}
                                            lang={
                                                task()?.target_lang ?? "zh-CN"
                                            }
                                        />
                                    </div>
                                </Suspense>
                            </div>
                            <PageStrip view={view} focus />
                        </>
                    )}
                </Show>
            </Sheet>
        </section>
    );
}
