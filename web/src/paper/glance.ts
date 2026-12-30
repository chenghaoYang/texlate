// 速览要显示的内容。名片上有的一打开就在；首页、精读里的数字和论文原图另外取。
// 旁边几篇提前取好，换过去不用等。关掉速览就全部放下，下次打开再取新的。

import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import {
    api,
    type AxOverview,
    type InsightState,
    type PaperCard,
    type PaperDetail,
    type PaperFigure,
    type StatsBlock,
} from "../api/client";
import { onlyOnAlphaxiv } from "../explore/papers";

/** 首页的两面：译文与原文 */
export type Side = "zh" | "en";
export type KeyNumber = StatsBlock["items"][number];

export interface Glance {
    /** 更全的名片，带作者与机构 */
    paper?: PaperCard;
    /** 摘要还没有取到时，说明原因的一句话 */
    note?: string;
    /** 推荐理由里提到的论文，按键查 */
    known: Record<string, PaperCard>;
    numbers: KeyNumber[];
    figures: PaperFigure[];
    /** 有哪几面的首页 */
    sides: Side[];
}

/** 后到的内容会推着眼前的文字走，过了这么久还没来的这次就不显示了，毫秒 */
const PATIENCE = 400;
/** 解码后的首页一张约 6 MB，只留最近的这些 */
const KEPT_PAGES = 24;
const MOST_NUMBERS = 4;

const [glances, setGlances] = createStore<Record<string, Glance>>({});
/** alphaXiv 的导读。要问三次才拿得到，只取眼前这篇的，到了就接在最后 */
const [guides, setGuides] = createStore<Record<string, AxOverview["summary"]>>(
    {},
);
/** 解码好的首页，直接放进版面；null 是这一面没有 */
const [pages, setPages] = createStore<Record<string, HTMLImageElement | null>>(
    {},
);
/** 想看哪一面；换篇和再次打开时都沿用 */
export const [side, setSide] = createSignal<Side>("zh");

/** 发过的请求，同一份内容只取一次 */
const asked = new Map<string, Promise<void>>();
/** 每次关掉加一，之前发出的请求回来后作废 */
let round = 0;

function once(name: string, ask: () => Promise<void>): Promise<void> {
    let task = asked.get(name);
    if (!task) asked.set(name, (task = ask()));
    return task;
}

/** 关掉速览时调用 */
export function forget(): void {
    round++;
    asked.clear();
    setGlances(reconcile({}));
    setGuides(reconcile({}));
    setPages(reconcile({}));
}

// ---------------------------------------------------------------- 首页

/** 一面首页的地址，px 是高度的像素数；没收进论文库、或没有版面的论文没有首页 */
const pageUrl = ({ task_id, image }: PaperCard, face: Side, px: number) =>
    task_id && image ? `${image}&side=${face}&px=${px}` : "";

/** 先看想看的那一面，没有再看另一面 */
const facesOf = (paper: PaperCard, px: number): string[] =>
    (side() === "zh" ? (["zh", "en"] as const) : (["en", "zh"] as const))
        .map((face) => pageUrl(paper, face, px))
        .filter(Boolean);

const fetchPage = (url: string): Promise<void> =>
    once(url, async () => {
        const mine = round;
        const image = new Image();
        image.alt = "";
        image.draggable = false;
        // 写明像素密度，图不够大时按原样缩小显示，不拉大
        image.srcset = `${url} ${window.devicePixelRatio || 1}x`;
        let page: HTMLImageElement | null = image;
        try {
            await image.decode();
        } catch {
            page = null;
        }
        if (mine !== round) return;
        setPages(url, page);
        const [oldest, ...rest] = Object.keys(pages);
        if (rest.length < KEPT_PAGES) return;
        asked.delete(oldest);
        setPages(oldest, undefined!);
    });

async function fetchFace(paper: PaperCard, px: number): Promise<void> {
    for (const url of facesOf(paper, px)) {
        await fetchPage(url);
        if (pages[url]) return;
    }
}

/** 该放哪张首页。undefined 是还在取，null 是没有首页 */
export function pageOf(
    paper: PaperCard,
    px: number,
): HTMLImageElement | null | undefined {
    for (const url of facesOf(paper, px)) {
        const page = pages[url];
        if (page !== null) return page;
    }
    return null;
}

/** 两面都取好，切换时不用等 */
export async function fetchFaces(paper: PaperCard, px: number): Promise<void> {
    const { sides } = glances[paper.key] ?? { sides: [] };
    for (const face of sides) await fetchPage(pageUrl(paper, face, px));
}

// ---------------------------------------------------------------- 文字与图

/** 精读里的关键数字。引文对不上原文的不拿出来；只剩一个时也不单独摆 */
export function keyNumbers({ reading }: InsightState): KeyNumber[] {
    const found = (reading?.sections ?? [])
        .filter((section) => section.name === "numbers")
        .flatMap((section) => section.blocks)
        .flatMap((block) => (block.type === "stats" ? block.items : []))
        .filter((item) => item.cite?.found !== false);
    return found.length > 1 ? found.slice(0, MOST_NUMBERS) : [];
}

const fetchGlance = (paper: PaperCard): Promise<void> =>
    once(paper.key, async () => {
        const mine = round;
        const id = paper.task_id;
        const found: Glance = {
            known: {},
            numbers: [],
            figures: [],
            sides: [],
        };
        const publish = () => {
            const known = { ...found.known };
            if (mine === round) setGlances(paper.key, { ...found, known });
        };
        const learn = (answer: PaperDetail) => {
            found.paper = answer.paper;
            found.note = answer.note;
            for (const { paper: near } of answer.related)
                found.known[near.key] = near;
        };
        // 只在 alphaXiv 发布的，手头的名片就是全部
        const detail = onlyOnAlphaxiv(paper)
            ? Promise.resolve()
            : api.paperDetail(paper.key).then(learn);
        // 哪一样取不到，就只是少显示那一样
        const answers: Promise<unknown>[] = [detail];
        if (id)
            answers.push(
                api.getInsight(id).then((state) => {
                    found.numbers = keyNumbers(state);
                }),
                api.figures(id).then(({ figures }) => {
                    found.figures = figures;
                }),
                api.snapshot(id).then(({ artifacts }) => {
                    found.sides = (["zh", "en"] as const).filter(
                        (face) => artifacts[`${face}_pdf`],
                    );
                }),
            );
        await Promise.race([
            Promise.allSettled(answers),
            new Promise((resolve) => setTimeout(resolve, PATIENCE)),
        ]);
        publish();
        // 眼前只有题目时没有文字可推，摘要再晚也补上；没见过的论文要现去取
        if (!found.paper && !paper.summary && !paper.abstract)
            void detail.then(publish, () => {});
    });

/** 取到的内容；还没取到时没有 */
export const glanceOf = (paper: PaperCard): Glance | undefined =>
    glances[paper.key];

/** 收进论文库的有精读，不用导读 */
export const fetchGuide = (paper: PaperCard): Promise<void> =>
    once(`guide ${paper.key}`, async () => {
        const mine = round;
        if (paper.task_id || !paper.arxiv_id) return;
        const found = await api
            .discoverOverview(paper.arxiv_id)
            .catch(() => undefined);
        if (mine === round && found?.available)
            setGuides(paper.key, found.summary);
    });

const GUIDE = ["originalProblem", "solution", "results"] as const;
export interface GuidePart {
    name: (typeof GUIDE)[number];
    points: string[];
}
/** 解决什么问题、怎么做、得到什么。外站给的内容说变就变，不是一条条文字的那段不列 */
export const guideOf = (paper: PaperCard): GuidePart[] =>
    GUIDE.flatMap((name) => {
        const written: unknown = guides[paper.key]?.[name];
        const points = (Array.isArray(written) ? written : []).filter(
            (one): one is string => typeof one === "string" && !!one.trim(),
        );
        return points.length ? [{ name, points }] : [];
    });

// ---------------------------------------------------------------- 一篇

export const isReady = (paper: PaperCard, px: number): boolean =>
    !!glanceOf(paper) && pageOf(paper, px) !== undefined;

/** 把一篇要显示的都取好 */
export async function prepare(paper: PaperCard, px: number): Promise<void> {
    await Promise.all([fetchFace(paper, px), fetchGlance(paper)]);
}
