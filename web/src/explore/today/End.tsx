// End —— 一期的结尾。太阳随着看过的故事往下落，都看完时落到山后；旁边写这一期用到了什么。

import { Show } from "solid-js";
import type { Art, Edition } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { navigate } from "../../router";
import Title from "../../ui/Title";
import { dusk } from "./cuts";
import { printed } from "./StoryCard";
import { s } from "./strings";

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
}) {
    const total = () => props.edition.stories.length;
    return (
        <footer class="today-end" data-stage style={printed(ART.hue)}>
            <PaperArt
                art={ART}
                design={dusk(total() ? 1 - props.left / total() : 1)}
            />
            <div>
                <h2>
                    <Title
                        text={
                            props.left
                                ? s.left(props.left)
                                : props.past
                                  ? s.finishedPast
                                  : s.finished
                        }
                        clauses
                    />
                </h2>
                <Show when={!props.left && !props.past}>
                    <p>
                        <Title text={s.finishedText} />
                    </p>
                </Show>
                <Show
                    when={total() < FEW}
                    fallback={
                        <Show when={props.edition.sources.length}>
                            <p>
                                <Title
                                    text={s.sources(props.edition.sources)}
                                />
                            </p>
                        </Show>
                    }
                >
                    <p>
                        <Title text={s.fewText} />
                    </p>
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() => navigate({ page: "home" })}
                    >
                        {s.addPaper}
                    </button>
                </Show>
                <Show when={props.alone}>
                    <p>
                        <Title text={s.alone} />
                        <button
                            type="button"
                            class="ui-link"
                            onClick={toSettings}
                        >
                            {s.toSettings}
                        </button>
                    </p>
                </Show>
            </div>
        </footer>
    );
}
