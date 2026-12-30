// publish —— 把排版设置写成根节点上的变量，长文的样式都从这里取值。

import { createRenderEffect, createRoot } from "solid-js";
import { addStyle, registerFaces, stacks, standIn } from "./faces";
import { hyphens, look, measure } from "./settings";
import { pairingOf } from "./table";

/** 各处长文按 18px 的正文设计，字号改过之后跟着放大或缩小 */
const DESIGNED = 18;
/** 英文字母矮，行可以排得近一些；中文放松或收紧时按同样的比例跟着变 */
const ENGLISH_LINE = 1.55;

function variables(): Record<string, string | number> {
    const now = look();
    const id = standIn(now.fonts);
    const { scale, line, math, code, weight } = pairingOf(id);
    const { mixed, whole, head, em } = stacks(id);
    return {
        "--font-read": mixed,
        "--font-read-en": whole,
        "--type-head": head,
        "--type-em": em,
        // 正文的实际字号，以及别处的长文要放大几倍
        "--type-size": `${now.size * scale}px`,
        "--type-zoom": (now.size * scale) / DESIGNED,
        "--type-line": now.line,
        "--type-line-en": ((now.line / line) * ENGLISH_LINE).toFixed(3),
        "--type-measure": measure(),
        "--type-math": math,
        "--type-code": code,
        "--type-weight": weight.body,
        "--type-weight-night": weight.night,
        "--type-weight-bold": weight.bold,
        "--type-weight-head": weight.head,
        "--type-weight-title": weight.title,
        // 段与段之间空几行、首行缩进几个字，二者取其一
        "--type-gap": now.paragraph === "gap" ? 0.6 : 0,
        "--type-indent": now.paragraph === "indent" ? 2 : 0,
        "--type-track": `${now.track}em`,
        "--type-second": now.second,
        "--type-hyphens": hyphens() ? "auto" : "manual",
    };
}

/**
 * 一篇论文里八成的节点在公式内部，那里用不到这些变量。在公式门口断开，
 * 改一次字号就不必把它们逐个重算。
 */
const shieldFormulas = (names: string[]) =>
    addStyle(`.katex > *{${names.map((name) => `${name}:initial`).join(";")}}`);

/** 启动时调用一次，之后随设置变化 */
export function publishType(root: HTMLElement): void {
    registerFaces();
    shieldFormulas(Object.keys(variables()));
    createRoot(() =>
        createRenderEffect(() => {
            for (const [name, value] of Object.entries(variables()))
                root.style.setProperty(name, String(value));
        }),
    );
}
