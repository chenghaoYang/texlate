// 星图页的状态：看哪种排列、选中什么、筛出哪一段时间、在找什么。
// 画布、信息栏、时间条、列表和快捷键共用这一份；镜头与区间离开页面后仍记得。

import { batch, createMemo, createSignal } from "solid-js";
import { searchText, searchWords } from "../../library";
import {
    byStanding,
    KINDS,
    otherEnd,
    route,
    type Chart,
    type Gap,
    type Isle,
    type Kind,
    type Paper,
    type Tie,
} from "./chart";
import type { Lens } from "./lenses";

export type Choice =
    | { kind: "papers"; papers: Paper[] }
    | { kind: "isle"; isle: Isle }
    | { kind: "gap"; gap: Gap };

/** 起止月份，两端都算在内 */
export type Span = readonly [number, number];

/** 选中一篇时最多画几条关系 */
export const MOST_TIES = 12;

// 从阅读器返回时，仍停在离开前的排列与区间
const [lens, setLens] = createSignal<Lens>("meaning");
const [span, setSpan] = createSignal<Span>();
const [kinds, setKinds] = createSignal<ReadonlySet<Kind>>(new Set(KINDS));

export function createModel(chart: () => Chart) {
    const [choice, setChoice] = createSignal<Choice>();
    const [hover, setHover] = createSignal<Paper>();
    const [query, setQuery] = createSignal("");
    /** 播放到的月份，可以是小数；没有在播放或停在半途时缺省 */
    const [clock, setClock] = createSignal<number>();

    const chosen = createMemo(() => {
        const now = choice();
        return now?.kind === "papers" ? now.papers : [];
    });

    /** 首尾月份；没有一篇有年月时缺省 */
    const calendar = createMemo((): Span | undefined => {
        const months = chart().papers.flatMap(({ month }) => month ?? []);
        return months.length
            ? [Math.min(...months), Math.max(...months)]
            : undefined;
    });

    const inTime = (paper: Paper): boolean => {
        const range = span();
        const now = clock();
        // 年份不详的论文只在没有按时间筛选时出现
        if (paper.month === undefined) return !range && now === undefined;
        return (
            (!range || (paper.month >= range[0] && paper.month <= range[1])) &&
            (now === undefined || paper.month <= now)
        );
    };
    const present = createMemo(
        () =>
            new Set(
                chart().papers.filter(
                    (paper) => kinds().has(paper.kind) && inTime(paper),
                ),
            ),
    );

    const index = createMemo(() =>
        chart().papers.map((paper) =>
            searchText(
                [
                    paper.title,
                    paper.short,
                    paper.card.nick,
                    paper.card.title,
                    paper.card.arxiv_id,
                    ...paper.card.authors,
                    ...paper.keywords,
                    chart().isles[paper.isle].name,
                ].join(" "),
            ),
        ),
    );
    /** 搜索命中的论文，按代表性排列；没有在搜索时缺省 */
    const matches = createMemo((): Paper[] | undefined => {
        const words = searchWords(query());
        if (!words.length) return undefined;
        return [...present()]
            .filter((paper) =>
                words.every((word) => index()[paper.index].includes(word)),
            )
            .sort(byStanding);
    });

    /** 选中一篇时画出来的关系，从强到弱 */
    const ties = createMemo((): Tie[] => {
        const [paper, more] = chosen();
        if (!paper || more) return [];
        return chart()
            .ties[paper.index].filter((tie) =>
                present().has(otherEnd(tie, paper)),
            )
            .slice(0, MOST_TIES);
    });
    /** 选中两篇时，它们之间最短的一串关系 */
    const path = createMemo((): Tie[] | undefined => {
        const [a, b, more] = chosen();
        return a && b && !more ? route(chart(), a, b) : undefined;
    });

    const choose = (papers: Paper[]) =>
        setChoice(papers.length ? { kind: "papers", papers } : undefined);

    return {
        lens,
        setLens,
        span,
        setSpan,
        kinds,
        toggleKind(kind: Kind) {
            const next = new Set(kinds());
            if (!next.delete(kind)) next.add(kind);
            // 全部关掉等于没有地图可看，改为恢复全部
            setKinds(next.size ? next : new Set(KINDS));
        },
        choice,
        setChoice,
        chosen,
        choose,
        /** ⇧ 或 ⌘ 点按：加入或移出多选 */
        toggle(paper: Paper) {
            choose(
                chosen().includes(paper)
                    ? chosen().filter((item) => item !== paper)
                    : [...chosen(), paper],
            );
        },
        hover,
        setHover,
        query,
        setQuery,
        matches,
        clock,
        setClock,
        calendar,
        present,
        ties,
        path,
        /** 时间与种类的筛选全部撤掉 */
        showAll: () =>
            batch(() => {
                setSpan(undefined);
                setClock(undefined);
                setKinds(new Set(KINDS));
            }),
    };
}

export type Model = ReturnType<typeof createModel>;
