// 把一篇内容写成 Markdown，好贴进笔记和邮件。图换成它背后的数据，数字和句子后面仍跟着
// 它出自哪篇、第几页。

import type { Block, Cite, TreeBlock } from "../api/client";
import { titleOf } from "../explore/papers";
import { currentLang } from "../i18n";
import { doubtOf, mismatched, pagesOf, sourcing, type Backed } from "./backing";
import {
    citeLabel,
    introduced,
    isMixed,
    openingOf,
    paperOf,
    soleOf,
    placeOf,
    shortName,
    type BlockContext,
    type BlockSurroundings,
    type Naming,
} from "./context";
import { splitValue, withUnit } from "./numbers";
import { givenOf } from "./params";
import { listed, parse, withMarks } from "./prose";
import { resolve } from "./Rich";
import { backedIn, gridTable, sourcesIn } from "./sheet";
import { s } from "./strings";
import {
    barsTable,
    explorerTable,
    flowTable,
    heatmapTable,
    linesTable,
    scatterTable,
    type DataTable,
    type RowSource,
} from "./tables";

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
type Cites = Cite | readonly Cite[] | null | undefined;
/** 出处配的是哪句话、哪个数，旁边写着什么 */
type About = Omit<Backed, "cites"> & Naming;

/** 一块分成几段，空着的不写 */
type Parts = (string | false | undefined)[];

const paragraphs = (parts: Parts): string => parts.filter(Boolean).join("\n\n");
const heading = (title: string) => title && `### ${title}`;
const omitted = (block: { omitted: number }) =>
    block.omitted ? s.omitted(block.omitted) : "";
const bullets = (items: string[]) =>
    items.map((item) => `- ${item}`).join("\n");

/** 竖线和换行会把表格拆散 */
const cell = (text: string) =>
    text.replaceAll("|", "\\|").replace(/\s*\n\s*/g, " ");
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(" | ")} |`;

/** 全角标点右边本来就空着，后面手打的空格多余 */
const LOOSE = /(?<=[，。、；：？！）]) +(?=\S)/g;

/** 论文的题目，能点开的带上地址 */
export function linked(context: BlockContext, key: string): string {
    const paper = paperOf(context, key);
    if (!paper) return s.noPaper;
    const title = titleOf(paper, currentLang() === "zh");
    return paper.arxiv_id
        ? `[${title}](https://arxiv.org/abs/${paper.arxiv_id})`
        : title;
}

function writer(context: BlockSurroundings) {
    /** 出处写成「GRPO p.8」，几处用顿号隔开；没找到的、和数对不上的都写明 */
    const places = (cites: Cites, about: About = {}): string =>
        pagesOf([cites ?? []].flat())
            .map((page) => {
                const { name, place } = citeLabel(context, page[0], about);
                return (
                    [name, place].filter(Boolean).join(" ") +
                    (mismatched({ ...about, cites: page })
                        ? s.pause + s.mismatch
                        : "")
                );
            })
            .join(s.comma);
    const aside = (text: string): string => text && s.aside(text);
    /** 跟在字后面的出处 */
    const after = (cites: Cites, about?: About): string =>
        aside(places(cites, about));
    const marked = (text: string, cites: readonly Cite[]): string => {
        const source = listed(text);
        const tokens = parse(source);
        const pages = resolve(tokens, cites);
        const written = withMarks(source, tokens, (mark) => {
            const own = pages.get(mark) ?? [];
            const said = own.map(({ cites, ...about }) => places(cites, about));
            return own.length ? s.aside(said.join(s.comma)) : mark.raw;
        });
        return written.replace(LOOSE, "");
    };
    const grid = ({ columns, rows, sources }: DataTable): string => {
        const own = ({ cite, says }: RowSource, beside: string[]) =>
            places(cite, { about: "number", says, beside }) || s.missing;
        return [
            row([...columns, ...(sources ? [s.source] : [])]),
            row([...columns, ...(sources ? [""] : [])].map(() => "---")),
            ...rows.map((cells, y) =>
                row([...cells, ...(sources ? [own(sources[y], cells)] : [])]),
            ),
        ].join("\n");
    };
    /** 图下的一行：条件与出处。各处只写了页码的，这里写明是哪一篇 */
    const foot = (notes: (string | false)[], cites?: Cites): string => {
        const note = notes.filter(Boolean).join(s.semicolon);
        const sole = soleOf(context);
        const at = places(cites, { named: !!sole || undefined });
        const who = sole ? s.from(shortName(sole)) : "";
        if (note) return note + aside(at || who);
        return at && at !== s.missing ? s.from(at) : at || who;
    };
    const tree = (node: TreeBlock["root"], depth = 0): string =>
        [
            `${"    ".repeat(depth)}- **${node.label}**` +
                (node.detail && s.colon + node.detail) +
                after(node.cite, {
                    says: node.detail,
                    of: node.paper,
                    beside: [node.label],
                }),
            ...node.children.map((child) => tree(child, depth + 1)),
        ].join("\n");

    const write: { [T in Block["type"]]: (block: Of<T>) => Parts } = {
        prose: ({ text, cites }) => [marked(text, cites)],
        stats: (block) => {
            const { title, items } = block;
            const sources = sourcing(items.map(({ cite }) => cite));
            const from = (cite: Cite | null, says: string, label: string) =>
                doubtOf(cite, sources.some) === "missing"
                    ? s.aside(s.missing)
                    : sources.common
                      ? ""
                      : after(cite, { about: "number", says, beside: [label] });
            return [
                heading(title),
                bullets(
                    items.map(({ value, unit, label, note, cite }) => {
                        const [digits, small] = splitValue(value, unit);
                        return (
                            `**${withUnit(digits, small)}** ${label}` +
                            (note && s.pause + note) +
                            from(cite, value, label)
                        );
                    }),
                ),
                foot([omitted(block)], sources.common),
            ];
        },
        bars: (block) => [
            heading(block.title),
            grid(barsTable(block)),
            foot(
                [block.better && s[block.better], block.note, omitted(block)],
                sourcing(block.items.map(({ cite }) => cite)).common,
            ),
        ],
        lines: (block) => [
            heading(block.title),
            block.y_label,
            grid(linesTable(block)),
            foot([block.note, omitted(block)], block.cite),
        ],
        scatter: (block) => [
            heading(block.title),
            grid(scatterTable(block)),
            foot(
                [block.note, omitted(block)],
                sourcing(block.points.map(({ cite }) => cite)).common,
            ),
        ],
        heatmap: (block) => [
            heading(block.title),
            grid(heatmapTable(block)),
            foot([block.note], block.cite),
        ],
        table: (block) => {
            const { common } = sourcesIn(block);
            const table = gridTable(block, ({ text, cite }, naming) =>
                cite && common?.includes(cite)
                    ? ""
                    : after(cite, { ...backedIn(text), ...naming }),
            );
            return [
                heading(block.title),
                grid(table),
                foot([block.note, omitted(block)], common),
            ];
        },
        flow: (block) => [
            heading(block.title),
            grid(flowTable(block)),
            foot(
                [block.note],
                block.nodes.flatMap(({ cite }) => cite ?? []),
            ),
        ],
        timeline: (block) => [
            heading(block.title),
            bullets(
                block.items.map(
                    ({ date, title, detail, paper, cite }) =>
                        `**${date}** ${title}` +
                        (detail && s.colon + detail) +
                        after(cite, {
                            says: detail,
                            of: paper,
                            beside: [title],
                        }),
                ),
            ),
            omitted(block),
        ],
        tree: ({ title, root }) => [heading(title), tree(root)],
        papers: (block) => [
            heading(block.title),
            bullets(
                block.items.map(
                    ({ paper, reason, cite }) =>
                        linked(context, paper) +
                        (reason && s.colon + reason) +
                        after(cite, { says: reason, of: paper }),
                ),
            ),
            omitted(block),
        ],
        quote: ({ text, translation, cite }) => {
            const paper = paperOf(context, cite.paper);
            const from = [
                paper && shortName(paper),
                cite.found ? placeOf(cite) : s.missing,
            ];
            return [
                [text, translation, s.by(from.filter(Boolean).join(" "))]
                    .filter(Boolean)
                    .map((part) => `> ${part.replace(/\s*\n\s*/g, " ")}`)
                    .join("\n>\n"),
            ];
        },
        callout: ({ tone, title, text, cites }) => [
            `**${[s.tones[tone], title].filter(Boolean).join(s.colon)}**`,
            marked(text, cites),
        ],
        equation: ({ title, latex, terms, text, cite }) => [
            heading(title),
            `$$\n${latex}\n$$`,
            bullets(
                terms.map(
                    ({ symbol, meaning }) => `$${symbol}$${s.colon}${meaning}`,
                ),
            ),
            text,
            foot([], cite),
        ],
        explorer: (block) => [
            heading(block.title),
            block.text,
            grid(explorerTable(block, givenOf(block))),
            foot([s.derived], block.cite),
        ],
        figure: ({ paper, text }) => {
            const card = paperOf(context, paper);
            return [heading(text), card && s.figureIn(shortName(card))];
        },
    };
    return (block: Block): string =>
        paragraphs((write[block.type] as (block: Block) => Parts)(block));
}

/** 一篇内容的 Markdown。论文的名字写不写，和页面上的页码标签一样 */
export function markdownOf(
    blocks: readonly Block[],
    context: BlockContext,
): string {
    const mixed = isMixed(blocks, context);
    const opening = openingOf(blocks);
    return paragraphs(
        blocks.map((block, i) =>
            writer({
                ...context,
                ...introduced(block, context.papers),
                mixed,
                plain: !mixed && i > opening,
            })(block),
        ),
    );
}
