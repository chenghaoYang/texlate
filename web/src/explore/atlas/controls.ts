// 地图本身的命令：快捷键、命令面板、快捷键帮助与右键菜单都从这里取。
// 对选中的论文能做什么在 actions.ts。

import { createMemo, onCleanup, onMount } from "solid-js";
import { a } from "../../library/strings";
import {
    provideCommands,
    type Command,
    type CommandSet,
    type KeyHint,
} from "../../ui/commands";
import { composing, overlayOpen } from "../../ui/keys";
import type { MenuEntry } from "../../ui/menu";
import type { Step, StepKey } from "../papers";
import {
    commandsFor,
    gapCommands,
    isleCommands,
    menuOf,
    type Around,
} from "./actions";
import type { MapHandle } from "./AtlasMap";
import type { Paper } from "./chart";
import type { Lens } from "./lenses";
import type { Choice, Model } from "./model";
import { s } from "./strings";
import type { Target } from "./tags";

export const LENSES: readonly Lens[] = ["meaning", "time", "citation"];

/** 页面交给这里的几样东西 */
export interface Deck {
    model: Model;
    /** 地图还没就绪或正在看列表时为空 */
    map(): MapHandle | undefined;
    /** 现在看的是列表 */
    listed(): boolean;
    /** 画不出地图，只有列表 */
    flat(): boolean;
    /** 地图与列表互换 */
    turn(): void;
    /** 光标进搜索框 */
    find(): void;
    /** 选中一样东西并让它进入视野 */
    go(choice: Choice): void;
    /** 沿一个方向走到下一篇 */
    step(dx: number, dy: number): Paper | undefined;
    /** 退回一步 */
    back(): void;
    /** 键盘唤出的菜单贴着它弹出 */
    anchor(): Element;
    /** 速览从选中那篇的首页图展开 */
    origin(): Element | null;
}

const ARROWS: Record<StepKey, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
};

/** 不是命令的按键，以及选中论文以后才有的那几个 */
const HINTS: KeyHint[] = [
    { keys: ["↑", "↓", "←", "→"], label: s.keys.walk },
    { keys: [s.keys.shiftArrows], label: s.keys.gather },
    { keys: [s.keys.shiftClick, s.keys.metaClick], label: s.keys.toggle },
    { keys: [s.keys.shiftDrag], label: s.keys.lasso },
    { keys: [s.keys.doubleClick], label: s.keys.dive },
    { keys: ["↩"], label: a.open },
    { keys: ["␣"], label: a.peek },
    { keys: ["S"], label: s.save },
    { keys: ["G"], label: a.moveTo },
    { keys: ["⎋"], label: s.keys.back },
];

/** 须在组件内调用 */
export function takeControls(deck: Deck): {
    /** 右键点在什么上 */
    menuFor(target: Target | undefined, e: MouseEvent): MenuEntry[];
    /** 信息栏里的「更多」 */
    menuOn(papers: readonly Paper[], at: Element): MenuEntry[];
} {
    const { model } = deck;

    /** 速览开着时按方向键，地图上也走到那一篇 */
    const stroll: Step = (key) => {
        const next = deck.step(...ARROWS[key]);
        if (!next) return undefined;
        model.choose([next]);
        return { paper: next.card, origin: deck.origin() };
    };
    const around = (at: Around["at"]): Around => ({
        at,
        origin: deck.origin,
        stroll,
    });

    const lenses = (): Command[] =>
        LENSES.map((lens, i) => ({
            id: `atlas-${lens}`,
            label: s.by[lens],
            keys: String(i + 1),
            checked: model.lens() === lens,
            disabled: deck.listed(),
            run: () => model.setLens(lens),
        }));
    const whole = (): Command => ({
        id: "atlas-whole",
        label: s.whole,
        icon: "frame",
        keys: "⌘0",
        also: ["0"],
        disabled: deck.listed(),
        run: () => deck.map()?.home(),
    });
    provideCommands(() => ({
        hints: HINTS,
        commands: [
            {
                id: "atlas-find",
                label: s.search,
                icon: "search",
                keys: "⌘F",
                also: ["/"],
                menu: "edit",
                run: () => deck.find(),
            },
            whole(),
            {
                id: "atlas-in",
                label: s.zoomIn,
                icon: "zoomIn",
                keys: "⌘+",
                also: ["+"],
                rare: true,
                holds: true,
                disabled: deck.listed(),
                run: () => deck.map()?.zoom(1.6),
            },
            {
                id: "atlas-out",
                label: s.zoomOut,
                icon: "zoomOut",
                keys: "⌘-",
                also: ["-"],
                rare: true,
                holds: true,
                disabled: deck.listed(),
                run: () => deck.map()?.zoom(1 / 1.6),
            },
            ...lenses(),
            {
                id: "atlas-list",
                label: deck.listed() ? s.map : s.list,
                icon: deck.listed() ? "map" : "list",
                keys: "L",
                disabled: deck.flat(),
                run: () => deck.turn(),
            },
        ],
    }));
    // 后登记的先响应，选中的东西因此排在地图本身的命令之前
    const chosen = createMemo((): CommandSet => {
        const choice = model.choice();
        if (choice?.kind === "isle")
            return {
                subject: choice.isle.name,
                commands: isleCommands(choice.isle, model),
            };
        if (choice?.kind === "gap")
            return {
                subject: choice.gap.title,
                commands: gapCommands(choice.gap),
            };
        const papers = model.chosen();
        if (!papers.length) return { commands: [] };
        return {
            subject:
                papers.length > 1 ? a.picked(papers.length) : papers[0].title,
            papers: papers.map(({ key }) => key),
            commands: commandsFor(papers, around(deck.anchor)).flat(),
        };
    });
    provideCommands(chosen);

    const onKey = (e: KeyboardEvent) => {
        if (e.defaultPrevented || composing(e) || overlayOpen()) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const target = e.target as HTMLElement;
        if (target.closest("input, textarea, [role=radiogroup]")) return;
        if (e.key in ARROWS) {
            const next = deck.step(...ARROWS[e.key as StepKey]);
            if (next && e.shiftKey && model.chosen().length) model.toggle(next);
            else if (next) model.choose([next]);
        } else if (e.key === "Escape") deck.back();
        else return;
        e.preventDefault();
    };
    onMount(() => {
        window.addEventListener("keydown", onKey);
        onCleanup(() => window.removeEventListener("keydown", onKey));
    });

    return {
        menuFor(target, e) {
            if (target && "paper" in target) {
                const { paper } = target;
                const chosen = model.chosen();
                const inside = chosen.includes(paper);
                const papers = inside ? chosen : [paper];
                const parts = commandsFor(
                    papers,
                    around(() => e),
                );
                // 只选中它自己时，谈不上加入或移出
                if (!inside || chosen.length > 1)
                    parts.push([
                        {
                            id: "atlas-pick",
                            label: inside ? s.dropOne : s.addOne,
                            icon: inside ? "minus" : "plus",
                            run: () => model.toggle(paper),
                        },
                    ]);
                return menuOf(parts);
            }
            if (target && "isle" in target) {
                const { isle } = target;
                const closer: Command = {
                    id: "atlas-closer",
                    label: s.closer,
                    icon: "zoomIn",
                    run: () => deck.go({ kind: "isle", isle }),
                };
                return menuOf([[closer, ...isleCommands(isle, model)]]);
            }
            if (target && "gap" in target)
                return menuOf([gapCommands(target.gap)]);
            return [whole(), { group: s.lens, items: lenses() }];
        },
        menuOn: (papers, at) =>
            menuOf(
                commandsFor(
                    papers,
                    around(() => at),
                ),
            ),
    };
}
