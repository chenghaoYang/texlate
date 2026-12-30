// 分组建议：说清楚可能属于哪一组，一键收入，或者换一个、不再提。

import { createMemo, Show } from "solid-js";
import Icon from "../components/Icon";
import PaperFace from "../paper/PaperFace";
import { tidySpaces } from "../text/typeset";
import { showMenu } from "../ui/menu";
import { cardOf } from "./card";
import type { Desk } from "./desk";
import { titleOf, type Entry } from "./entries";
import { createGroup, dismissSuggestion, groupMenu, moveTo } from "./filing";
import { hueOf } from "./shelf";
import { s } from "./strings";

/** 一篇的建议：组名、收入键与其他选择。待确认页里跟在每篇论文下面 */
export function Offer(props: { entry: Entry }) {
    const id = () => props.entry.task.task_id;
    return (
        <Show when={props.entry.paper?.suggestion}>
            {(offer) => (
                <span class="lib-offer" title={s.why(offer().reason)}>
                    <span class="lib-offer-name">
                        <i
                            class="lib-dot hued"
                            style={{ "--hue": hueOf(offer().group_id) ?? 255 }}
                        />
                        <b>{offer().name}</b>
                    </span>
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() =>
                            void (offer().group_id
                                ? moveTo([id()], offer().group_id)
                                : createGroup(offer().name, [id()]))
                        }
                    >
                        {offer().group_id ? s.accept : s.create}
                    </button>
                    <button
                        type="button"
                        class="lib-offer-more"
                        aria-label={s.another}
                        title={s.another}
                        aria-haspopup="menu"
                        onClick={(e) => {
                            const at = e.currentTarget;
                            showMenu(at, [
                                ...groupMenu([id()], at),
                                "-",
                                {
                                    label: s.dismiss,
                                    run: () => void dismissSuggestion(id()),
                                },
                            ]);
                        }}
                    >
                        <Icon name="chevronDown" size={12} />
                    </button>
                </span>
            )}
        </Show>
    );
}

/** 贴在标题旁边，一次说一篇；看某一组时只提适合这一组的 */
export default function Suggestion(props: { desk: Desk }) {
    const next = createMemo(() => {
        const group = props.desk.scope();
        return props.desk
            .all()
            .find(({ paper }) =>
                group
                    ? paper?.suggestion?.group_id === group
                    : !!paper?.suggestion,
            );
    });
    return (
        <Show when={next()}>
            {(entry) => (
                <aside class="lib-suggest">
                    <PaperFace paper={cardOf(entry())} />
                    <span class="lib-suggest-text">
                        <strong>{tidySpaces(titleOf(entry()))}</strong>
                        <span>
                            {entry().paper?.suggestion?.group_id
                                ? s.suggest
                                : s.suggestNew}
                            <Offer entry={entry()} />
                        </span>
                    </span>
                </aside>
            )}
        </Show>
    );
}
