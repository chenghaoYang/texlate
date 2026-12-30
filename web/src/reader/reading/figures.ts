// 论文原图：一行里的几张按宽高比分宽度，高度就齐了。放在深浅纸面上怎么换色见 ui/figures.ts。

import type { DocBlock } from "../../api/client";
import { el } from "./dom";
import { fill, type Tables } from "./inline";

type Images = Extract<DocBlock, { type: "images" }>;
type Panel = Images["rows"][number][number];

const ratioOf = ({ images }: Panel): number =>
    images.reduce((sum, { width, height }) => sum + width / height, 0) || 1;

function panel(part: Panel, tables: Tables): HTMLElement {
    const box = el("div", "read-panel");
    box.style.flexGrow = String(ratioOf(part));
    const shots = el("div", "read-shots");
    for (const { src, width, height } of part.images) {
        const image = el("img", "read-image paper-figure");
        image.width = width;
        image.height = height;
        image.loading = "lazy";
        image.decoding = "async";
        image.alt = "";
        image.style.flexGrow = String(width / height);
        image.src = src;
        shots.append(image);
    }
    if (part.images.length) box.append(shots);
    if (part.label || part.caption) {
        const { en = [], zh = null, seq = null } = part.caption ?? {};
        const note = el("div", `read-sub ${zh ? "read-pair" : "read-one"}`);
        for (const [lang, text] of [
            ["zh", zh],
            ["en", en],
        ] as const) {
            if (!text) continue;
            const label = part.label ? `(${part.label}) ` : "";
            const line = el("div", "", label && el("b", "", label));
            note.append(fill(line, text, lang, tables, seq));
        }
        box.append(note);
    }
    return box;
}

/** 宽图可以伸出正文栏；高图不超过窗口的四分之三，这两样由样式按比例算 */
const WIDE = 2;

export function images(block: Images, tables: Tables): HTMLElement {
    const box = el("div", "read-rows");
    for (const row of block.rows) {
        const line = el("div", "read-row", ...row.map((p) => panel(p, tables)));
        const ratio = row.reduce((sum, part) => sum + ratioOf(part), 0);
        const shots = row.flatMap((part) => part.images);
        line.style.setProperty("--ratio", ratio.toFixed(3));
        line.style.setProperty(
            "--natural",
            `${shots.reduce((sum, shot) => sum + shot.width, 0)}px`,
        );
        if (ratio > WIDE) box.classList.add("wide");
        box.append(line);
    }
    return box;
}
