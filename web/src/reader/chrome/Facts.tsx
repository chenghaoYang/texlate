// 「译文信息」：这是哪一篇、谁在什么时候译的、花了多少、排版时有什么提醒，以及 PDF 文件本身。

import { For, Show } from "solid-js";
import ProgressGrid from "../../components/ProgressGrid";
import { t } from "../../i18n";
import { languageOf } from "../../library/Editions";
import { engineOf } from "../../library/entries";
import { ago } from "../../library/when";
import { fmtBytes } from "../../taskFiles";
import { fmtInt, parseWarningTag } from "../../taskStats";
import Sheet from "../../ui/Sheet";
import type { DocId } from "../logic/alignment";
import { fmtDate, pageSizeText } from "../logic/paneUtils";
import type { PdfDocMeta, PdfSession } from "../pdf/pdfSession";
import type { ReaderStore } from "../state/readerStore";
import About from "./About";
import { s } from "./strings";
import Usage, { Rows, type Row } from "./Usage";
import "./panels.css";

const SIDES: DocId[] = ["original", "translated"];
const f = t.pane;

const fileRows = (meta: PdfDocMeta, pages: number): Row[] => [
    [f.fFilename, meta.filename],
    [f.fTitle, meta.title],
    [f.fAuthor, meta.author],
    [f.fSubject, meta.subject],
    [f.fKeywords, meta.keywords],
    [f.fPages, !!pages && String(pages)],
    [f.fPageSize, !!meta.pageSize && pageSizeText(meta.pageSize, f)],
    [f.fSize, meta.filesize !== undefined && fmtBytes(meta.filesize)],
    [f.fCreator, meta.creator],
    [f.fProducer, meta.producer],
    [f.fVersion, meta.version],
    [
        f.fLinearized,
        meta.isLinearized !== undefined && (meta.isLinearized ? f.yes : f.no),
    ],
    [f.fCreated, !!meta.creationDate && fmtDate(meta.creationDate)],
    [f.fModified, !!meta.modificationDate && fmtDate(meta.modificationDate)],
];

function Files(props: { store: ReaderStore }) {
    const files = () =>
        SIDES.flatMap((side): { side: DocId; session: PdfSession }[] => {
            const pane = props.store.handles()[side];
            const session = pane && "session" in pane ? pane.session : null;
            return session ? [{ side, session }] : [];
        });
    return (
        <Show when={files().length}>
            <section>
                <h2>{s.files}</h2>
                <For each={files()}>
                    {({ side, session }) => (
                        <details
                            class="rd-more"
                            onToggle={(e) => {
                                // 文件多大要另外问一次，展开来看才问
                                if (e.currentTarget.open)
                                    session
                                        .ensureDownloadInfo()
                                        .catch(() => undefined);
                            }}
                        >
                            <summary>{s.short[side]}</summary>
                            <Rows
                                rows={fileRows(
                                    session.meta(),
                                    session.numPages(),
                                )}
                            />
                        </details>
                    )}
                </For>
            </section>
        </Show>
    );
}

function Warnings(props: { list: readonly string[] }) {
    return (
        <Show when={props.list.length}>
            <details class="rd-more" open={props.list.length < 4}>
                <summary>{s.warnings(props.list.length)}</summary>
                <ul class="rd-warnings">
                    <For each={props.list}>
                        {(raw) => {
                            const { code, body } = parseWarningTag(raw);
                            return (
                                <li>
                                    {body}
                                    <Show when={code}>
                                        <small>{code}</small>
                                    </Show>
                                </li>
                            );
                        }}
                    </For>
                </ul>
            </details>
        </Show>
    );
}

/** 哪几段没有译成。只有这次打开以后译的，才逐段记着 */
function Paragraphs(props: { store: ReaderStore }) {
    const items = () => props.store.live()?.chunkItems ?? [];
    return (
        <Show when={items().length ? props.store.live()?.chunk : undefined}>
            {(chunk) => <ProgressGrid {...chunk()} items={items()} />}
        </Show>
    );
}

export default function Facts(props: {
    store: ReaderStore;
    open: boolean;
    onClose(): void;
}) {
    const rows = (): Row[] => {
        const task = props.store.task();
        if (!task) return [];
        const total = task.counters?.total;
        const failed = props.store.resultStats()?.failed;
        return [
            [s.language, languageOf(task)],
            [s.model, task.model],
            [s.engine, engineOf(task)],
            [s.translatedAt, ago(task.created_at)],
            [
                s.paragraphs,
                !!total &&
                    (failed
                        ? s.partly(fmtInt(total), fmtInt(failed))
                        : fmtInt(total)),
            ],
        ];
    };
    return (
        <Sheet
            open={props.open}
            onClose={props.onClose}
            label={s.about}
            size="panel"
            class="rd-facts"
        >
            <Show when={props.store.entry()}>
                {(entry) => <About entry={entry()} name={props.store.name()} />}
            </Show>
            <section>
                <h2>{s.translation}</h2>
                <Rows rows={rows()} />
                <Paragraphs store={props.store} />
                <Warnings list={props.store.task()?.warnings ?? []} />
            </section>
            <Show when={props.store.resultStats()}>
                {(stats) => (
                    <section>
                        <h2>{s.usage}</h2>
                        <Usage stats={stats()} />
                    </section>
                )}
            </Show>
            <Files store={props.store} />
        </Sheet>
    );
}
