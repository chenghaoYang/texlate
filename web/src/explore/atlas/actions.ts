// 对选中的东西能做什么：信息栏、右键菜单与快捷键共用这几个动作。

import { navigate } from "../../router";
import { toast } from "../../stores/toastStore";
import type { MenuEntry } from "../../ui/menu";
import { isSaved, openPaper, peekPaper, toggleSaved } from "../papers";
import { byStanding, type Gap, type Isle, type Paper } from "./chart";
import type { Model } from "./model";
import { s } from "./strings";

/** 一次提问最多带几篇论文，与提问页一致 */
const ASK_LIMIT = 12;

/** 带着论文去提问；超出上限时留下最有代表性的，并说明 */
export function ask(papers: readonly Paper[], question?: string): void {
    const scope = [...papers]
        .sort(byStanding)
        .slice(0, ASK_LIMIT)
        .map(({ key }) => key);
    if (papers.length > ASK_LIMIT) toast.ok(s.askLimit(ASK_LIMIT));
    navigate({ page: "ask", question, scope });
}

export const askIsle = (isle: Isle): void =>
    navigate({
        page: "ask",
        question: s.isleAskText(isle.name),
        scope: isle.papers.slice(0, ASK_LIMIT).map(({ key }) => key),
    });

export const askGap = (gap: Gap): void => ask(gap.papers, gap.question);

export const compare = (papers: readonly Paper[]): void =>
    ask(papers, s.compareAsk);

/** 库里的接着读，库外的去翻译 */
export const readOn = ({ card }: Paper): void =>
    navigate(
        card.task_id
            ? { page: "reader", taskId: card.task_id }
            : { page: "home", arxivId: card.arxiv_id },
    );

const copyLink = async (id: string): Promise<void> => {
    try {
        await navigator.clipboard.writeText(`https://arxiv.org/abs/${id}`);
        toast.ok(s.copied);
    } catch {
        toast.err(s.copyFailed);
    }
};

export function paperMenu(paper: Paper, model: Model): MenuEntry[] {
    const { card } = paper;
    const chosen = model.chosen();
    return [
        {
            label: card.task_id ? s.read : s.translate,
            icon: card.task_id ? "bookOpen" : "translate",
            keys: card.task_id ? "↩" : undefined,
            run: () => readOn(paper),
        },
        {
            label: s.peek,
            icon: "eye",
            keys: "␣",
            run: () => peekPaper(card),
        },
        ...(card.task_id
            ? []
            : [
                  {
                      label: isSaved(card) ? s.unsave : s.save,
                      icon: "bookmark" as const,
                      keys: "S",
                      run: () => void toggleSaved(card),
                  },
              ]),
        { label: s.ask, icon: "ask", run: () => ask([paper]) },
        "-",
        {
            label: chosen.includes(paper) ? s.dropOne : s.addOne,
            icon: chosen.includes(paper) ? "minus" : "plus",
            run: () => model.toggle(paper),
        },
        ...(card.arxiv_id
            ? [
                  {
                      label: s.copyLink,
                      icon: "link" as const,
                      run: () => void copyLink(card.arxiv_id),
                  },
              ]
            : []),
    ];
}

export const groupMenu = (
    papers: readonly Paper[],
    model: Model,
): MenuEntry[] => [
    { label: s.compare, icon: "versus", run: () => compare(papers) },
    { label: s.askThese, icon: "ask", run: () => ask(papers) },
    "-",
    {
        label: s.clearChosen,
        icon: "close",
        keys: "⎋",
        run: () => model.setChoice(undefined),
    },
];

export { openPaper, peekPaper, toggleSaved };
