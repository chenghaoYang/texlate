// 论文条目上的动作键：库里的打开，正在译的去看进度，库外的翻译或存进稍后读。
// 按下之后换了字也一样宽，旁边的东西不挪位置。

import { Match, Show, Switch } from "solid-js";
import type { PaperCard } from "../api/client";
import {
    alphaxivOf,
    isSaved,
    onlyOnAlphaxiv,
    openPaper,
    readableTask,
    runningTask,
    toggleSaved,
    translatePaper,
} from "../explore/papers";
import { warmUp } from "../prefetch";
import { s } from "./strings";

export function OpenKey(props: { paper: PaperCard }) {
    return (
        <button
            type="button"
            class="ui-pill"
            onPointerDown={(e) => warmUp(e, readableTask(props.paper))}
            onClick={() => openPaper(props.paper)}
        >
            {s.open}
        </button>
    );
}

/** 存进稍后读，再按一次移出 */
export function SaveKey(props: { paper: PaperCard }) {
    return (
        <button
            type="button"
            class="ui-pill"
            classList={{ on: isSaved(props.paper) }}
            aria-pressed={isSaved(props.paper)}
            onClick={() => void toggleSaved(props.paper)}
        >
            {isSaved(props.paper) ? s.saved : s.saveBrief}
        </button>
    );
}

/** 翻译；正在译时写着进度 */
function TranslateKey(props: { paper: PaperCard }) {
    return (
        <button
            type="button"
            class="ui-pill"
            onClick={() => translatePaper(props.paper)}
        >
            <Show when={runningTask(props.paper)} fallback={s.translate}>
                {(task) => s.translating(Math.round(task().progress ?? 0))}
            </Show>
        </button>
    );
}

/** 只在 alphaXiv 发布的，去那里看 */
function SiteKey(props: { paper: PaperCard }) {
    return (
        <a
            class="ui-pill"
            href={alphaxivOf(props.paper)}
            target="_blank"
            rel="noreferrer"
            title={s.site}
        >
            {s.siteBrief}
        </a>
    );
}

/** 能做的都列出来 */
export default function PaperKeys(props: { paper: PaperCard }) {
    return (
        <Switch
            fallback={
                <>
                    <TranslateKey paper={props.paper} />
                    <SaveKey paper={props.paper} />
                </>
            }
        >
            <Match when={readableTask(props.paper)}>
                <OpenKey paper={props.paper} />
            </Match>
            <Match when={onlyOnAlphaxiv(props.paper)}>
                <SiteKey paper={props.paper} />
            </Match>
            <Match when={runningTask(props.paper)}>
                <TranslateKey paper={props.paper} />
            </Match>
        </Switch>
    );
}
