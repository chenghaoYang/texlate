// 简介：一篇论文的要点、摘要、章节、译本与文件，右侧滑出。没译成的也在这里说明原因。

import { createMemo, createSignal, For, Show, type JSX } from "solid-js";
import type { LibrarySection } from "../api/client";
import { ConfirmDialog } from "../components/Dialog";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { t } from "../i18n";
import PaperFace from "../paper/PaperFace";
import { settingsStore } from "../stores/settings";
import MathText from "../text/MathText";
import { tidySpaces } from "../text/typeset";
import Sheet from "../ui/Sheet";
import Title from "../ui/Title";
import type { Actions } from "./actions";
import { cardOf } from "./card";
import { readable, type Desk } from "./desk";
import { EditionList, languageOf } from "./Editions";
import {
    engineOf,
    originalOf,
    publishedOf,
    titleOf,
    type Entry,
} from "./entries";
import { enrichPaper } from "./filing";
import { findSections } from "./filters";
import { DOT, pageOf } from "./note";
import { troubleOf } from "./progress";
import { groupOf } from "./shelf";
import { a, month, s } from "./strings";
import { ago } from "./when";

function Part(props: {
    title: string;
    aside?: JSX.Element;
    children: JSX.Element;
}) {
    return (
        <section class="lib-info-part">
            <header>
                <h2>{props.title}</h2>
                {props.aside}
            </header>
            {props.children}
        </section>
    );
}

function Abstract(props: { translated: string; original: string }) {
    const both = () =>
        !!props.translated &&
        !!props.original &&
        props.translated !== props.original;
    const [english, setEnglish] = createSignal(!props.translated);
    return (
        <Part
            title={s.abstract}
            aside={
                <Show when={both()}>
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => setEnglish((now) => !now)}
                    >
                        {english() ? s.translated : s.original}
                    </button>
                </Show>
            }
        >
            <p lang={english() ? "en" : undefined}>
                <MathText
                    text={
                        english()
                            ? props.original
                            : tidySpaces(props.translated)
                    }
                />
            </p>
        </Part>
    );
}

function Sections(props: { entry: Entry; onPick(): void }) {
    const [query, setQuery] = createSignal("");
    const all = () => props.entry.paper?.sections ?? [];
    const shown = createMemo(() =>
        query().trim() ? findSections(all(), query()) : all(),
    );
    const Line = (at: { section: LibrarySection }) => (
        <>
            <span>
                <MathText
                    text={tidySpaces(at.section.title || at.section.original)}
                />
            </span>
            <Show
                when={
                    at.section.title && at.section.original !== at.section.title
                }
            >
                <small lang="en">
                    <MathText text={at.section.original} />
                </small>
            </Show>
        </>
    );
    return (
        <Part
            title={s.sections}
            aside={
                <input
                    type="text"
                    role="searchbox"
                    class="lib-info-find"
                    placeholder={s.findSection}
                    aria-label={s.findSection}
                    value={query()}
                    onInput={(e) => setQuery(e.currentTarget.value)}
                />
            }
        >
            <ol class="lib-info-sections">
                <For each={shown()} fallback={<li>{s.noSection}</li>}>
                    {(section) => (
                        <li style={{ "--level": query() ? 1 : section.level }}>
                            <Show
                                when={
                                    section.seq !== null &&
                                    readable(props.entry)
                                }
                                fallback={
                                    <span title={s.noJump}>
                                        <Line section={section} />
                                    </span>
                                }
                            >
                                <Link
                                    to={{
                                        page: "reader",
                                        taskId: props.entry.task.task_id,
                                        seq: section.seq ?? undefined,
                                    }}
                                    onNavigate={props.onPick}
                                >
                                    <Line section={section} />
                                </Link>
                            </Show>
                        </li>
                    )}
                </For>
            </ol>
        </Part>
    );
}

function Info(props: {
    entry: Entry;
    desk: Desk;
    actions: Actions;
    close(): void;
}) {
    const task = () => props.entry.task;
    const paper = () => props.entry.paper;
    const canRead = () => readable(props.entry);
    const trouble = () => troubleOf(task());
    const remedy = () => props.actions.remedy(props.entry);
    const point = () => paper()?.takeaway || paper()?.summary;
    const [asking, setAsking] = createSignal(false);
    const [writing, setWriting] = createSignal(false);
    const canEnrich = () =>
        !settingsStore.serverMode() &&
        !!(paper()?.abstract_original || paper()?.sections.length);
    const enrich = async () => {
        setAsking(false);
        setWriting(true);
        await enrichPaper(task().task_id);
        setWriting(false);
    };
    const facts = (): [string, string][] =>
        (
            [
                [s.groups, groupOf(paper()?.group_id)?.name],
                [s.lastRead, task().last_read_at && ago(task().last_read_at!)],
                [s.added, ago(task().created_at)],
                [s.kind, t.kind[task().kind] ?? task().kind],
                [s.language, languageOf(task())],
                // 还没有译过的，记着的只是当时的默认，接着译时会换成现在用的
                [s.model, task().status === "needs_auth" ? "" : task().model],
                [s.engine, engineOf(task())],
            ] as [string, string | undefined][]
        ).filter((row): row is [string, string] => !!row[1]);
    /** 刚点的按钮，菜单从它下面弹出。WebKit 里点按钮不会给它焦点，所以要记下来 */
    let pressed: Element = document.body;
    /** 简介里也能直接做的几件事，名字与右键菜单一致 */
    const files = () =>
        props.actions
            .parts([props.entry], () => pressed)
            .flat()
            .filter((command) =>
                /^library\.(pdf|files|reveal|link|cite|another)$/.test(
                    command.id,
                ),
            );
    return (
        <article
            class="lib-info"
            onKeyDown={(e) => {
                if (e.key !== " " || e.target instanceof HTMLInputElement)
                    return;
                e.preventDefault();
                props.close();
            }}
        >
            <header class="lib-info-head">
                <PaperFace paper={cardOf(props.entry)} />
                <div>
                    <h1>
                        <Title text={titleOf(props.entry)} />
                    </h1>
                    <Show when={originalOf(props.entry)}>
                        {(title) => <p lang="en">{title()}</p>}
                    </Show>
                    <p class="lib-info-line">
                        <Show when={task().arxiv_id}>
                            {(id) => (
                                <a
                                    href={`https://arxiv.org/abs/${id()}`}
                                    target="_blank"
                                    rel="noopener"
                                >
                                    arXiv:{id()}
                                </a>
                            )}
                        </Show>
                        <span>
                            {[
                                publishedOf(task()) &&
                                    month(publishedOf(task())),
                                pageOf(props.entry) ||
                                    (paper()?.pages && s.pages(paper()!.pages)),
                            ]
                                .filter(Boolean)
                                .join(DOT)}
                        </span>
                    </p>
                </div>
            </header>
            <Show when={canRead()}>
                <button
                    type="button"
                    class="ui-pill solid lg"
                    onClick={() => {
                        props.close();
                        props.actions.open(props.entry);
                    }}
                >
                    {paper()?.place ? s.resumeTitle : a.open}
                </button>
            </Show>
            <Show when={trouble()}>
                {(at) => (
                    <div
                        class="lib-info-trouble"
                        classList={{ calm: at().calm }}
                        role="status"
                    >
                        <Icon name={at().calm ? "info" : "warning"} size={16} />
                        <p>{at().text}</p>
                        <Show when={remedy()}>
                            {(fix) => (
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={(e) => fix().run(e.currentTarget)}
                                >
                                    {fix().label}
                                </button>
                            )}
                        </Show>
                    </div>
                )}
            </Show>
            <Show when={point()}>
                {(text) => (
                    <Part title={s.takeaway}>
                        <p class="lib-info-point">{tidySpaces(text())}</p>
                    </Part>
                )}
            </Show>
            <Show when={paper()?.keywords.length}>
                <Part title={s.keywords}>
                    <div class="lib-info-words">
                        <For each={paper()!.keywords}>
                            {(word) => (
                                <button
                                    type="button"
                                    class="lib-chip"
                                    onClick={() => {
                                        props.close();
                                        props.desk.search(word);
                                    }}
                                >
                                    {word}
                                </button>
                            )}
                        </For>
                    </div>
                </Part>
            </Show>
            <Show when={canEnrich()}>
                <button
                    type="button"
                    class="ui-link lib-info-enrich"
                    disabled={writing()}
                    onClick={() => setAsking(true)}
                >
                    {writing()
                        ? s.enriching
                        : paper()?.enriched
                          ? s.enrichAgain
                          : s.enrich}
                </button>
            </Show>
            <Show when={paper()?.abstract || paper()?.abstract_original}>
                <Abstract
                    translated={paper()!.abstract}
                    original={paper()!.abstract_original}
                />
            </Show>
            <Show when={paper()?.sections.length}>
                <Sections entry={props.entry} onPick={props.close} />
            </Show>
            <Show
                when={
                    canRead() &&
                    !paper()?.abstract &&
                    !paper()?.abstract_original &&
                    !paper()?.sections.length
                }
            >
                <p class="lib-info-none">{s.noIndex}</p>
            </Show>
            <Show when={props.entry.editions.length > 1}>
                <Part title={s.allEditions}>
                    <EditionList entry={props.entry} onPick={props.close} />
                </Part>
            </Show>
            <Part title={s.facts}>
                <dl class="lib-info-facts">
                    <For each={facts()}>
                        {([name, value]) => (
                            <div>
                                <dt>{name}</dt>
                                <dd>{value}</dd>
                            </div>
                        )}
                    </For>
                </dl>
                <div class="lib-info-files">
                    <For each={files()}>
                        {(command) => (
                            <button
                                type="button"
                                class="ui-link"
                                onClick={(e) => {
                                    pressed = e.currentTarget;
                                    command.run();
                                }}
                            >
                                {command.label}
                            </button>
                        )}
                    </For>
                </div>
            </Part>
            <ConfirmDialog
                open={asking()}
                title={s.enrichTitle}
                description={s.enrichWhy(settingsStore.routedModel())}
                confirmLabel={s.enrich}
                cancelLabel={s.cancel}
                onConfirm={() => void enrich()}
                onCancel={() => setAsking(false)}
            />
        </article>
    );
}

export default function PaperInfo(props: { desk: Desk; actions: Actions }) {
    const entry = () =>
        props.desk.all().find((item) => item.id === props.actions.info());
    const close = () => props.actions.setInfo(undefined);
    return (
        <Sheet open={!!entry()} onClose={close} label={a.info} size="panel">
            <Show when={entry()}>
                {(shown) => (
                    <Info
                        entry={shown()}
                        desk={props.desk}
                        actions={props.actions}
                        close={close}
                    />
                )}
            </Show>
        </Sheet>
    );
}
