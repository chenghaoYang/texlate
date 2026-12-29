// 最近译好的一排：真实首页，点开就读。全部在论文库里。

import { createMemo, For, Show } from "solid-js";
import { canRead } from "../library";
import { cardOf } from "../library/card";
import { entriesOf, type Entry } from "../library/entries";
import { DOT, noteOf } from "../library/note";
import { paperOf } from "../library/shelf";
import PaperLockup from "../paper/PaperLockup";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import Shelf from "../ui/Shelf";
import { s } from "./strings";

const MOST = 12;

/** 译成别的语言时写明是哪种 */
function languageOf({ task }: Entry): string {
    const usual = settingsStore.settings()?.target_lang ?? "zh-CN";
    const lang = task.target_lang;
    return lang && lang !== usual
        ? ((s.langs as Record<string, string>)[lang] ?? lang)
        : "";
}

export default function Recent() {
    const entries = createMemo(() =>
        entriesOf(taskStore.state.tasks.filter(canRead), paperOf)
            .map((entry) => ({
                ...entry,
                // 同一篇译过几次时，摆最近的那一版
                task: entry.editions.reduce((a, b) =>
                    b.created_at > a.created_at ? b : a,
                ),
            }))
            .sort((a, b) => b.task.created_at - a.task.created_at)
            .slice(0, MOST),
    );
    const byId = createMemo(
        () => new Map(entries().map((entry) => [entry.id, entry])),
    );
    return (
        <Show when={entries().length}>
            <Shelf
                title={s.recent}
                item="148px"
                class="home-recent"
                onAll={() => navigate({ page: "tasks" })}
            >
                <For each={[...byId().keys()]}>
                    {(id) => (
                        <Show when={byId().get(id)}>
                            {(entry) => (
                                <PaperLockup
                                    paper={cardOf(entry())}
                                    size="cover"
                                    note={[languageOf(entry()), noteOf(entry())]
                                        .filter(Boolean)
                                        .join(DOT)}
                                />
                            )}
                        </Show>
                    )}
                </For>
            </Shelf>
        </Show>
    );
}
