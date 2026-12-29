// 对选中的论文能做什么。信息栏、右键菜单、快捷键与命令面板都从这里取，名字和按键因此一致；
// 已入库的论文沿用论文库自己的命令，分组、已读与撤销在两边是同一件事。

import { copyText } from "../../blocks/capture";
import { entriesOf, type Entry } from "../../library/entries";
import {
    ASK_LIMIT,
    chooseGroup,
    paperCommands,
    type At,
} from "../../library/paperCommands";
import { paperOf } from "../../library/shelf";
import { a } from "../../library/strings";
import { linkOf } from "../../paper/menu";
import { navigate } from "../../router";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import type { Command } from "../../ui/commands";
import type { MenuEntry } from "../../ui/menu";
import {
    isSaved,
    openPaper,
    peekPaper,
    toggleSaved,
    type Step,
} from "../papers";
import { byStanding, type Gap, type Isle, type Paper } from "./chart";
import type { Model } from "./model";
import { s } from "./strings";

/** 带着论文去提问；超出上限时留下最有代表性的，并说明 */
export function ask(papers: readonly Paper[], question?: string): void {
    let kept = papers;
    if (papers.length > ASK_LIMIT) {
        kept = [...papers].sort(byStanding).slice(0, ASK_LIMIT);
        toast.ok(s.askLimit(ASK_LIMIT));
    }
    navigate({ page: "ask", question, scope: kept.map(({ key }) => key) });
}

export const askIsle = (isle: Isle): void =>
    navigate({
        page: "ask",
        question: s.isleAskText(isle.name),
        scope: isle.papers.slice(0, ASK_LIMIT).map(({ key }) => key),
    });

export const askGap = (gap: Gap): void => ask(gap.papers, gap.question);

export const compare = (papers: readonly Paper[]): void =>
    ask(papers, a.compareQuestion);

/** 库里的接着读，库外的去翻译 */
export const readOn = ({ card }: Paper): void =>
    navigate(
        card.task_id
            ? { page: "reader", taskId: card.task_id }
            : { page: "home", arxivId: card.arxiv_id },
    );

/** 其中已入库的，写成论文库认得的条目 */
function shelved(papers: readonly Paper[]): Entry[] {
    const ids = new Set(papers.flatMap(({ card }) => card.task_id ?? []));
    if (!ids.size) return [];
    return entriesOf(taskStore.state.tasks, paperOf).filter(({ editions }) =>
        editions.some(({ task_id }) => ids.has(task_id)),
    );
}

/** 有没有能归到分组里的；库外的论文没有分组 */
export const groupable = (papers: readonly Paper[]): boolean =>
    shelved(papers).length > 0;

/** 弹出「移到分组」菜单，只移已入库的那几篇 */
export function regroup(papers: readonly Paper[], at: Element): void {
    const entries = shelved(papers);
    if (entries.length) chooseGroup(entries, at);
}

/** 动作发生在哪里 */
export interface Around {
    /** 下一层菜单从这里弹出 */
    at(): At;
    /** 速览从这里展开 */
    origin(): Element | null;
    /** 速览开着时怎样换到旁边一篇 */
    stroll: Step;
}

/** 对这几篇能做的事，分成几段；眼下做不了的不列 */
export function commandsFor(
    papers: readonly Paper[],
    { at, origin, stroll }: Around,
): Command[][] {
    if (!papers.length) return [];
    const entries = shelved(papers);
    const on = entries.length ? paperCommands(entries, at) : undefined;
    const links = papers.flatMap(({ card }) => linkOf(card) || []);
    const tidy: Command[] = [...(on?.group ?? [])];
    if (links.length)
        tidy.push({
            id: "atlas-link",
            label: a.copyLink(links.length),
            icon: "link",
            keys: "⇧⌘C",
            run: () => void copyText(links.join("\n")),
        });
    if (papers.length > 1)
        return [
            [
                {
                    id: "atlas-compare",
                    label: a.compare(papers.length),
                    icon: "versus",
                    run: () => compare(papers),
                },
                {
                    id: "atlas-ask",
                    label: a.ask(papers.length),
                    icon: "ask",
                    run: () => ask(papers),
                },
            ],
            // 几篇都在库里时才一起标，免得看不出标了哪几篇
            on && entries.length === papers.length
                ? [...on.keep, ...on.read]
                : [],
            tidy,
        ];
    const [paper] = papers;
    const { card } = paper;
    return [
        [
            {
                id: "atlas-open",
                label: a.open,
                icon: "bookOpen",
                keys: "↩",
                // 库外的论文打开就是速览，菜单里不必写两遍
                menu: card.task_id ? undefined : false,
                run: () => openPaper(card, origin(), stroll),
            },
            {
                id: "atlas-peek",
                label: a.peek,
                icon: "eye",
                keys: "␣",
                run: () => peekPaper(card, origin(), stroll),
            },
            ...(card.task_id
                ? []
                : [
                      {
                          id: "atlas-translate",
                          label: s.translate,
                          icon: "translate" as const,
                          run: () => readOn(paper),
                      },
                  ]),
            {
                id: "atlas-ask",
                label: a.ask(1),
                icon: "ask",
                run: () => ask(papers),
            },
        ],
        on
            ? [...on.keep, ...on.read]
            : [
                  {
                      id: "atlas-save",
                      label: s.save,
                      icon: "bookmark",
                      keys: "S",
                      checked: isSaved(card),
                      run: () => void toggleSaved(card),
                  },
              ],
        tidy,
    ];
}

/** 对一座岛能做的事 */
export const isleCommands = (isle: Isle, model: Model): Command[] => [
    {
        id: "atlas-isle-ask",
        label: s.isleAsk,
        icon: "ask",
        run: () => askIsle(isle),
    },
    {
        id: "atlas-isle-all",
        label: s.chooseAll,
        icon: "lasso",
        run: () => model.choose(isle.papers),
    },
];

/** 对一处空白能做的事 */
export const gapCommands = (gap: Gap): Command[] => [
    {
        id: "atlas-gap-ask",
        label: s.gapAsk,
        icon: "ask",
        run: () => askGap(gap),
    },
];

/** 写成菜单：各段之间隔一条线，只在命令面板里出现的不列 */
export const menuOf = (parts: Command[][]): MenuEntry[] =>
    parts
        .map((part) => part.filter(({ menu }) => menu !== false))
        .filter((part) => part.length)
        .flatMap((part, i): MenuEntry[] => (i ? ["-", ...part] : part));
