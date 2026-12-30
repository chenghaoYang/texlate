// 继续阅读：最近打开过、还没读完的几篇。最近的一篇占大位置，按钮旁写明从哪里接着读。

import { createMemo, For, Show } from "solid-js";
import PaperFace from "../paper/PaperFace";
import { warmUp } from "../prefetch";
import MathText from "../text/MathText";
import { contextMenu } from "../ui/menu";
import Shelf from "../ui/Shelf";
import Title from "../ui/Title";
import type { Actions } from "./actions";
import { cardOf } from "./card";
import type { Desk } from "./desk";
import { titleOf, type Entry } from "./entries";
import { placeOf, readPercent } from "./note";
import { groupOf, hueOf, states } from "./shelf";
import { s } from "./strings";
import { arrange } from "./view";
import { ago } from "./when";

const MOST = 7;

export default function ContinueReading(props: {
    desk: Desk;
    actions: Actions;
}) {
    const reading = createMemo(() => {
        const now = states();
        const open = props.desk.all().filter(({ id, paper }) => {
            const state = now.get(id);
            return (
                state === "reading" ||
                (state === "unread" && paper?.reading === "glanced")
            );
        });
        return arrange(open, "read").slice(0, MOST);
    });
    /** 论文库重新读取时每一项都是新的，按编号认才不会整排重画 */
    const others = createMemo(
        () =>
            new Map(
                reading()
                    .slice(1)
                    .map((entry) => [entry.id, entry]),
            ),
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
                            onPointerDown={(e) =>
                                warmUp(e, entry().task.task_id)
                            }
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
                <For each={[...others().keys()]}>
                    {(id) => (
                        <Show when={others().get(id)}>
                            {(entry) => (
                                <button
                                    type="button"
                                    class="lib-again"
                                    onPointerDown={(e) =>
                                        warmUp(e, entry().task.task_id)
                                    }
                                    onClick={() => props.actions.open(entry())}
                                    onContextMenu={(e) => menu(entry())(e)}
                                >
                                    <PaperFace paper={cardOf(entry())} />
                                    {thread(entry())}
                                    <strong>
                                        <Title text={titleOf(entry())} />
                                    </strong>
                                    <span title={when(entry())}>
                                        <MathText text={placeOf(entry())} />
                                    </span>
                                </button>
                            )}
                        </Show>
                    )}
                </For>
            </Shelf>
        </Show>
    );
}
