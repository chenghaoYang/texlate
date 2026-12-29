// 书签：记下几页，点一下就翻到那里。存在这台电脑上，原文与译文分开记。

import { createSignal, For, onCleanup, onMount, Show, untrack } from "solid-js";
import { fmt, t } from "../../i18n";
import type { PdfSession } from "../pdf/pdfSession";

/** 仅在书签抽屉打开时读取。PDF 地址已包含任务、原文或译文文件名和发布版本。 */
export default function PdfBookmarks(props: {
    session: PdfSession;
    /** 正读到第几页 */
    page: number;
}) {
    const key = "texlate.reader.bookmarks:" + untrack(() => props.session.url);
    const [pages, setPages] = createSignal<number[]>([]);
    const [failed, setFailed] = createSignal(false);
    const marked = () => pages().includes(props.page);

    const read = () => {
        try {
            setPages(JSON.parse(localStorage.getItem(key) ?? "[]"));
            setFailed(false);
        } catch {
            setFailed(true);
        }
    };
    onMount(() => {
        read();
        const sync = (event: StorageEvent) => {
            if (event.key === key || event.key === null) read();
        };
        window.addEventListener("storage", sync);
        onCleanup(() => window.removeEventListener("storage", sync));
    });

    const toggle = () => {
        const next = marked()
            ? pages().filter((n) => n !== props.page)
            : [...pages(), props.page].sort((a, b) => a - b);
        try {
            if (next.length) localStorage.setItem(key, JSON.stringify(next));
            else localStorage.removeItem(key);
            setPages(next);
            setFailed(false);
        } catch {
            setFailed(true);
        }
    };

    return (
        <>
            <button
                type="button"
                class="ui-pill rd-bookmark"
                disabled={!props.session.loaded()}
                onClick={toggle}
            >
                {fmt(marked() ? t.pane.removeBookmark : t.pane.addBookmark, {
                    n: props.page,
                })}
            </button>
            <Show when={failed()}>
                <p class="form-error" role="alert">
                    {t.pane.bookmarkError}
                </p>
            </Show>
            <ul class="rd-list" aria-label={t.pane.bookmarks}>
                <For each={pages()}>
                    {(n) => (
                        <li>
                            <button
                                type="button"
                                aria-current={
                                    props.page === n ? "page" : undefined
                                }
                                disabled={!props.session.loaded()}
                                onClick={() => props.session.gotoPage(n)}
                            >
                                {fmt(t.pane.bookmarkPage, { n })}
                            </button>
                        </li>
                    )}
                </For>
            </ul>
            <p class="rd-drawer-none">{t.pane.bookmarkHint}</p>
        </>
    );
}
