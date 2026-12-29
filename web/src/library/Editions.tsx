// 同一篇论文的几个译本：语言、模型、日期与完成情况，点一个就打开它。

import { For, Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { t } from "../i18n";
import Popover from "../ui/Popover";
import type { Entry } from "./entries";
import { DOT } from "./note";
import { a, s } from "./strings";
import { ago } from "./when";

const LANGUAGE: Record<string, string> = {
    "zh-CN": t.workspace.simplified,
    "zh-TW": t.workspace.traditional,
    en: "English",
};
export const languageOf = (task: TaskSnapshot): string =>
    LANGUAGE[task.target_lang ?? ""] ?? task.target_lang ?? "";

const joined = (...parts: (string | false | undefined)[]) =>
    parts.filter(Boolean).join(DOT);

export function EditionList(props: { entry: Entry; onPick?: () => void }) {
    return (
        <ul class="lib-editions">
            <For
                each={[...props.entry.editions].sort(
                    (a, b) => b.created_at - a.created_at,
                )}
            >
                {(task) => {
                    const current = () => task === props.entry.task;
                    return (
                        <li>
                            <Link
                                to={{ page: "reader", taskId: task.task_id }}
                                aria-current={current() ? "true" : undefined}
                                title={current() ? s.current : undefined}
                                onNavigate={props.onPick}
                            >
                                <Show when={current()} fallback={<i />}>
                                    <Icon name="check" size={14} />
                                </Show>
                                <span>
                                    <strong>
                                        {joined(languageOf(task), task.model)}
                                    </strong>
                                    <small>
                                        {joined(
                                            ago(task.created_at),
                                            task.status === "partial" &&
                                                s.partly,
                                        )}
                                    </small>
                                </span>
                            </Link>
                        </li>
                    );
                }}
            </For>
        </ul>
    );
}

export default function Editions(props: {
    shown: { entry: Entry; at: Element } | undefined;
    onClose(): void;
}) {
    return (
        <Popover
            open={!!props.shown}
            onClose={props.onClose}
            anchor={() => props.shown?.at}
            side="right"
            label={s.allEditions}
            class="lib-editions-pop"
        >
            <Show when={props.shown}>
                {(shown) => (
                    <>
                        <h2>{s.editions(shown().entry.editions.length)}</h2>
                        <EditionList
                            entry={shown().entry}
                            onPick={props.onClose}
                        />
                        <Show when={shown().entry.task.arxiv_id}>
                            {(arxivId) => (
                                <Link
                                    class="ui-link"
                                    to={{ page: "home", arxivId: arxivId() }}
                                    onNavigate={props.onClose}
                                >
                                    {a.another}
                                </Link>
                            )}
                        </Show>
                    </>
                )}
            </Show>
        </Popover>
    );
}
