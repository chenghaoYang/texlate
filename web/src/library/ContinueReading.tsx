// 继续阅读：最近在读的几篇。最近的一篇占大位置，按钮旁写明从哪里接着读。

import { createMemo, For, Show } from "solid-js";
import PaperFace from "../paper/PaperFace";
import MathText from "../text/MathText";
import { contextMenu } from "../ui/menu";
import Shelf from "../ui/Shelf";
import Title from "../ui/Title";
import type { Actions } from "./actions";
import { cardOf } from "./card";
import type { Desk } from "./desk";
import { stateOf, titleOf, type Entry } from "./entries";
import { placeOf, readPercent } from "./note";
import { groupOf, hueOf } from "./shelf";
import { s } from "./strings";
import { ago } from "./when";

const MOST = 7;

export default function ContinueReading(props: {
    desk: Desk;
    actions: Actions;
}) {
    const reading = createMemo(() =>
        props.desk
            .all()
            .filter((entry) => stateOf(entry) === "reading")
            .sort(
                (a, b) =>
                    (b.task.last_read_at ?? 0) - (a.task.last_read_at ?? 0),
            )
            .slice(0, MOST),
    );
    const menu = (entry: Entry) => (e: MouseEvent) =>
        contextMenu(() => props.actions.shortMenu([entry], e))(e);
    const when = (entry: Entry) =>
        entry.task.last_read_at ? ago(entry.task.last_read_at) : "";
    const group = (entry: Entry) => groupOf(entry.paper?.group_id)?.name;
    const thread = (entry: Entry) => (
        <span class="lib-thread" aria-hidden="true">
            <i style={{ width: `${readPercent(entry)}%` }} />
        </span>
    );
    return (
        <Show when={reading().length}>
            <Shelf title={s.resumeTitle} item="auto" class="lib-resume">
                <Show when={reading()[0]}>
                    {(entry) => (
                        <button
                            type="button"
                            class="lib-hero hued"
                            style={{
                                "--hue": hueOf(entry().paper?.group_id) ?? 255,
                            }}
                            onClick={() => props.actions.open(entry())}
                            onContextMenu={(e) => menu(entry())(e)}
                        >
                            <PaperFace paper={cardOf(entry())} />
                            <span class="lib-hero-text">
                                <small>{group(entry())}</small>
                                <strong>
                                    <Title text={titleOf(entry())} />
                                </strong>
                                {thread(entry())}
                                <span class="lib-hero-foot">
                                    <span>
                                        <MathText text={placeOf(entry())} />
                                    </span>
                                    <time>{when(entry())}</time>
                                    <b class="ui-pill solid">{s.resume}</b>
                                </span>
                            </span>
                        </button>
                    )}
                </Show>
                <For each={reading().slice(1)}>
                    {(entry) => (
                        <button
                            type="button"
                            class="lib-again"
                            onClick={() => props.actions.open(entry)}
                            onContextMenu={menu(entry)}
                        >
                            <PaperFace paper={cardOf(entry)} />
                            {thread(entry)}
                            <strong>
                                <Title text={titleOf(entry)} />
                            </strong>
                            <span title={when(entry)}>
                                <MathText text={placeOf(entry)} />
                            </span>
                        </button>
                    )}
                </For>
            </Shelf>
        </Show>
    );
}
