// 内容块 → DOM。译文立刻写好，原文登记下来，等要看的时候再写：
// 只看译文是最常见的读法，两种语言都写要多花一倍时间。

import type { DocBlock, DocInline, DocText } from "../../api/client";
import { bothNames, el } from "./dom";
import { images } from "./figures";
import { displayMath } from "./formula";
import {
    fill,
    inline,
    pieces,
    plain,
    type Lang,
    type Piece,
    type Tables,
} from "./inline";
import { textsIn, type Note } from "./notes";
import { referenceList } from "./references";
import { rd } from "./strings";
import { table } from "./tables";

/** 一整篇文档在排版时共用的东西 */
export interface Sheet extends Tables {
    /** 还没写出原文的双语段落 → 写原文的办法 */
    originals: Map<HTMLElement, () => void>;
    /** 内容块编号 → 排好的那一块，交叉引用与目录据此找到它 */
    places: Map<string, HTMLElement>;
}

/** 排在段首、与正文同行的一小截：小标题、定理编号、图号 */
type Lead = (lang: Lang) => Node;
type Of<T extends DocBlock["type"]> = Extract<DocBlock, { type: T }>;
type Bilingual = Pick<DocText, "en" | "zh"> & { seq?: number | null };

/**
 * 排一段内容；读不懂就只丢这一段，原处写明，后面的照常排。`from` 是它的数据，其中头一个
 * 译块留在原处，看原文、跳转才找得到地方。
 */
function orLost(
    from: unknown,
    sheet: Sheet,
    make: () => HTMLElement,
): HTMLElement {
    const known = sheet.places.size;
    try {
        return make();
    } catch (error) {
        console.error(error);
        // 排到一半时登记的几块没有进页面，留着会让目录和引用指到空处
        for (const id of [...sheet.places.keys()].slice(known))
            sheet.places.delete(id);
        const look = el("button", "ui-link", rd.toOriginal);
        look.type = "button";
        const box = el("div", "read-lost", el("span", "", rd.lost), look);
        for (const { seq } of textsIn(from)) {
            if (seq == null) continue;
            box.dataset.chunk = String(seq);
            break;
        }
        return box;
    }
}

/** 界面语言不影响正文：译文一侧用中文名，原文一侧用英文名 */
const NAMES = {
    figure: { zh: "图", en: "Figure" },
    table: { zh: "表", en: "Table" },
    algorithm: { zh: "算法", en: "Algorithm" },
    listing: { zh: "代码", en: "Listing" },
    proof: { zh: "证明", en: "Proof" },
    abstract: { zh: "摘要", en: "Abstract" },
} as const;

/**
 * 一处双语文字，两种语言的写成 `.read-pair`，只有一种的写成 `.read-one`。
 * 没有译文时原文就是正文，段首的小标题照样分中英文；译文与原文一样（多是模型名）时
 * 不再写原文。
 */
function pair<T extends keyof HTMLElementTagNameMap>(
    box: HTMLElement,
    tag: T,
    text: Bilingual,
    sheet: Sheet,
    lead?: Lead,
): HTMLElement {
    const write = (lang: Lang, parts: readonly DocInline[], ...heads: Node[]) =>
        fill(el(tag, "", ...heads), parts, lang, sheet, text.seq);
    if (!text.zh) {
        const heads = (["zh", "en"] as const).map((lang) => {
            const head = el("span", "read-by", lead?.(lang));
            head.dataset.in = lang;
            return head;
        });
        box.classList.add("read-one");
        box.append(write("en", text.en, ...(lead ? heads : [])));
        return box;
    }
    const head = (lang: Lang) => (lead ? [lead(lang)] : []);
    box.append(write("zh", text.zh, ...head("zh")));
    if (plain(text.zh) === plain(text.en) && !lead) {
        box.classList.add("read-one");
        return box;
    }
    box.classList.add("read-pair");
    sheet.originals.set(box, () => {
        const original = orLost(text, sheet, () =>
            write("en", text.en, ...head("en")),
        );
        original.lang = "en"; // 没写出来的那句说明也属于原文，只看译文时一起藏着
        box.append(original);
    });
    return box;
}

const bold = (name: string, ...children: Parameters<typeof el>[2][]) =>
    el("b", name, ...children);

/** 作者写在段首的小标题 */
const titled =
    (text: DocText, sheet: Sheet, lead?: Lead): Lead =>
    (lang) => {
        const parts = text[lang] ?? text.en;
        const shown = text[lang] ? lang : "en";
        const title = fill(bold("read-lead"), parts, shown, sheet, text.seq);
        if (!lead) return title;
        const out = document.createDocumentFragment();
        out.append(lead(lang), title);
        return out;
    };

// ---------------------------------------------------------------- 段落

function paragraph(block: Of<"para">, sheet: Sheet, lead?: Lead): HTMLElement {
    const box = el("div", "read-p");
    if (block.continued) box.classList.add("cont");
    const parts: Piece[] = block.text ? pieces(block.text) : [];
    const opening = block.lead ? titled(block.lead, sheet, lead) : lead;
    if (opening && (!parts.length || "formula" in parts[0]))
        parts.unshift({ en: [], zh: [] });
    let begun = false;
    for (const part of parts) {
        if ("formula" in part) box.append(displayMath(part.formula));
        else {
            const text = { ...part, seq: block.text?.seq };
            const line = el("div");
            if (box.childElementCount) line.classList.add("cont");
            box.append(
                pair(line, "p", text, sheet, begun ? undefined : opening),
            );
            begun = true;
        }
    }
    return box;
}

/** 一组内容块；`lead` 排进第一段的段首，第一块不是段落时自成一行 */
function flow(
    blocks: readonly DocBlock[],
    sheet: Sheet,
    lead?: Lead,
): HTMLElement[] {
    const inside = blocks[0]?.type === "para";
    const out = blocks.map((block, at) =>
        draw(block, sheet, inside && !at ? lead : undefined),
    );
    if (!lead || inside) return out;
    const line = el("div", "read-p");
    line.append(pair(el("div"), "p", { en: [], zh: [] }, sheet, lead));
    return [line, ...out];
}

// ---------------------------------------------------------------- 标题、列表、带名字的段落

function heading(block: Of<"heading">, sheet: Sheet): HTMLElement {
    const level = Math.min(block.level + 1, 6) as 2 | 3 | 4 | 5 | 6;
    const box = el(`h${level}`, "read-h");
    box.dataset.level = String(block.level);
    if (block.number) box.append(el("span", "read-no", block.number));
    return pair(box, "span", block.text, sheet);
}

const MARK_LENGTH = 6;

function list(block: Of<"list">, sheet: Sheet): HTMLElement {
    const box = el(block.style === "ordered" ? "ol" : "ul", "read-list");
    for (const item of block.items) {
        const label = item.label;
        // 短标记放在缩进里，长的是一项的名称，排在段首
        const short = label && plain(label.en).length <= MARK_LENGTH;
        const mark = el("span", "read-mark");
        if (short) mark.append(inline(label.en, "en", sheet));
        else mark.textContent = item.mark ?? (label ? "" : "•");
        const lead = label && !short ? titled(label, sheet) : undefined;
        const line = el("li", "", mark);
        if (label && !short) line.className = "named";
        line.append(el("div", "", ...flow(item.blocks, sheet, lead)));
        box.append(named(line, item.id, sheet));
    }
    return box;
}

function theorem(block: Of<"theorem">, sheet: Sheet): HTMLElement {
    const lead: Lead = (lang) => {
        const name = bold(
            "read-lead",
            [block.name[lang], block.number].filter(Boolean).join(" "),
        );
        if (!block.title) return name;
        const [open, close] = lang === "zh" ? ["（", "）"] : [" (", ")"];
        const title = inline(block.title[lang] ?? block.title.en, lang, sheet);
        name.append(open, title, close);
        return name;
    };
    const box = el("section", "read-theorem");
    box.append(...flow(block.blocks, sheet, lead));
    return box;
}

function section(
    block: Of<"abstract" | "proof" | "quote" | "box">,
    sheet: Sheet,
): HTMLElement {
    const box = el(
        block.type === "quote" ? "blockquote" : "section",
        `read-${block.type}`,
    );
    if (block.type === "proof") {
        const lead: Lead = block.title
            ? titled(block.title, sheet)
            : (lang) => bold("read-lead", NAMES.proof[lang]);
        box.append(...flow(block.blocks, sheet, lead));
        return box;
    }
    if (block.type === "abstract") {
        box.append(bothNames("h2", "read-abstract-title", NAMES.abstract));
    } else if (block.title)
        box.append(
            pair(el("div", "read-box-title"), "div", block.title, sheet),
        );
    box.append(...flow(block.blocks, sheet));
    return box;
}

// ---------------------------------------------------------------- 图、表、算法

function caption(
    block: Of<"float"> | Of<"table">,
    kind: keyof typeof NAMES,
    number: string,
    sheet: Sheet,
): HTMLElement | null {
    if (!block.caption && !number) return null;
    const lead: Lead | undefined = number
        ? (lang) => bold("read-cap-no", `${NAMES[kind][lang]} ${number}`)
        : undefined;
    const text = block.caption ?? { en: [], zh: [], seq: null };
    return pair(el("figcaption", "read-cap"), "div", text, sheet, lead);
}

function float(block: Of<"float">, sheet: Sheet): HTMLElement {
    const box = el("figure", "read-float");
    box.dataset.kind = block.kind;
    const inner = flow(block.blocks, sheet);
    const words = caption(block, block.kind, block.number, sheet);
    // 图注在图下，表注与算法名在上
    if (block.kind === "figure") box.append(...inner, words ?? "");
    else box.append(words ?? "", ...inner);
    return box;
}

function loneTable(block: Of<"table">, sheet: Sheet): HTMLElement {
    const body = table(block, sheet);
    if (!block.caption && !block.label) return body;
    const box = el("figure", "read-float");
    box.dataset.kind = "part";
    const words = pair(
        el("figcaption", "read-cap"),
        "div",
        block.caption ?? { en: [], zh: [] },
        sheet,
        block.label ? () => bold("read-cap-no", `(${block.label})`) : undefined,
    );
    box.append(words, body);
    return box;
}

function algorithm(block: Of<"algorithm">, sheet: Sheet): HTMLElement {
    const box = el("ol", "read-lines");
    const numbered = block.lines.some((line) => line.number !== undefined);
    if (numbered) box.classList.add("numbered");
    for (const { depth, en, number, note } of block.lines) {
        const line = el("li");
        line.style.setProperty("--depth", String(depth));
        if (numbered) line.append(el("i", "", String(number ?? "")));
        line.append(fill(el("span"), en, "en", sheet));
        if (note)
            line.append(fill(el("span", "read-remark"), note, "en", sheet));
        box.append(line);
    }
    return box;
}

const code = (block: Of<"code">): HTMLElement =>
    el("pre", "read-code", el("code", "", block.code));

// ---------------------------------------------------------------- 总表

type Drawer<T extends DocBlock["type"]> = (
    block: Of<T>,
    sheet: Sheet,
    lead?: Lead,
) => HTMLElement;
type Drawers = { [T in DocBlock["type"]]: Drawer<T> };

const DRAWERS: Drawers = {
    heading,
    para: paragraph,
    list,
    theorem,
    abstract: section,
    proof: section,
    quote: section,
    box: section,
    float,
    images,
    table: loneTable,
    algorithm,
    code,
    references: (_, sheet) => referenceList(sheet),
};

function named<T extends HTMLElement>(box: T, id: string, sheet: Sheet): T {
    box.dataset.block = id;
    sheet.places.set(id, box);
    return box;
}

/** 排好一个内容块；`lead` 只有段落用得上 */
export function draw(block: DocBlock, sheet: Sheet, lead?: Lead): HTMLElement {
    const drawer = DRAWERS[block.type] as Drawer<DocBlock["type"]>;
    const box = orLost(block, sheet, () => drawer(block as never, sheet, lead));
    return named(box, block.id, sheet);
}

/** 一章末尾的脚注 */
export function noteList(notes: readonly Note[], sheet: Sheet): HTMLElement {
    const box = el("ol", "read-notes");
    for (const note of notes) {
        const line = el("li", "", el("span", "read-mark", String(note.number)));
        line.dataset.note = String(note.number);
        line.append(
            orLost(note, sheet, () => pair(el("div"), "div", note, sheet)),
        );
        box.append(line);
    }
    return box;
}
