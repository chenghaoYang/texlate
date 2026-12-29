// 认出来的论文，等着说开始。一篇时写明是哪篇；几篇时列成清单，点一行左边就换成那一篇。

import { For, Show, type JSX } from "solid-js";
import { isTerminal } from "../api/client";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { DOT } from "../library/note";
import { month, s as lib } from "../library/strings";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import MathText from "../text/MathText";
import { choices, choose } from "./choices";
import {
    addMore,
    bringForward,
    drop,
    dropAll,
    existingOf,
    front,
    removable,
    setAgain,
    setOwn,
    show,
    stage,
    start,
    wanted,
    type Item,
} from "./stage";
import { s } from "./strings";

/** 编号或文件名、发表年月和页数，知道多少写多少 */
const factsOf = ({ arxivId, own, file, face }: Item): string =>
    [
        arxivId && !own ? s.arxiv(arxivId) : file?.name,
        face.published && month(face.published.slice(0, 7)),
        !!face.pages && lib.pages(face.pages),
    ]
        .filter(Boolean)
        .join(DOT);

const nameOf = ({ face, arxivId }: Item): string =>
    face.title || (arxivId ? s.arxiv(arxivId) : "");

/** 正在送的这一篇到了哪一步 */
function stepOf(percent: number | undefined): string {
    if (percent === 100) return s.handling;
    return percent ? s.uploading(percent) : s.sending;
}

/** 几篇一起时写送到第几篇，每篇自己的步骤写在它那一行 */
function sendingText(): string {
    const { at = 1, total = 1, percent } = stage.sending ?? {};
    return total > 1 ? s.sendingMany(at, total) : stepOf(percent);
}

function StartButton(props: { children: JSX.Element }) {
    return (
        <button
            type="button"
            class="ui-pill solid lg"
            data-first
            disabled={!!stage.sending || !wanted().length}
            onClick={() => void start()}
        >
            <Show when={stage.sending} fallback={props.children}>
                {sendingText()}
            </Show>
        </button>
    );
}

/** 渠道没有接受密钥：就地填一个再试 */
function KeyForm() {
    return (
        <form
            class="home-key"
            onSubmit={(e) => {
                e.preventDefault();
                void start();
            }}
        >
            <p role="alert">
                {stage.needsKey} {s.keyNote}
            </p>
            <div>
                <input
                    type="password"
                    autocomplete="off"
                    aria-label={s.keyField}
                    placeholder={s.keyField}
                    value={choices.key}
                    onInput={(e) => choose({ key: e.currentTarget.value })}
                />
                <button
                    type="submit"
                    class="ui-pill solid lg"
                    disabled={!choices.key.trim()}
                >
                    {s.keyRetry}
                </button>
            </div>
            <Show when={!settingsStore.serverMode()}>
                <Link class="ui-link" to={{ page: "settings" }}>
                    {s.addKey}
                </Link>
            </Show>
        </form>
    );
}

/** 这一篇需要说明的事：没提交成、已经译过，或 PDF 其实是 arXiv 论文 */
function Note(props: { item: Item }) {
    const existing = () => existingOf(props.item);
    /** 要翻译时才说是用源码还是只译文件 */
    const choosing = () =>
        props.item.file &&
        props.item.arxivId &&
        (props.item.again || !existing());
    return (
        <>
            <Show when={props.item.problem}>
                <p class="home-problem" role="alert">
                    <Icon name="warning" size={15} />
                    {props.item.problem}
                </p>
            </Show>
            <Show
                when={!props.item.looking && !props.item.face.title}
                fallback={
                    <Show when={existing()}>
                        {(task) => (
                            <p>
                                {props.item.again
                                    ? s.againNote
                                    : isTerminal(task().status)
                                      ? s.already
                                      : s.alreadyRunning}
                            </p>
                        )}
                    </Show>
                }
            >
                <p>{s.unknown}</p>
            </Show>
            <Show when={choosing()}>
                <p>
                    {props.item.own ? s.fromFile : s.fromSource}{" "}
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => setOwn(props.item.id, !props.item.own)}
                    >
                        {props.item.own ? s.useSource : s.fileOnly}
                    </button>
                </p>
            </Show>
        </>
    );
}

function One(props: { item: Item }) {
    const task = () => (props.item.again ? undefined : existingOf(props.item));
    return (
        <>
            <p class="home-facts">{factsOf(props.item) || " "}</p>
            <h2 class="home-paper" lang="en">
                <Show
                    when={nameOf(props.item)}
                    fallback={<span class="home-skeleton" />}
                >
                    {(name) => <MathText text={name()} />}
                </Show>
            </h2>
            <Show when={props.item.face.authors[0]}>
                {(first) => (
                    <p class="home-by">
                        {s.authors(first(), props.item.face.authors.length)}
                    </p>
                )}
            </Show>
            <div class="home-note">
                <Show
                    when={!props.item.looking || existingOf(props.item)}
                    fallback={props.item.arxivId ? s.looking : s.reading}
                >
                    <Note item={props.item} />
                </Show>
            </div>
            <Show when={!stage.needsKey} fallback={<KeyForm />}>
                <div class="home-actions">
                    <Show
                        when={task()}
                        fallback={<StartButton>{s.start}</StartButton>}
                    >
                        {(done) => (
                            <button
                                type="button"
                                class="ui-pill solid lg"
                                data-first
                                onClick={() =>
                                    isTerminal(done().status)
                                        ? navigate({
                                              page: "reader",
                                              taskId: done().task_id,
                                          })
                                        : show(done().task_id)
                                }
                            >
                                {isTerminal(done().status)
                                    ? s.read
                                    : s.showRunning}
                            </button>
                        )}
                    </Show>
                    <Show when={existingOf(props.item)}>
                        <button
                            type="button"
                            class="ui-pill lg"
                            onClick={() =>
                                setAgain(props.item.id, !props.item.again)
                            }
                        >
                            {props.item.again ? s.keepOld : s.again}
                        </button>
                    </Show>
                    <Show when={!stage.sending}>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => addMore()}
                        >
                            {s.addMore}
                        </button>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => drop(props.item.id)}
                        >
                            {s.removeOne}
                        </button>
                    </Show>
                </div>
            </Show>
        </>
    );
}

/** 清单里一篇的说明：正在送、没送成的原因，或已经译好 */
function lineOf(item: Item): string {
    if (stage.sending?.id === item.id) return stepOf(stage.sending.percent);
    if (item.problem) return item.problem;
    const task = item.again ? undefined : existingOf(item);
    return [
        task && (isTerminal(task.status) ? s.skipped : s.running),
        factsOf(item),
    ]
        .filter(Boolean)
        .join(DOT);
}

function Several() {
    return (
        <>
            <h2>{s.many(stage.items.length)}</h2>
            <ul class="home-queue">
                <For each={stage.items}>
                    {(item) => (
                        <li
                            data-front={item === front() ? "" : undefined}
                            classList={{
                                skipped: !item.again && !!existingOf(item),
                            }}
                        >
                            <button
                                type="button"
                                aria-current={
                                    item === front() ? "true" : undefined
                                }
                                onClick={() => bringForward(item.id)}
                            >
                                <span lang="en">
                                    <MathText
                                        text={nameOf(item) || s.looking}
                                    />
                                </span>
                                <small classList={{ wrong: !!item.problem }}>
                                    {lineOf(item)}
                                </small>
                            </button>
                            <Show when={removable(item.id)}>
                                <button
                                    type="button"
                                    class="ui-icon"
                                    aria-label={s.remove(nameOf(item))}
                                    onClick={() => drop(item.id)}
                                >
                                    <Icon name="close" size={12} />
                                </button>
                            </Show>
                        </li>
                    )}
                </For>
            </ul>
            <Show when={!stage.needsKey} fallback={<KeyForm />}>
                <div class="home-actions">
                    <StartButton>
                        {wanted().length > 1
                            ? s.startMany(wanted().length)
                            : s.start}
                    </StartButton>
                    <Show when={!stage.sending}>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => addMore()}
                        >
                            {s.addMore}
                        </button>
                        <button type="button" class="ui-link" onClick={dropAll}>
                            {s.removeAll}
                        </button>
                    </Show>
                </div>
            </Show>
        </>
    );
}

export default function Ready() {
    return (
        <>
            <Show
                when={stage.items.length === 1 && front()}
                fallback={<Several />}
            >
                {(item) => <One item={item()} />}
            </Show>
            {/* 输入框不在时，没收下的文件在这里说 */}
            <Show when={!stage.adding && stage.notice}>
                <p class="home-refused" role="alert">
                    {stage.notice}
                </p>
            </Show>
        </>
    );
}
