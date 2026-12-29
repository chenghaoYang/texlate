// 图的共用外框：结论作标题，下一行是固定位置的读数，再下面是图，末尾是注释与出处。
// 切换数据表、右键复制和键盘走点都在这里，各种图只管画图形。

import { createSignal, createUniqueId, For, Show, type JSX } from "solid-js";
import type { Cite } from "../api/client";
import Icon, { type IconName } from "../components/Icon";
import Title from "../ui/Title";
import { contextMenu } from "../ui/menu";
import { copyImage, copyTable, type DataTable } from "./capture";
import CiteChip from "./Cite";
import { createEntrance } from "./focus";
import { Inline } from "./Rich";
import { s } from "./strings";

/** 指到一点时的读数：数值领头，随后是它是谁、和谁相差多少 */
export interface Readout {
    value: string;
    name: string;
    note?: string;
    cite?: Cite | null;
}

export function Notes(props: { note?: string; cite?: Cite | null }) {
    return (
        <Show when={props.note || props.cite?.found}>
            <figcaption class="bk-note">
                <Show when={props.note}>
                    <Inline text={props.note!} />
                </Show>
                <Show when={props.cite}>
                    {(cite) => <CiteChip cite={cite()} />}
                </Show>
            </figcaption>
        </Show>
    );
}

export function DataView(props: { data: DataTable; label: string }) {
    return (
        <div
            class="bk-data"
            tabindex="0"
            role="region"
            aria-label={props.label}
        >
            <table>
                <thead>
                    <tr>
                        <For each={props.data.columns}>
                            {(name) => <th scope="col">{name}</th>}
                        </For>
                    </tr>
                </thead>
                <tbody>
                    <For each={props.data.rows}>
                        {(row) => (
                            <tr>
                                <For each={row}>
                                    {(text, i) =>
                                        i() ? (
                                            <td>{text}</td>
                                        ) : (
                                            <th scope="row">{text}</th>
                                        )
                                    }
                                </For>
                            </tr>
                        )}
                    </For>
                </tbody>
            </table>
        </div>
    );
}

export default function Chart(props: {
    kind: string;
    title: string;
    icon?: IconName;
    /** 没有指到任何一点时的说明：单位、方向与坐标；为空表示读数另有去处 */
    rest: string | null;
    readout: Readout | undefined;
    data: DataTable;
    note?: string;
    cite?: Cite | null;
    onKey?(e: KeyboardEvent): void;
    onLeave?(): void;
    onBlur?(): void;
    children: JSX.Element;
    /** 图形下方、注释之前的内容，如滑杆 */
    after?: JSX.Element;
}) {
    const [listed, setListed] = createSignal(false);
    const id = createUniqueId();
    let root!: HTMLElement;
    let pressed = false;
    const phase = createEntrance(() => root);
    const menu = contextMenu(() => [
        {
            label: s.copyImage,
            icon: "image",
            run: () => void copyImage(root),
        },
        {
            label: s.copyData,
            icon: "copy",
            run: () => void copyTable(props.data),
        },
        "-",
        {
            label: listed() ? s.chart : s.table,
            icon: listed() ? (props.icon ?? "chartBar") : "table",
            run: () => setListed((on) => !on),
        },
    ]);
    return (
        <figure
            ref={(el) => (root = el)}
            class={`bk-chart bk-${props.kind}`}
            data-phase={phase() || undefined}
            aria-labelledby={id}
            onContextMenu={menu}
            onPointerDown={() => {
                pressed = true;
                setTimeout(() => (pressed = false));
            }}
        >
            <header class="bk-chart-head">
                <h3 id={id} class="ui-headline">
                    <Title text={props.title} />
                </h3>
                <button
                    type="button"
                    class="ui-icon bk-swap"
                    data-no-copy
                    aria-pressed={listed()}
                    title={listed() ? s.chart : s.table}
                    onClick={() => setListed((on) => !on)}
                >
                    <Icon name="table" size={15} />
                </button>
            </header>
            <Show
                when={!listed()}
                fallback={<DataView data={props.data} label={props.title} />}
            >
                <Show when={props.rest !== null}>
                    <p class="bk-read" aria-live="polite">
                        <Show when={props.readout} fallback={props.rest}>
                            {(now) => (
                                <>
                                    <b>{now().value}</b>{" "}
                                    <span>{now().name}</span>
                                    <Show when={now().note}>
                                        <i>{now().note}</i>
                                    </Show>
                                    <Show when={now().cite}>
                                        {(cite) => <CiteChip cite={cite()} />}
                                    </Show>
                                </>
                            )}
                        </Show>
                    </p>
                </Show>
                <div
                    class="bk-plot"
                    role="application"
                    aria-roledescription={s.chartRole}
                    aria-labelledby={id}
                    tabindex="0"
                    onKeyDown={(e) => props.onKey?.(e)}
                    onPointerLeave={() => props.onLeave?.()}
                    // 去点读数里的出处时图会失去焦点，正在看的点要留着
                    onBlur={() => pressed || props.onBlur?.()}
                >
                    {props.children}
                </div>
                {props.after}
            </Show>
            <Notes note={props.note} cite={props.cite} />
        </figure>
    );
}
