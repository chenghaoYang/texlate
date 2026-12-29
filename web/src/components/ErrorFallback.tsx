// ErrorFallback —— 页面出错时的说明。页面文件没加载到时换到新版本；连不上服务时
// 等它恢复；其余情况让用户重新载入。任何一次导航都会让出错的部分重新来过。

import { createEffect, createSignal, on, onMount, Show } from "solid-js";
import { reachable, reportUnreachable } from "../api/reach";
import { navSeq } from "../router";
import { isMissingFile, outdated, reloadApp } from "../shell/freshness";
import { sh } from "../shell/strings";
import { Empty } from "../ui/controls";
import Link from "./Link";

const s = sh.broken;

export default function ErrorFallback(props: {
    err: unknown;
    reset: () => void;
}) {
    /** 没加载到的文件浏览器会记住，重来也没用，只能刷新 */
    const missing = () => isMissingFile(props.err);
    /** 服务器上是不是另一版；没有值表示还没问到 */
    const [old, setOld] = createSignal<boolean>();
    const updating = () => missing() && old() !== false;

    createEffect(on(navSeq, () => props.reset(), { defer: true }));
    createEffect(
        on(
            reachable,
            (up) => {
                if (!up) return;
                if (missing()) reloadApp();
                else props.reset();
            },
            { defer: true },
        ),
    );
    onMount(async () => {
        if (!missing()) return;
        if (setOld(await outdated())) reloadApp();
        else void reportUnreachable();
    });

    const detail = () =>
        props.err instanceof Error
            ? props.err.stack?.includes(props.err.message)
                ? props.err.stack
                : `${props.err.message}\n${props.err.stack ?? ""}`
            : String(props.err);
    return (
        <Show
            when={!updating()}
            fallback={
                <div class="route-loading">
                    <span class="spinner" />
                    <span>{s.updating}</span>
                </div>
            }
        >
            <main class="page broken">
                <Empty
                    title={reachable() ? s.title : s.offline}
                    text={reachable() ? s.text : s.offlineText}
                >
                    <button
                        type="button"
                        class="btn-primary"
                        onClick={reloadApp}
                    >
                        {sh.reload}
                    </button>
                    <Link class="btn-ghost" to={{ page: "discover" }}>
                        {s.home}
                    </Link>
                </Empty>
                <Show when={reachable()}>
                    <details>
                        <summary>{s.detail}</summary>
                        <pre>{detail()}</pre>
                    </details>
                </Show>
            </main>
        </Show>
    );
}
