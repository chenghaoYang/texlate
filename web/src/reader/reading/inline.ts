// 行内片段 → DOM：样式、公式、引文、交叉引用与脚注号。

import type {
    DocInline,
    DocReference,
    DocSpan,
    DocText,
} from "../../api/client";
import { tidy, typeset } from "../../text/typeset";
import { el } from "./dom";
import { displayMath, inlineMath, type Formula } from "./formula";

export type Lang = "zh" | "en";
type Part<T extends string> = Extract<DocInline, { type: T }>;
export type NoteMark = DocSpan & { type: "note" };

/** 写一段文字要查的表 */
export interface Tables {
    references: ReadonlyMap<string, DocReference>;
    /** 脚注 → 编号；同一条脚注的原文与译文编号相同 */
    notes: ReadonlyMap<DocInline, number>;
}

const HAN = /\p{Script=Han}/u;
const WRAPS: Partial<Record<DocSpan["type"], keyof HTMLElementTagNameMap>> = {
    strong: "strong",
    code: "code",
    underline: "u",
    strike: "s",
    sup: "sup",
    sub: "sub",
};

/** 只要文字：公式写源码，脚注略去 */
export function plain(parts: readonly DocInline[]): string {
    return parts
        .map((part): string => {
            if (typeof part === "string") return part;
            switch (part.type) {
                case "note":
                    return "";
                case "math":
                    return part.tex;
                case "tex":
                    return part.text;
                case "ref":
                    return part.text ?? plain(part.children ?? []);
                case "break":
                    return " ";
                case "display":
                case "cite":
                    return "";
                default:
                    return plain(part.children);
            }
        })
        .join("")
        .replace(/\s+/g, " ")
        .trim();
}

// ---------------------------------------------------------------- 引文

/** 连着三个以上的编号写成 4–7，其余逐个写 */
function runs(refs: readonly DocReference[]): DocReference[][] {
    const out: DocReference[][] = [];
    for (const ref of [...refs].sort((a, b) => a.number - b.number)) {
        const run = out.at(-1);
        if (run?.at(-1)?.number === ref.number - 1) run.push(ref);
        else out.push([ref]);
    }
    return out.flatMap((run) => (run.length > 2 ? [run] : run.map((r) => [r])));
}

function citeLink(refs: readonly DocReference[], text: string): HTMLElement {
    const link = el("a", "cite-ref", text);
    link.dataset.key = refs.map((ref) => ref.key).join(",");
    link.role = "button";
    link.tabIndex = 0;
    return link;
}

/** `[3, 5–7]`：括号跟着旁边的编号，只在逗号后面断行 */
function numbers(
    refs: readonly DocReference[],
    lost: readonly string[],
    before: Node | "",
    after: Node | "",
): HTMLElement {
    const items: (HTMLElement | string)[] = [
        ...runs(refs).map((run) =>
            citeLink(
                run,
                run.length > 1
                    ? `${run[0].number}–${run.at(-1)!.number}`
                    : String(run[0].number),
            ),
        ),
        ...lost,
    ];
    const box = el("span", "read-cite", "[");
    if (before) box.append(before, " ");
    items.forEach((item, at) => {
        box.append(at ? ", " : "", item);
    });
    if (after) box.append(", ", after);
    box.append("]");
    return box;
}

function cite(part: Part<"cite">, lang: Lang, tables: Tables): Node {
    const found = part.keys.flatMap((key) => tables.references.get(key) ?? []);
    // 文献表里没有的，写出键名，好过悄悄少一条
    const lost = part.keys.filter((key) => !tables.references.has(key));
    const before = part.before ? inline(part.before, lang, tables) : "";
    const after = part.after ? inline(part.after, lang, tables) : "";
    if (part.style === "paren" || !found.length)
        return numbers(found, lost, before, after);
    const out = document.createDocumentFragment();
    found.forEach((ref, at) => {
        const name = ref.name[lang] || ref.name.en;
        const last = at === found.length - 1;
        if (at) out.append(lang === "zh" ? "、" : ", ");
        if (part.style === "year") out.append(citeLink([ref], ref.year));
        else if (part.style === "author" && name)
            out.append(citeLink([ref], name));
        else {
            if (name) out.append(name, " ");
            out.append(numbers([ref], last ? lost : [], "", last ? after : ""));
        }
    });
    return out;
}

// ---------------------------------------------------------------- 其余片段

function emphasis(part: DocSpan, lang: Lang, tables: Tables): HTMLElement {
    // 中文没有斜体，倾斜的汉字是机器硬拉出来的
    const han = lang === "zh" && HAN.test(plain(part.children));
    return el("em", han ? "read-em" : "", inline(part.children, lang, tables));
}

function reference(part: Part<"ref">, lang: Lang, tables: Tables): Node {
    const inner = part.children?.length
        ? inline(part.children, lang, tables)
        : document.createTextNode((part.text ?? "").replace(/\u00a0/g, " "));
    if (!part.labels.length) return inner;
    // 「附录 I」「第 3.4.2 节」不拆成两行；作者自己写的链接文字可能是一整句，照常换行
    const short = !part.children?.length && part.labels.length === 1;
    const link = el("a", short ? "read-ref whole" : "read-ref", inner);
    link.dataset.labels = part.labels.join(" ");
    link.role = "button";
    link.tabIndex = 0;
    return link;
}

function web(part: Part<"link">, lang: Lang, tables: Tables): Node {
    const inner = inline(part.children, lang, tables);
    if (!/^(?:https?:|mailto:)/i.test(part.href)) return inner;
    const link = el("a", "read-link", inner);
    link.href = part.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
}

function noteMark(part: NoteMark, tables: Tables): HTMLElement {
    const number = String(tables.notes.get(part) ?? "");
    const link = el("a", "", number);
    link.role = "button";
    link.tabIndex = 0;
    const mark = el("sup", "read-note", link);
    mark.dataset.note = number;
    return mark;
}

/** 混在这一段里的另一个译块 */
function chunk(part: Part<"chunk">, lang: Lang, tables: Tables): HTMLElement {
    const span = el("span", "", inline(part.children, lang, tables));
    span.dataset.chunk = String(part.seq);
    return span;
}

function write(part: DocInline, lang: Lang, tables: Tables): Node | string {
    if (typeof part === "string") return part;
    switch (part.type) {
        case "math":
            return inlineMath(part.tex);
        case "display":
            return displayMath(part);
        case "cite":
            return cite(part, lang, tables);
        case "ref":
            return reference(part, lang, tables);
        case "link":
            return web(part, lang, tables);
        case "chunk":
            return chunk(part, lang, tables);
        case "break":
            return el("br");
        case "tex":
            return el("code", "read-raw", part.text);
        case "note":
            return noteMark(part as NoteMark, tables);
        case "em":
            return emphasis(part, lang, tables);
        default: {
            const tag = WRAPS[part.type];
            const inner = inline(part.children, lang, tables);
            return tag
                ? el(tag, "", inner)
                : el("span", `read-${part.type}`, inner);
        }
    }
}

export function inline(
    parts: readonly DocInline[],
    lang: Lang,
    tables: Tables,
): DocumentFragment {
    const out = document.createDocumentFragment();
    for (const part of parts) out.append(write(part, lang, tables));
    return out;
}

/**
 * 把一段文字写进 `box`，标明语言与译块。命中判断、复制、划线都靠这几个属性。
 * 中文要另外收拾空格和标点，见 text/typeset.ts。
 */
export function fill<T extends HTMLElement>(
    box: T,
    parts: readonly DocInline[],
    lang: Lang,
    tables: Tables,
    seq?: number | null,
): T {
    box.append(inline(parts, lang, tables));
    box.lang = lang;
    box.dataset.side = lang === "zh" ? "translated" : "original";
    if (seq != null) box.dataset.chunk = String(seq);
    if (lang === "zh") {
        // 挨着的两段文字各是一个节点时，浏览器不在相接处留中西间隙
        box.normalize();
        tidy(box);
        typeset(box);
        spaceCites(box);
    }
    return box;
}

/** 方括号不算西文，浏览器和 typeset 都不在它旁边留间隙 */
function spaceCites(box: HTMLElement): void {
    for (const mark of box.querySelectorAll(".read-cite")) {
        if (HAN.test(mark.previousSibling?.textContent?.slice(-1) ?? ""))
            mark.classList.add("gap-s");
        if (HAN.test(mark.nextSibling?.textContent?.slice(0, 1) ?? ""))
            mark.classList.add("gap-e");
    }
}

// ---------------------------------------------------------------- 按公式切开

/** 一段话里的一截：文字，或独占一行的公式 */
export type Piece =
    { formula: Formula } | { en: DocInline[]; zh: DocInline[] | null };

type Cut = { formulas: Formula[]; texts: DocInline[][] };

/** 公式可能夹在译块或加粗里面，把外层在公式处断成两截 */
function cutAt(parts: readonly DocInline[]): Cut {
    const texts: DocInline[][] = [[]];
    const formulas: Formula[] = [];
    for (const part of parts) {
        if (typeof part !== "string" && part.type === "display") {
            formulas.push(part);
            texts.push([]);
        } else if (typeof part !== "string" && "children" in part) {
            const inner = cutAt(part.children ?? []);
            if (!inner.formulas.length) {
                texts.at(-1)!.push(part);
                continue;
            }
            inner.texts.forEach((children, at) => {
                if (at) {
                    formulas.push(inner.formulas[at - 1]);
                    texts.push([]);
                }
                if (children.length)
                    texts.at(-1)!.push({ ...part, children } as DocInline);
            });
        } else texts.at(-1)!.push(part);
    }
    return { formulas, texts };
}

/** 公式后面接着说的那半句，开头的逗号、句号本来属于公式 */
function continued(parts: DocInline[]): DocInline[] {
    const [first, ...rest] = parts;
    if (typeof first !== "string") return parts;
    const text = first.replace(/^\s*[，。；、,.;]?\s*/, "");
    return text ? [text, ...rest] : rest;
}

/**
 * 在独占一行的公式处把一段话切开，公式在两种语言里只排一次。
 * 两边公式数目不同时没法配对，整段留在一起，公式各写各的。
 */
export function pieces(text: DocText): Piece[] {
    const en = cutAt(text.en);
    const zh = text.zh && cutAt(text.zh);
    if (!en.formulas.length && !zh?.formulas.length)
        return [{ en: text.en, zh: text.zh }];
    if (zh && zh.formulas.length !== en.formulas.length)
        return [{ en: text.en, zh: text.zh }];
    const out: Piece[] = [];
    en.texts.forEach((parts, at) => {
        if (at) out.push({ formula: (zh ?? en).formulas[at - 1] });
        const tail = (list: DocInline[]) => (at ? continued(list) : list);
        const piece = {
            en: tail(parts),
            zh: zh && tail(zh.texts[at]),
        };
        if (plainOrMath(piece.en) || plainOrMath(piece.zh ?? []))
            out.push(piece);
    });
    return out;
}

const plainOrMath = (parts: readonly DocInline[]): boolean =>
    parts.some((part) => typeof part !== "string" || part.trim());
