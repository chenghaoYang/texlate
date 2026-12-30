// 可以逐项看懂的公式：指到一个符号，公式里和含义列表里同时亮起。

import {
    createEffect,
    createMemo,
    createSignal,
    createUniqueId,
    For,
    on,
    Show,
} from "solid-js";
import type { EquationBlock } from "../api/client";
import { contextMenu } from "../ui/menu";
import { copyImage, copyText } from "./capture";
import { Notes } from "./Chart";
import { fitFormula } from "./fit";
import Heading from "./Heading";
import { markTerms } from "./latex";
import { mathHtml, termsHtml } from "./prose";
import { Inline, Rich } from "./Rich";
import { s } from "./strings";

export default function Equation(props: { block: EquationBlock }) {
    let root!: HTMLElement;
    let formula!: HTMLDivElement;
    const id = createUniqueId();
    const [hovered, hover] = createSignal(-1);
    const [pinned, pin] = createSignal(-1);
    const at = () => (hovered() >= 0 ? hovered() : pinned());
    const html = createMemo(() => {
        const { latex, terms } = props.block;
        const marked = markTerms(
            latex,
            terms.map((term) => term.symbol),
        );
        return termsHtml(marked) ?? mathHtml(latex, true);
    });
    const termOf = (target: EventTarget | null): number => {
        const hit = (target as Element | null)?.closest?.('[class*="bk-t"]');
        const found = hit && /\bbk-t(\d+)/.exec(hit.getAttribute("class")!);
        return found ? Number(found[1]) : -1;
    };
    const refit = fitFormula(() => formula);
    createEffect(on(html, refit, { defer: true }));
    createEffect(() => {
        html();
        const now = at();
        for (const el of formula.querySelectorAll('[class*="bk-t"]'))
            el.classList.toggle("on", termOf(el) === now);
    });
    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-equation"
            classList={{ aimed: at() >= 0 }}
            onContextMenu={contextMenu(() => [
                {
                    label: s.copyLatex,
                    icon: "formula",
                    run: () => void copyText(props.block.latex),
                },
                {
                    label: s.copyImage,
                    icon: "image",
                    run: () => void copyImage(root),
                },
            ])}
        >
            <Heading id={id} text={props.block.title} />
            <div
                ref={(el) => (formula = el)}
                class="bk-formula bk-slide"
                // KaTeX 自己转义输入，只开放了加类名这一条命令
                // eslint-disable-next-line solid/no-innerhtml
                innerHTML={html()}
                onPointerOver={(e) => hover(termOf(e.target))}
                onPointerLeave={() => hover(-1)}
                onClick={(e) => {
                    const hit = termOf(e.target);
                    pin((was) => (was === hit ? -1 : hit));
                }}
            />
            <Show when={props.block.terms.length}>
                <ul class="bk-terms" onPointerLeave={() => hover(-1)}>
                    <For each={props.block.terms}>
                        {(term, i) => (
                            <li>
                                <button
                                    type="button"
                                    classList={{ on: at() === i() }}
                                    aria-pressed={pinned() === i()}
                                    onPointerEnter={() => hover(i())}
                                    onFocus={() => hover(i())}
                                    onBlur={() => hover(-1)}
                                    onClick={() =>
                                        pin((was) => (was === i() ? -1 : i()))
                                    }
                                >
                                    <span
                                        // eslint-disable-next-line solid/no-innerhtml
                                        innerHTML={mathHtml(term.symbol)}
                                    />
                                    <span>
                                        <Inline text={term.meaning} />
                                    </span>
                                </button>
                            </li>
                        )}
                    </For>
                </ul>
            </Show>
            <Rich
                class="bk-equation-text"
                text={props.block.text}
                cite={props.block.cite}
            />
            <Show when={!props.block.text}>
                <Notes cite={props.block.cite} />
            </Show>
        </figure>
    );
}
