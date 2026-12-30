// 同一篇论文的几个译本：语言、模型、日期、译的是哪一版与完成情况。点一个就打开它，
// 不要的可以单独删掉。

import { createMemo, For, Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { arxivVersion, canonStrip } from "../arxivId";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { t } from "../i18n";
import Popover from "../ui/Popover";
import { engineOf, titleOf, type Entry } from "./entries";
import { DOT } from "./note";
import { a, s } from "./strings";
import { discardEdition, inLibrary } from "./trash";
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

/** 与寻常不同的地方：写明了的论文版本、由网页版译成，或换过排版引擎 */
const marksOf = (task: TaskSnapshot): (string | false)[] => {
    const version = arxivVersion(task.arxiv_id);
    const plain = /^(?:hjfy-pdflatex|html)$/.test(task.published_engine ?? "");
    return [
        !!version && s.version(version),
        task.kind === "arxiv_html" && t.kind.arxiv_html,
        !plain && engineOf(task),
    ];
};

/** 还在论文库里的译本，新的在前。清单开着的时候可能刚删掉一个 */
function editionsOf({ editions }: Entry): TaskSnapshot[] {
    const here = new Set(inLibrary().map(({ task_id }) => task_id));
    return editions
        .filter(({ task_id }) => here.has(task_id))
        .sort((a, b) => b.created_at - a.created_at);
}

export function EditionList(props: { entry: Entry; onPick?: () => void }) {
    const all = createMemo(() => editionsOf(props.entry));
    return (
        <ul class="lib-editions">
            <For each={all()}>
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
                                            ...marksOf(task),
                                            task.status === "partial" &&
                                                s.partly,
                                        )}
                                    </small>
                                </span>
                            </Link>
                            {/* 只剩一个时，删它就是删这篇，不在这里做 */}
                            <Show when={all().length > 1}>
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={a.removeEdition}
                                    title={a.removeEdition}
                                    onClick={() =>
                                        void discardEdition(
                                            task,
                                            titleOf(props.entry),
                                        )
                                    }
                                >
                                    <Icon name="trash" size={13} />
                                </button>
                            </Show>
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
                        <h2>{s.editions(editionsOf(shown().entry).length)}</h2>
                        <EditionList
                            entry={shown().entry}
                            onPick={props.onClose}
                        />
                        <Show when={shown().entry.task.arxiv_id}>
                            {(arxivId) => (
                                <Link
                                    class="ui-link"
                                    to={{
                                        page: "home",
                                        arxivId: canonStrip(arxivId()).base,
                                    }}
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
