// 图的共用外框：结论作标题，下一行是固定位置的读数，再下面是图，末尾是注释与出处。
// 切换数据表、右键复制和键盘走点都在这里，各种图只管画图形。

import {
    createMemo,
    createSignal,
    createUniqueId,
    For,
    Show,
    type JSX,
} from "solid-js";
import type { Cite } from "../api/client";
import Icon, { type IconName } from "../components/Icon";
import { contextMenu, type MenuEntry } from "../ui/menu";
import { copyImage, copyTable } from "./capture";
import CiteChip, { type About } from "./Cite";
import { useBlocks } from "./context";
import { createEntrance } from "./focus";
import Heading from "./Heading";
import { Inline } from "./Rich";
import { s } from "./strings";
import type { DataTable } from "./tables";

/** 指到一点时的读数：数值领头，随后是它是谁、和谁相差多少 */
export interface Readout {
    value: string;
    name: string;
    note?: string;
    cite?: Cite | null;
}

interface Origin {
    note?: string;
    cite?: Cite | readonly Cite[] | null;
    about?: About;
}

/** 图下的一行：条件与出处 */
export function Notes(props: Origin) {
    const cited = () => [props.cite ?? []].flat().some((cite) => cite.found);
    return (
        <Show when={props.note || cited()}>
            <figcaption class="bk-note">
                <Inline
                    text={props.note ?? ""}
                    cite={props.cite}
                    about={props.about}
                />
            </figcaption>
        </Show>
    );
}

export function DataView(props: { data: DataTable; label: string }) {
    const data = createMemo(() => props.data);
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
                        <For each={data().columns}>
                            {(name) => <th scope="col">{name}</th>}
                        </For>
                        <Show when={data().cites}>
                            <th scope="col">{s.source}</th>
                        </Show>
                    </tr>
                </thead>
                <tbody>
                    <For each={data().rows}>
                        {(row, y) => (
                            <tr>
                                <th scope="row">{row[0]}</th>
                                <For each={row.slice(1)}>
                                    {(text) => <td>{text}</td>}
                                </For>
                                <Show when={data().cites}>
                                    {(cites) => (
                                        <td>
                                            <Show
                                                when={cites()[y()]?.found}
                                                fallback={s.missing}
                                            >
                                                <CiteChip
                                                    cite={cites()[y()]!}
                                                    about="number"
                                                    beside={row}
                                                    tight
                                                />
                                            </Show>
                                        </td>
                                    )}
                                </Show>
                            </tr>
                        )}
                    </For>
                </tbody>
            </table>
        </div>
    );
}

interface ChartProps extends Origin {
    kind: string;
    title: string;
    icon?: IconName;
    /** 没有指到任何一点时的说明：单位、方向与图例；null 表示不留这一行 */
    rest: JSX.Element | null;
    readout: Readout | undefined;
    data: DataTable;
    onKey?(e: KeyboardEvent): void;
    onLeave?(): void;
    onBlur?(): void;
    children: JSX.Element;
}

export default function Chart(props: ChartProps) {
    const [listed, setListed] = createSignal(false);
    const id = createUniqueId();
    const blocks = useBlocks();
    let root!: HTMLElement;
    let pressed = false;
    const pick = () => {
        const now = props.readout;
        if (!now) return;
        const { name, value } = now;
        blocks().onPick?.({ title: props.title, name, value });
    };
    const phase = createEntrance(() => root);
    const actions = (): MenuEntry[] => [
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
    ];
    return (
        <figure
            ref={(el) => (root = el)}
            class={`bk-chart bk-${props.kind}`}
            data-phase={phase() || undefined}
            aria-labelledby={id}
            onContextMenu={(e) => contextMenu(actions)(e)}
            onPointerDown={() => {
                pressed = true;
                setTimeout(() => (pressed = false));
            }}
        >
            <header class="bk-chart-head">
                <Heading id={id} text={props.title} />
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
                    <p class="bk-read">
                        {/* 只念读数；移开后回到的那句说明不必再念一遍 */}
                        <span class="bk-reading" aria-live="polite">
                            <Show when={props.readout}>
                                {(now) => (
                                    <>
                                        <b>{now().value}</b>{" "}
                                        <span>{now().name}</span>
                                        <Show when={now().note}>
                                            <i>{now().note}</i>
                                        </Show>
                                        <Show when={now().cite}>
                                            {(cite) => (
                                                <CiteChip
                                                    cite={cite()}
                                                    about="number"
                                                    named
                                                />
                                            )}
                                        </Show>
                                    </>
                                )}
                            </Show>
                        </span>
                        <Show when={!props.readout}>{props.rest}</Show>
                    </p>
                </Show>
                <div
                    class="bk-plot"
                    role="application"
                    aria-roledescription={s.chartRole}
                    aria-labelledby={id}
                    tabindex="0"
                    onKeyDown={(e) => {
                        props.onKey?.(e);
                        if (e.key === "Enter" && !e.defaultPrevented) pick();
                    }}
                    onClick={pick}
                    onPointerLeave={() => props.onLeave?.()}
                    // 去点读数里的出处时图会失去焦点，正在看的点要留着
                    onBlur={() => pressed || props.onBlur?.()}
                >
                    {props.children}
                </div>
            </Show>
            <Notes note={props.note} cite={props.cite} about={props.about} />
        </figure>
    );
}
