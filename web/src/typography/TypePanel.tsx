// 「Aa」展开的面板。首层是常用的四样，其余在「自定」那一层；改了立刻看到。

import { createSignal, Show } from "solid-js";

import Icon from "../components/Icon";
import { play, QUICK } from "../motion/spring";
import {
    Focus,
    Fonts,
    Hyphens,
    LetterSpacing,
    LineLength,
    LineSpacing,
    OriginalSize,
    Papers,
    Paragraphs,
    Presets,
    Restore,
    Scheme,
    TextSize,
    Views,
} from "./parts";
import { bilingual, laidOut } from "./settings";
import { ty } from "./strings";

/** 换一层时内容从去的方向滑进来一点 */
const SLIDE = 14;

export default function TypePanel() {
    let box!: HTMLDivElement;
    const [custom, setCustom] = createSignal(false);
    const turn = (deeper: boolean) => {
        setCustom(deeper);
        const from = deeper ? SLIDE : -SLIDE;
        play(
            box,
            [
                { opacity: 0, transform: `translateX(${from}px)` },
                { opacity: 1, transform: "none" },
            ],
            QUICK,
        );
        // 点过的按钮已经不在了，焦点落到换出来的那一个上
        box.querySelector<HTMLElement>("[data-turn]")?.focus();
    };
    return (
        <div ref={(el) => (box = el)} class="ty-panel">
            <Show
                when={custom()}
                fallback={
                    <>
                        <Presets />
                        <TextSize />
                        <Scheme />
                        <Show when={bilingual()}>
                            <Views />
                        </Show>
                        <footer>
                            <button
                                type="button"
                                class="ty-turn"
                                data-turn
                                onClick={() => turn(true)}
                            >
                                {ty.custom}
                                <Icon name="chevronRight" size={11} />
                            </button>
                            <Restore />
                        </footer>
                    </>
                }
            >
                <header>
                    <button
                        type="button"
                        class="ty-turn"
                        data-turn
                        aria-label={ty.back}
                        onClick={() => turn(false)}
                    >
                        <Icon name="chevronLeft" size={11} />
                        {ty.custom}
                    </button>
                    <Restore />
                </header>
                <Fonts />
                <div class="ty-group">
                    <LineSpacing />
                    <Show when={laidOut()}>
                        <LineLength />
                        <Paragraphs />
                    </Show>
                </div>
                <Show when={laidOut()}>
                    <div class="ty-group">
                        <Papers />
                    </div>
                </Show>
                <div class="ty-group">
                    <LetterSpacing />
                    <Show when={bilingual()}>
                        <OriginalSize />
                    </Show>
                    <Hyphens />
                    <Show when={laidOut()}>
                        <Focus />
                    </Show>
                </div>
            </Show>
        </div>
    );
}
