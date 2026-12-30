// End —— 一期的结尾。太阳随着看过的故事往下落，都看完了就是夜里；明天想多看什么，
// 点一下就记进关注的方向，天上亮一颗星。这一期用到了什么写在外面，像书末的版权页。

import { createMemo, createSignal, For, Show } from "solid-js";
import type { Art, Edition } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { star } from "../../art/shapes";
import { navigate } from "../../router";
import Title from "../../ui/Title";
import { dusk, night, starAt } from "./evening";
import { createPlate } from "./plate";
import { printed } from "./StoryCard";
import { s } from "./strings";
import { createWishes } from "./wishes";

const ART: Art = { motif: "terrain", hue: 255, seed: 1229 };
/** 助手在设置的「通用」里选 */
export const toSettings = () =>
    navigate({ page: "settings", section: "general" });

/** 故事少于这么多则，多半是论文库还小 */
const FEW = 3;

export default function End(props: {
    edition: Edition;
    /** 还有几则没看 */
    left: number;
    past: boolean;
    /** 这台电脑上一家助手都没装 */
    alone: boolean;
    /** 接着看没看过的那一则 */
    onNext(): void;
    /** 打开「我的兴趣」，先看刚选的这一个 */
    onTune(from: Element, name: string): void;
}) {
    const plate = createPlate();
    const wishes = createWishes(() => (props.past ? undefined : props.edition));
    const picks = () => wishes.names().filter(wishes.picked);
    const total = () => props.edition.stories.length;
    const few = () => !props.past && total() < FEW;
    const note = () => {
        if (few()) return s.fewText;
        return props.left || props.past ? "" : s.finishedText;
    };
    const lit = createMemo(
        () => picks().map((name) => wishes.names().indexOf(name)),
        [],
        { equals: (a, b) => `${a}` === `${b}` },
    );
    const design = createMemo(() =>
        props.left
            ? dusk(plate.share(), 1 - props.left / total(), lit())
            : night(plate.share(), lit()),
    );
    /** 刚点亮的那颗星，闪一下告诉人看哪里 */
    const [glint, setGlint] = createSignal<{ star: number }>();
    const toggle = (name: string, star: number) => {
        setGlint(wishes.picked(name) ? undefined : { star });
        wishes.toggle(name);
    };
    /** 刚选的那一个；都是以前选的就取最后一个 */
    const newest = () => wishes.names()[glint()?.star ?? -1] ?? picks().at(-1);
    return (
        <footer class="today-close">
            <section
                class="today-end"
                data-stage
                style={printed(ART.hue, props.left ? undefined : "dark")}
            >
                <PaperArt
                    art={ART}
                    design={design()}
                    scheme={props.left ? undefined : "dark"}
                />
                <Show when={glint()} keyed>
                    {({ star }) => {
                        const { x, y } = starAt(star, plate.share());
                        return (
                            <i
                                class="today-glint"
                                style={{
                                    left: `${x * 100}%`,
                                    top: `${y * 100}%`,
                                }}
                            />
                        );
                    }}
                </Show>
                <div class="today-end-words" ref={plate.words}>
                    <h2>
                        <Title
                            text={
                                props.left
                                    ? s.left(props.left)
                                    : props.past
                                      ? s.finishedPast
                                      : total()
                                        ? s.finished
                                        : s.finishedShort
                            }
                            clauses
                        />
                    </h2>
                    <Show when={note()}>
                        {(text) => (
                            <p>
                                <Title text={text()} />
                            </p>
                        )}
                    </Show>
                    <Show when={props.left || few()}>
                        <div class="today-actions">
                            <Show when={props.left}>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => props.onNext()}
                                >
                                    {s.readOn}
                                </button>
                            </Show>
                            <Show when={few()}>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => navigate({ page: "home" })}
                                >
                                    {s.addPaper}
                                </button>
                            </Show>
                        </div>
                    </Show>
                    <Show when={wishes.names().length}>
                        <div
                            class="today-wishes"
                            role="group"
                            aria-labelledby="today-wishes"
                        >
                            <h3 id="today-wishes">{s.wish}</h3>
                            <For each={wishes.names()}>
                                {(name, i) => (
                                    <button
                                        type="button"
                                        class="today-wish"
                                        aria-pressed={wishes.picked(name)}
                                        onClick={() => toggle(name, i())}
                                    >
                                        <svg
                                            viewBox="0 0 24 24"
                                            aria-hidden="true"
                                        >
                                            <path d={star([12, 13], 10.5)} />
                                        </svg>
                                        {name}
                                    </button>
                                )}
                            </For>
                            <div class="today-wished">
                                <p aria-live="polite">
                                    <Title
                                        text={
                                            picks().length
                                                ? s.wished(picks())
                                                : s.wishHint
                                        }
                                    />
                                </p>
                                <Show when={picks().length}>
                                    <button
                                        type="button"
                                        class="ui-link"
                                        onClick={(e) =>
                                            props.onTune(
                                                e.currentTarget,
                                                newest()!,
                                            )
                                        }
                                    >
                                        {s.tune}
                                    </button>
                                </Show>
                            </div>
                        </div>
                    </Show>
                </div>
            </section>
            <Show when={props.edition.sources.length || props.alone}>
                <p class="today-colophon">
                    <Title text={s.sources(props.edition.sources)} />
                    <Show when={props.alone}>
                        <Title text={s.alone} />
                        <button
                            type="button"
                            class="ui-link"
                            onClick={toSettings}
                        >
                            {s.toSettings}
                        </button>
                    </Show>
                </p>
            </Show>
        </footer>
    );
}
