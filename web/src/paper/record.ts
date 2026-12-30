// 论文在 arXiv 上的首页信息：题目、作者、日期、页数。翻译页认论文、复制引用都从这里问。

import { api, type ArxivPaper } from "../api/client";

type Papers = Record<string, ArxivPaper>;

/** 这次打开应用后问过的编号。翻译页的输入框里认过一次，放到台上就不用再问 */
const asked = new Map<string, Promise<ArxivPaper | undefined>>();
/** 正要一起问的几篇 */
let round: { ids: string[]; papers: Promise<Papers> } | undefined;

function openRound() {
    const ids: string[] = [];
    const papers = Promise.resolve()
        .then(() => {
            round = undefined;
            return api.arxivPapers(ids);
        })
        .then(
            (answer): Papers => answer.papers,
            (): Papers => ({}),
        );
    return { ids, papers };
}

/**
 * 没有查到或没连上时为空。同一刻要问的合成一次请求：服务端每三秒才能问一次 arXiv，
 * 分开问要排队。
 */
export function lookUp(arxivId: string): Promise<ArxivPaper | undefined> {
    const before = asked.get(arxivId);
    if (before) return before;
    round ??= openRound();
    round.ids.push(arxivId);
    const answer = round.papers.then((papers) => papers[arxivId]);
    asked.set(arxivId, answer);
    void answer.then((paper) => paper || asked.delete(arxivId));
    return answer;
}
