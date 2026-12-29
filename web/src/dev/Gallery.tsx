// 组件陈列页 —— 仅开发环境：#/gallery 看全部，#/gallery/blocks 只看一组。
// 改公共件或内容块时在这里核对各种状态，不进入构建产物。

import { createSignal, For, Show, type JSX } from "solid-js";
import ask from "../../fixtures/explore/ask.json";
import type { Art, AskThread, PaperCard } from "../api/client";
import PaperArt from "../art/PaperArt";
import { BlockList } from "../blocks/BlockView";
import Icon, { type IconName } from "../components/Icon";
import Segmented from "../components/Segmented";
import { GLYPHS } from "../components/glyphs";
import PaperFace from "../paper/PaperFace";
import PaperLockup from "../paper/PaperLockup";
import PageHeader from "../ui/PageHeader";
import Popover from "../ui/Popover";
import Sheet from "../ui/Sheet";
import Shelf from "../ui/Shelf";
import { Empty, Slider, Switch } from "../ui/controls";
import { MenuHost, showMenu } from "../ui/menu";

const thread = ask as unknown as AskThread;
const papers = Object.values(thread.papers) as PaperCard[];
const MOTIFS: Art["motif"][] = [
    "field",
    "orbit",
    "lattice",
    "wave",
    "strata",
    "bloom",
    "circuit",
    "terrain",
];
const HUES = [255, 45, 165, 85, 350, 145, 295, 25];

function Section(props: { id: string; title: string; children: JSX.Element }) {
    const only = location.hash.split("/")[2];
    return (
        <Show when={!only || only === props.id}>
            <section id={props.id} style={{ margin: "0 0 56px" }}>
                <h2 class="ui-title" style={{ margin: "0 0 16px" }}>
                    {props.title}
                </h2>
                {props.children}
            </section>
        </Show>
    );
}

const row = {
    display: "flex",
    "flex-wrap": "wrap",
    gap: "14px",
    "align-items": "center",
} as const;

export default function Gallery() {
    const [on, setOn] = createSignal(true);
    const [size, setSize] = createSignal(17);
    const [view, setView] = createSignal("a");
    const [sheet, setSheet] = createSignal<"page" | "card" | "panel">();
    const [pop, setPop] = createSignal(false);
    let origin: HTMLElement | undefined;
    let anchor!: HTMLButtonElement;
    const menu = (e: MouseEvent) =>
        showMenu(e, [
            { label: "打开", icon: "bookOpen", keys: "⌘O", run: () => {} },
            { label: "速览", icon: "eye", keys: "空格", run: () => {} },
            "-",
            {
                group: "移到分组",
                items: [
                    { label: "高效推理", checked: true, run: () => {} },
                    { label: "视频理解", run: () => {} },
                ],
            },
            "-",
            { label: "移到废纸篓", icon: "trash", danger: true, run: () => {} },
        ]);

    return (
        <main class="page headed" style={{ height: "100%" }}>
            <PageHeader
                title="组件陈列"
                over="仅开发环境"
                note="改公共件或内容块时在这里核对各种状态。"
                tools={
                    <span class="ui-tools">
                        <button type="button" class="ui-icon" title="搜索">
                            <Icon name="search" size={17} />
                        </button>
                        <button
                            type="button"
                            class="ui-icon"
                            title="更多"
                            onClick={menu}
                        >
                            <Icon name="moreHorizontal" size={17} />
                        </button>
                    </span>
                }
            />
            <Section id="type" title="文字层级">
                <p class="ui-display">把算力花在刀刃上 Display</p>
                <p class="ui-large">稀疏监督还是全量蒸馏 Large</p>
                <p class="ui-title">长上下文的三条路线 Title</p>
                <p class="ui-headline">为什么验证器能挑出正确答案 Headline</p>
                <p class="ui-note">
                    说明文字：在 MATH 上，按难度分配算力比统一采样省 4
                    倍计算量。
                </p>
            </Section>
            <Section id="controls" title="控件">
                <div style={row}>
                    <button type="button" class="ui-pill">
                        阅读
                    </button>
                    <button type="button" class="ui-pill on">
                        <Icon name="bookmark" weight="fill" size={13} />
                        已保存
                    </button>
                    <button type="button" class="ui-pill solid lg">
                        翻译并收入论文库
                    </button>
                    <button type="button" class="ui-pill lg" disabled>
                        不可用
                    </button>
                    <button type="button" class="ui-link">
                        查看全部
                    </button>
                    <button type="button" class="btn-primary">
                        主按钮
                    </button>
                    <button type="button" class="btn-ghost">
                        次按钮
                    </button>
                    <Segmented
                        options={[
                            { value: "a", label: "列表" },
                            { value: "b", label: "封面" },
                            { value: "c", label: "表格" },
                        ]}
                        value={view()}
                        onChange={setView}
                    />
                </div>
                <div style={{ width: "320px", "margin-top": "16px" }}>
                    <Switch
                        label="每天自动编辑"
                        note="由本机 Claude 撰写"
                        checked={on()}
                        onChange={setOn}
                    />
                    <Slider
                        label="字号"
                        min={13}
                        max={24}
                        step={1}
                        value={size()}
                        text={`${size()} px`}
                        initial={17}
                        onInput={setSize}
                    />
                </div>
            </Section>
            <Section id="overlays" title="面板与菜单">
                <div style={row} onContextMenu={menu}>
                    <For each={["page", "card", "panel"] as const}>
                        {(kind) => (
                            <button
                                type="button"
                                class="ui-pill lg"
                                onClick={(e) => {
                                    origin = e.currentTarget;
                                    setSheet(kind);
                                }}
                            >
                                面板 {kind}
                            </button>
                        )}
                    </For>
                    <button
                        ref={(el) => (anchor = el)}
                        type="button"
                        class="ui-pill lg"
                        onClick={() => setPop(true)}
                    >
                        浮层
                    </button>
                    <button type="button" class="ui-pill lg" onClick={menu}>
                        菜单
                    </button>
                </div>
                <Sheet
                    open={!!sheet()}
                    onClose={() => setSheet(undefined)}
                    origin={() => origin}
                    size={sheet()}
                    label="示例面板"
                >
                    <div style={{ padding: "40px" }}>
                        <h1 class="ui-large">示例面板</h1>
                        <p class="ui-note">下拉、按 Esc 或点外部关闭。</p>
                    </div>
                </Sheet>
                <Popover
                    open={pop()}
                    onClose={() => setPop(false)}
                    anchor={() => anchor}
                    label="示例浮层"
                >
                    <p class="ui-note">贴着触发元素，放不下时翻到另一侧。</p>
                </Popover>
            </Section>
            <Section id="papers" title="论文条目">
                <div style={{ width: "420px" }}>
                    <For each={papers.slice(0, 3)}>
                        {(paper, i) => (
                            <PaperLockup paper={paper} rank={i() + 1} />
                        )}
                    </For>
                </div>
                <Shelf
                    title="书架"
                    note="横向滑动"
                    item="150px"
                    onAll={() => {}}
                >
                    <For each={[...papers, ...papers]}>
                        {(paper) => <PaperFace paper={paper} />}
                    </For>
                </Shelf>
            </Section>
            <Section id="art" title="封面图案">
                <div
                    style={{
                        display: "grid",
                        "grid-template-columns": "repeat(4, 1fr)",
                        gap: "16px",
                    }}
                >
                    <For each={MOTIFS}>
                        {(motif, i) => (
                            <figure style={{ margin: "0" }}>
                                <div
                                    style={{
                                        "aspect-ratio": "4 / 3",
                                        "border-radius": "17px",
                                        overflow: "hidden",
                                        background: "var(--fill-3)",
                                    }}
                                >
                                    <PaperArt
                                        art={{ motif, hue: HUES[i()], seed: 7 }}
                                    />
                                </div>
                                <figcaption class="ui-note">{motif}</figcaption>
                            </figure>
                        )}
                    </For>
                </div>
            </Section>
            <Section id="blocks" title="内容块">
                <BlockList
                    blocks={thread.turns[0].blocks}
                    context={{ papers: thread.papers }}
                />
            </Section>
            <Section id="empty" title="空状态">
                <Empty
                    title="还没有提问"
                    text="选几篇论文，或直接问整个论文库。"
                >
                    <button type="button" class="ui-pill solid lg">
                        新提问
                    </button>
                </Empty>
            </Section>
            <Section id="icons" title="图标">
                <div style={row}>
                    <For each={Object.keys(GLYPHS) as IconName[]}>
                        {(name) => (
                            <span
                                title={name}
                                style={{ display: "flex", gap: "6px" }}
                            >
                                <Icon name={name} size={20} />
                                <Icon name={name} size={20} weight="fill" />
                            </span>
                        )}
                    </For>
                </div>
            </Section>
            <MenuHost />
        </main>
    );
}
