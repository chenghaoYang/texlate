// 出处卡片怎样弹出。页码标签、图表里的数、图上的一点都用它：停一会儿就看到原文，按空格留住。
// 说的换成了另一个数时，卡片留在原处，停够了只换里面的内容。

import {
    createContext,
    createEffect,
    createMemo,
    createSignal,
    createUniqueId,
    on,
    onCleanup,
    Show,
    useContext,
    type JSX,
} from "solid-js";
import { Portal } from "solid-js/web";
import type { Cite } from "../api/client";
import { createHoverCard, HOVER_FETCH, type HoverCard } from "../ui/hover";
import { backing, type Backed } from "./backing";
import CiteCard, { type Look, type Spot } from "./CiteCard";
import { openCite, useBlocks } from "./context";
import { evidenceOf } from "./evidence";

/** 图里的页码标签自己不弹卡片，由整张图摆在图下面 */
const Docked = createContext(false);
export const DockScope = Docked.Provider;
export const useDocked = (): boolean => useContext(Docked);

interface Spec {
    /** 停在它上面、在它上面按空格时弹出 */
    trigger(): HTMLElement;
    /** 正指着的数的出处；没有时不弹 */
    backed(): Backed | undefined;
    /** 同一张图里全部的出处 */
    among?(): readonly Cite[];
    /** 挨着谁摆，从头试起；缺省摆在 trigger 上面 */
    spots?(): Spot[];
    /** trigger 里还能用方向键走：按了不收起，焦点也不离开它 */
    walks?: boolean;
}

export interface Source extends Pick<
    HoverCard<Look>,
    "enter" | "leave" | "toggle" | "close"
> {
    /** 开着时卡片里是什么 */
    shown(): (Look & { byKey: boolean }) | undefined;
    id: string;
    /** 用键盘打开的，焦点走了就收起；走进卡片里不算 */
    blur(e: FocusEvent): void;
    /** 收起卡片，去原文 */
    go(): void;
    card(): JSX.Element;
}

export function createSource(spec: Spec): Source {
    const blocks = useBlocks();
    const id = `bk-cite-${createUniqueId()}`;
    let panel: HTMLDivElement | undefined;
    const look = async (backed: Backed): Promise<Look> => ({
        backed,
        evidence: await evidenceOf(blocks(), backed.cites, spec.among?.()),
    });
    const hover = createHoverCard<Look>({
        trigger: spec.trigger,
        panel: () => panel,
        walks: spec.walks,
        load: async () => {
            const backed = spec.backed();
            return backed && look(backed);
        },
    });
    const [turned, turn] = createSignal<Look>();
    const shown = createMemo(() => {
        const now = hover.shown();
        const content = turned() ?? now?.content;
        const backed = content?.backed ?? spec.backed();
        return now && backed && { ...content, backed, byKey: now.byKey };
    });
    createEffect(
        on(hover.shown, (now) => {
            if (!now) turn(undefined);
        }),
    );
    createEffect(
        on(
            spec.backed,
            (backed) => {
                if (!backed || !shown() || backed === shown()!.backed) return;
                let left = false;
                const timer = setTimeout(async () => {
                    const next = await look(backed);
                    if (!left) turn(next);
                }, HOVER_FETCH);
                onCleanup(() => {
                    left = true;
                    clearTimeout(timer);
                });
            },
            { defer: true },
        ),
    );

    const blur = ({ relatedTarget: to }: FocusEvent) => {
        if (to instanceof Node && panel?.contains(to)) return;
        if (shown()?.byKey) hover.close();
    };
    const go = () => {
        const cites = shown()?.backed.cites ?? spec.backed()?.cites;
        hover.close();
        if (cites) openCite(blocks(), cites);
    };
    const card = () => (
        <Show when={shown()}>
            {(now) => (
                // 面板是模态的，挂在它外面的卡片点不动
                <Portal
                    mount={spec.trigger().closest("dialog") ?? document.body}
                >
                    <CiteCard
                        ref={(el) => (panel = el)}
                        {...now()}
                        spots={
                            spec.spots?.() ?? [
                                { by: spec.trigger(), side: "top" },
                            ]
                        }
                        id={id}
                        still={now().byKey}
                        grabs={now().byKey && !spec.walks}
                        onEnter={hover.enter}
                        onLeave={hover.leave}
                        onGo={go}
                        onBack={() => {
                            hover.close();
                            spec.trigger().focus({ preventScroll: true });
                        }}
                    />
                </Portal>
            )}
        </Show>
    );
    return {
        ...hover,
        enter(e) {
            if (spec.backed()) hover.enter(e);
        },
        shown,
        id,
        blur,
        go,
        card,
    };
}

/** 图表里有出处的一个数：停在数上就能看到它在原表的哪一格，不必去找页码标签 */
export function Sourced(props: {
    cite: Cite | null | undefined;
    children: JSX.Element;
}) {
    let number!: HTMLSpanElement;
    const backed = createMemo(() => backing(props.cite));
    const source = createSource({ trigger: () => number, backed });
    return (
        <>
            <span
                ref={(el) => (number = el)}
                onPointerEnter={source.enter}
                onPointerMove={source.enter}
                onPointerLeave={source.leave}
            >
                {props.children}
            </span>
            {source.card()}
        </>
    );
}
