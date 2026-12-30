// 没有故事可讲的一期：论文库还空着，是按选的方向从 arXiv 和 alphaXiv 上找来的。
// 从每排书架的头几篇里升一篇做成大卡，第一屏照样有主次。

import type { Edition, PaperCard, Shelf } from "../../api/client";

export interface Lead {
    id: string;
    format: "lead";
    /** 从哪一排里来的 */
    kind: Shelf["kind"];
    paper: PaperCard;
}

/** 从哪几排里挑，理由越实在的越靠前 */
const FROM: readonly Shelf["kind"][] = [
    "cocited",
    "trending",
    "fresh",
    "similar",
    "bridge",
];
const MOST = 3;
/** 为了挨着的几张颜色不同，最多往后挑到第几篇 */
const REACH = 3;

/** 这一排上的论文，按先后 */
const shelved = (
    { shelves, papers }: Edition,
    kind: Shelf["kind"],
): PaperCard[] =>
    shelves
        .filter((shelf) => shelf.kind === kind)
        .flatMap((shelf) => shelf.papers)
        .flatMap((key) => papers[key] ?? []);

export function leadsOf(edition: Edition): Lead[] {
    const leads: Lead[] = [];
    const differs = ({ art }: PaperCard) =>
        leads.every(({ paper }) => paper.art.hue !== art.hue);
    for (const kind of FROM) {
        const found = shelved(edition, kind);
        const paper = found.slice(0, REACH).find(differs) ?? found[0];
        if (paper && leads.length < MOST)
            leads.push({ id: `lead-${kind}`, kind, format: "lead", paper });
    }
    return leads;
}

/** 读者拿掉了一张，从同一排里补一张；撤销时原来那张回来 */
export const standing = (
    leads: readonly Lead[],
    edition: Edition,
    gone: (paper: PaperCard) => boolean,
): Lead[] =>
    leads.flatMap((lead) => {
        if (!gone(lead.paper)) return lead;
        const paper = shelved(edition, lead.kind).find(
            (one) =>
                !gone(one) && leads.every(({ paper }) => paper.key !== one.key),
        );
        return paper ? { ...lead, paper } : [];
    });

export const sameLeads = (a: readonly Lead[], b: readonly Lead[]): boolean =>
    a.length === b.length &&
    a.every(({ paper }, i) => paper.key === b[i].paper.key);

/** 做成大卡的不再摆上书架 */
export const without = (edition: Edition, leads: readonly Lead[]): Edition =>
    leads.length
        ? {
              ...edition,
              shelves: edition.shelves.map((shelf) => ({
                  ...shelf,
                  papers: shelf.papers.filter((key) =>
                      leads.every(({ paper }) => paper.key !== key),
                  ),
              })),
          }
        : edition;
