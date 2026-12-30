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
import { reasons, type About, type Backed, type Doubt } from "./backing";
import CiteChip from "./Cite";
import { soleOf, useBlocks } from "./context";
import { createDock } from "./dock";
import { createEntrance, type Focus } from "./focus";
import Heading from "./Heading";
import PaperName from "./PaperName";
import { Inline } from "./Rich";
import { DockScope } from "./Source";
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

/** 图下的一行：条件与出处。各处只写了页码的，这里写明是哪一篇 */
export function Notes(props: Origin) {
    const blocks = useBlocks();
    const sole = () => soleOf(blocks());
    const cited = () => [props.cite ?? []].flat().length > 0;
    const paper = () => (cited() ? undefined : sole());
    return (
        <Show when={props.note || cited() || paper()}>
            <figcaption class="bk-note">
                <Inline
                    text={props.note ?? ""}
                    cite={props.cite}
                    about={props.about}
                    named={!!sole() || undefined}
                />
                <Show when={paper()}>
                    {(paper) => (
                        <>
                            {" "}
                            <span class="bk-from">
                                {s.from("")}
                                <PaperName paper={paper()} />
                            </span>
                        </>
                    )}
                </Show>
            </figcaption>
        </Show>
    );
}

/** 写得太多、只留了前面几项的，说明还有几项 */
export const Omitted = (props: { count: number }) => (
    <Show when={props.count}>
        <p class="bk-note">{s.omitted(props.count)}</p>
    </Show>
);

/** 图表里的一个数；没找到出处的画虚下划线 */
export function Value(props: {
    doubt: Doubt | undefined;
    children: JSX.Element;
}) {
    const missing = () => props.doubt === "missing";
    return (
        <span
            classList={{ "bk-missing": missing() }}
            title={missing() ? s.missing : undefined}
        >
            {props.children}
        </span>
    );
}

const DOUBTS = ["mismatch", "missing"] as const;

/** 数字旁边的记号是什么意思；没有用到的不说。复制成图片时，读者靠它才看得懂 */
export function Key(props: { doubts: readonly (Doubt | undefined)[] }) {
    const used = () => DOUBTS.filter((doubt) => props.doubts.includes(doubt));
    return (
        <Show when={used().length}>
            <p class="bk-note bk-key">
                <For each={used()}>
                    {(doubt) => (
                        <span>
                            <i class={`bk-${doubt}`}>{s.marks[doubt]}</i>{" "}
                            {s[doubt]}
                        </span>
                    )}
                </For>
            </p>
        </Show>
    );
}

/** 数据表里一行的出处；对不上的直接写明 */
function RowOrigin(props: { cite: Cite | null; beside: readonly string[] }) {
    const off = (cite: Cite) => reasons({ cites: [cite], about: "number" });
    return (
        <Show when={props.cite} fallback={s.missing}>
            {(cite) => (
                <>
                    <CiteChip
                        cite={cite()}
                        about="number"
                        beside={props.beside}
                        tight
                    />
                    {off(cite()) && ` ${off(cite())}`}
                </>
            )}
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
                        <Show when={data().sources}>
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
                                <Show when={data().sources}>
                                    {(sources) => (
                                        <td>
                                            <RowOrigin
                                                cite={sources()[y()]}
                                                beside={row}
                                            />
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
    /** 还有几项没有画出来 */
    omitted?: number;
    /** 图上的数字各有什么疑问 */
    doubts?: readonly (Doubt | undefined)[];
    focus: Focus;
    /** 各点的出处，次序和 focus 的序号一致；停在有出处的一点上，图下面给出原文 */
    sources?: readonly (Backed | undefined)[];
    onKey(e: KeyboardEvent): void;
    children: JSX.Element;
}

export default function Chart(props: ChartProps) {
    const [listed, setListed] = createSignal(false);
    const id = createUniqueId();
    const blocks = useBlocks();
    let root!: HTMLElement;
    let plot!: HTMLDivElement;
    let pressed = false;
    const dock = createDock({
        figure: () => root,
        plot: () => plot,
        focus: () => props.focus,
        sources: () => props.sources ?? [],
    });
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
                    ref={(el) => (plot = el)}
                    class="bk-plot"
                    role="application"
                    aria-roledescription={s.chartRole}
                    aria-labelledby={id}
                    aria-describedby={dock.shown() ? dock.id : undefined}
                    tabindex="0"
                    onKeyDown={(e) => {
                        dock.key(e);
                        props.onKey(e);
                        if (e.key === "Enter" && !e.defaultPrevented) pick();
                    }}
                    onClick={pick}
                    onPointerMove={dock.move}
                    onPointerLeave={dock.leave}
                    onBlur={(e) => {
                        dock.blur(e);
                        // 去点读数里的出处时图会失去焦点，正在看的点要留着
                        if (!pressed) props.focus.clear();
                    }}
                >
                    <DockScope value={true}>{props.children}</DockScope>
                </div>
                {dock.card()}
            </Show>
            <Omitted count={props.omitted ?? 0} />
            <Notes note={props.note} cite={props.cite} about={props.about} />
            <Show when={!listed()}>
                <Key doubts={props.doubts ?? []} />
            </Show>
        </figure>
    );
}
