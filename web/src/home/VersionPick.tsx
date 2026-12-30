// 作者在 arXiv 上改过几版的论文，选译哪一版；平时译最新的。只有一版，或没问到有几版时不出现。

import {
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    Show,
} from "solid-js";
import { api } from "../api/client";
import { arxivVersion, canonStrip } from "../arxivId";
import Icon from "../components/Icon";
import { s as lib } from "../library/strings";
import { showMenu, type MenuEntry } from "../ui/menu";
import { committed, setVersion, type Item } from "./stage";
import { s } from "./strings";

/** 0 是不指定，译最新的 */
const nameOf = (version: number): string =>
    version ? lib.version(version) : s.latest;

export default function VersionPick(props: { item: Item }) {
    const [latest, setLatest] = createSignal(0);
    /** 只译文件时用不着 arXiv 上的版本 */
    const id = createMemo(() =>
        props.item.own ? "" : (props.item.arxivId ?? ""),
    );
    const base = createMemo(() => canonStrip(id()).base);
    const chosen = () => arxivVersion(id());

    createEffect(() => {
        const paper = base();
        setLatest(0);
        if (!paper) return;
        const asking = new AbortController();
        onCleanup(() => asking.abort());
        api.arxivVersions(paper, asking.signal).then(
            (answer) => {
                if (!asking.signal.aborted) setLatest(answer.latest ?? 0);
            },
            // 问不到就译最新的，不必打扰
            () => {},
        );
    });

    const choices = (): MenuEntry[] => {
        const choice = (version: number) => ({
            label: nameOf(version),
            checked: chosen() === version,
            run: () => setVersion(props.item.id, version),
        });
        const all = Array.from({ length: latest() }, (_, at) => latest() - at);
        return [choice(0), "-", ...all.map(choice)];
    };
    return (
        <Show when={latest() > 1}>
            <button
                type="button"
                class="home-version"
                title={s.whichVersion}
                aria-label={s.whichVersion + lib.of + nameOf(chosen())}
                aria-haspopup="menu"
                disabled={committed()}
                onClick={(e) => showMenu(e.currentTarget, choices())}
            >
                {nameOf(chosen())}
                <Icon name="chevronDown" size={10} weight="bold" />
            </button>
        </Show>
    );
}
