// 设置页「阅读」里的字体与排版。选项与「Aa」面板相同，全部摊开；没有打开的论文可看，
// 所以最上面放一页缩小的样张，改什么都立刻看得到。

import { For, Show } from "solid-js";

import { tidySpaces } from "../text/typeset";
import { readerPalette, resolvePaper } from "../theme/palette";
import { paperTheme } from "../theme/preferences";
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
    Row,
    TextSize,
    Views,
    warmUp,
} from "./parts";
import { changed, look, view } from "./settings";
import { SAMPLE, ty } from "./strings";

function Sample() {
    const paper = () => readerPalette(resolvePaper(paperTheme.get()));
    return (
        <div
            class="ty-sample"
            data-view={view()}
            data-align={look().align}
            data-scheme={paper().scheme}
            style={paper().style}
            aria-hidden="true"
        >
            <div>
                <h3>
                    <span lang="zh">{SAMPLE.title.zh}</span>
                    <span lang="en">{SAMPLE.title.en}</span>
                </h3>
                <For each={SAMPLE.paragraphs}>
                    {(text) => (
                        <div>
                            <p lang="zh">{tidySpaces(text.zh)}</p>
                            <p lang="en">{text.en}</p>
                        </div>
                    )}
                </For>
            </div>
        </div>
    );
}

export default function TypeSettings() {
    warmUp();
    return (
        <div class="ty-settings">
            <Sample />
            <Presets />
            <div>
                <Row label={ty.size}>
                    <TextSize />
                </Row>
                <Row label={ty.view}>
                    <Views />
                </Row>
                <LineSpacing />
                <LineLength />
                <Paragraphs />
                <section>
                    <h3>{ty.fonts}</h3>
                    <Fonts />
                </section>
                <section>
                    <Papers />
                    <p>{ty.paperNote}</p>
                </section>
                <LetterSpacing />
                <OriginalSize />
                <Hyphens />
                <Focus />
                <Show when={changed()}>
                    <div class="ty-row">
                        <Restore />
                    </div>
                </Show>
            </div>
        </div>
    );
}
