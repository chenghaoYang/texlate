// 没有译好时最该做的那件事：接着译、换排版引擎、改用网页版，或者先把密钥补上。
// 原因与办法都由 library/progress 判断，论文库和这里说同样的话。

import { Match, Show, Switch } from "solid-js";
import { troubleOf } from "../../library/progress";
import { remedyOf } from "../../library/runs";
import { navigate } from "../../router";
import { settingsStore } from "../../stores/settings";
import type { ReaderStore } from "../state/readerStore";
import { followRun } from "../state/terminalActions";
import { s } from "./strings";

/** 为什么没有译好；一切正常时没有 */
export function troubleText(store: ReaderStore): string | undefined {
    const task = store.task();
    if (store.mocked()) return s.mocked;
    return task ? troubleOf(task)?.text : undefined;
}

export default function Remedy(props: { store: ReaderStore; class: string }) {
    const task = () => props.store.task();
    const retry = () => props.store.retry;
    const what = () => {
        const now = task();
        if (props.store.mocked()) return "key";
        return (now && troubleOf(now)?.remedy) ?? "none";
    };
    /** 换引擎、改用网页版，与论文库里同一个按钮 */
    const other = () => {
        const now = task();
        if (!now || !["engine", "html"].includes(what())) return undefined;
        return remedyOf(now, (taskId) => followRun(now.task_id, taskId));
    };
    const again = () => {
        if (retry().retrying()) return s.sending;
        return /^(cancelled|interrupted|needs_auth)$/.test(task()?.status ?? "")
            ? s.resume
            : s.retry;
    };
    return (
        <>
            <Switch>
                <Match when={other()}>
                    {(fix) => (
                        <button
                            type="button"
                            class={props.class}
                            onClick={(e) => fix().run(e.currentTarget)}
                        >
                            {fix().label}
                        </button>
                    )}
                </Match>
                {/* 多人部署时没有设置页可进，密钥就地填，只用这一次 */}
                <Match when={what() === "key" && settingsStore.serverMode()}>
                    <input
                        type="password"
                        class="rd-key"
                        placeholder={s.key}
                        aria-label={s.key}
                        autocomplete="off"
                        value={retry().authKey()}
                        disabled={retry().retrying()}
                        onInput={(e) =>
                            retry().setAuthKey(e.currentTarget.value)
                        }
                    />
                </Match>
                <Match when={what() === "key"}>
                    <button
                        type="button"
                        class={props.class}
                        onClick={() => navigate({ page: "settings" })}
                    >
                        {s.toSettings}
                    </button>
                </Match>
            </Switch>
            <Show when={["key", "retry"].includes(what())}>
                <button
                    type="button"
                    class={what() === "key" ? "btn-ghost" : props.class}
                    disabled={retry().retrying()}
                    onClick={() => void retry().run()}
                >
                    {again()}
                </button>
            </Show>
            <Show when={retry().retryError()}>
                {(error) => (
                    <p class="rd-failure" role="alert">
                        {error().message}
                    </p>
                )}
            </Show>
        </>
    );
}
