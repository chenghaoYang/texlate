// 标签的字：照样式表里的字号断好行、量好多大。样式只在 atlas.css 写一份，
// 这里从页面上读回来。

import type { Paper } from "./chart";
import { breakLines } from "./text";

export type Look =
    | "place-l"
    | "place-m"
    | "place-s"
    | "field"
    | "row"
    | "word"
    | "paper"
    | "paper-own"
    | "paper-on"
    | "caption"
    | "card"
    | "tile"
    | "tile-own"
    | "gap";

/** 排好的一个标签 */
export interface Body {
    look: Look;
    lines: string[];
    /** 写在下面的小字 */
    note: string[];
    w: number;
    h: number;
    /** 小卡片里画封面的那篇，与它所在的岛的色相 */
    tile?: { paper: Paper; hue: number };
    /** 问号外圈一半一种颜色，各朝着自己的岛 */
    seam?: { hues: readonly [number, number]; toward: number };
}

/** 四周留白：左右、上下，与 atlas.css 一致 */
const PADDING: Partial<Record<Look, readonly [number, number]>> = {
    caption: [8, 4],
    card: [14, 11],
};

export interface Wording {
    /** text 不超过 room 宽、rows 行；notes 逐段写在下面，每段至多三行 */
    compose(
        look: Look,
        text: string,
        room: number,
        rows: number,
        notes?: readonly string[],
    ): Body;
    /** 换了字体或色板，字号字体重新从样式里读 */
    forget(): void;
}

export function createWording(host: HTMLElement): Wording {
    const styles = new Map<string, { font: string; line: number }>();
    const styleOf = (look: Look, small = false) => {
        const id = small ? `${look} small` : look;
        let style = styles.get(id);
        if (!style) {
            const tag = document.createElement("span");
            const note = document.createElement("small");
            tag.className = `atlas-tag is-${look}`;
            tag.append(note);
            host.append(tag);
            const css = getComputedStyle(small ? note : tag);
            style = {
                font: css.font || `${css.fontSize || "12px"} sans-serif`,
                line: parseFloat(css.lineHeight) || 16,
            };
            tag.remove();
            styles.set(id, style);
        }
        return style;
    };
    return {
        compose(look, text, room, rows, notes = []) {
            const { font, line } = styleOf(look);
            const small = styleOf(look, true);
            const [across, down] = PADDING[look] ?? [1, 0];
            const head = breakLines(text, font, room, rows);
            const rest = notes
                .filter(Boolean)
                .map((note) => breakLines(note, small.font, room, 3));
            const note = rest.flatMap(({ lines }) => lines);
            return {
                look,
                lines: head.lines,
                note,
                w:
                    Math.max(head.width, ...rest.map(({ width }) => width)) +
                    across * 2,
                h:
                    head.lines.length * line +
                    note.length * small.line +
                    down * 2,
            };
        },
        forget: () => styles.clear(),
    };
}
