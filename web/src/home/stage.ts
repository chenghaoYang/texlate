// 台上的事：认出来等着翻译的论文、正在提交哪一篇，以及台上正在翻译的那一篇。
// 放在模块里，去别的页面再回来时还在。

import { batch, createEffect, createRoot, untrack } from "solid-js";
import { createStore } from "solid-js/store";
import {
    api,
    ApiError,
    apiErrText,
    isTerminal,
    type TaskSnapshot,
} from "../api/client";
import { arxivVersion, canonStrip, isSameArxiv } from "../arxivId";
import { colonJoin, listJoin } from "../i18n";
import { canRead } from "../library";
import { lookUp } from "../paper/record";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { isDocKind } from "../taskFiles";
import { forgetKey, langOf, modelMissing, plan, type Plan } from "./choices";
import {
    blankFace,
    faceOfArxiv,
    type Face,
    type Found,
    type Known,
} from "./face";
import { readFile, refusal } from "./readFile";
import { s } from "./strings";

/** 等着翻译的一篇，来自一个编号或一个文件 */
export interface Item {
    id: number;
    /** 给出的，或印在文件上的编号。译过没有、走哪条路都只看它，不等 arXiv 回答 */
    arxivId?: string;
    file?: File;
    face: Face;
    /** 还在认是哪篇：读文件，或等 arXiv 说出题目 */
    looking: boolean;
    /** 别人分享的译文包，照原样导入 */
    shared?: boolean;
    /** 文件上印着 arXiv 编号，但只译这个文件，不去取源码 */
    own?: boolean;
    /** 已经有译本，留着它另译一版 */
    again?: boolean;
    /** 没有提交成功的原因 */
    problem?: string;
}

interface Stage {
    items: Item[];
    /** 台上摆着 items 里的哪一篇 */
    front: number;
    /** 已经有论文了，再把输入框请回来 */
    adding: boolean;
    /** 说过开始了，还有文件没读完 */
    waiting: boolean;
    /** 正在提交哪一篇，是这一回的第几篇 */
    sending?: { id: number; at: number; percent?: number };
    /** 说过开始以后又来的，等这一回提交完再上台 */
    later: Item[];
    /** 台上正在翻译或刚译完的任务 */
    task: string;
    /** 渠道没有接受密钥，等用户填一个 */
    needsKey: boolean;
    /** 刚才那一下为什么没成，写在输入框下面 */
    notice: string;
}

const EMPTY: Stage = {
    items: [],
    front: 0,
    adding: false,
    waiting: false,
    sending: undefined,
    later: [],
    task: "",
    needsKey: false,
    notice: "",
};
const [stage, setStage] = createStore<Stage>({ ...EMPTY });
export { stage };

/** 从头开始，测试用 */
export const resetStage = (): void =>
    setStage({ ...EMPTY, items: [], later: [] });

export const say = (notice: string): void => setStage({ notice });

// ---------------------------------------------------------------- 认论文

let count = 0;
const change = (id: number, patch: Partial<Item>): void =>
    setStage("items", (item) => item.id === id, patch);

/** 已经送走的论文原来的样子，键是任务编号；译稿出来之前用它当首页 */
const [faces, setFaces] = createStore<Record<string, Face>>({});
export const faceOf = (taskId: string): Face | undefined => faces[taskId];
/** 送走的那些：items 里的 id 对任务编号 */
const sent = new Map<number, string>();

/** 又知道了些什么：题目、作者或首页图。论文这时可能已经送走了 */
function dress(id: number, known: (face: Face) => Partial<Face>): void {
    const task = sent.get(id);
    if (task) setFaces(task, known);
    else setStage("items", (item) => item.id === id, "face", known);
}

const frontItem = (): Item | undefined =>
    stage.items.find((item) => item.id === stage.front) ?? stage.items.at(-1);
export { frontItem as front };
export const bringForward = (id: number): void => setStage({ front: id });

/** 说过开始了：正在提交，或等文件读完就提交 */
export const committed = (): boolean => stage.waiting || !!stage.sending;

/**
 * 放到台上，随即去认。正在翻译的那篇让位，它在下面的清单里继续。说过开始以后来的
 * 先收着，那一声不是对它们说的。
 */
function place(items: Item[]): void {
    if (!items.length) return;
    if (committed()) return setStage("later", (list) => [...list, ...items]);
    batch(() => {
        setStage("items", (list) => [...list, ...items]);
        setStage({ front: items[0].id, adding: false, task: "", notice: "" });
    });
    void learn(items);
}

function admit(): void {
    const later = [...stage.later];
    setStage({ later: [] });
    place(later);
}

/** 同一篇、同一种语言里正在译的那次，其次是要的那一版，再其次是最近译好的 */
function editionOf(arxivId: string): TaskSnapshot | undefined {
    const editions = taskStore.state.tasks.filter(
        (task) =>
            isSameArxiv(task.arxiv_id, arxivId) &&
            (!task.target_lang || task.target_lang === langOf()),
    );
    const done = editions
        .filter(canRead)
        .sort((a, b) => b.created_at - a.created_at);
    const version = arxivVersion(arxivId);
    const asked =
        version && done.find((task) => arxivVersion(task.arxiv_id) === version);
    return (
        editions.find((task) => !isTerminal(task.status)) || asked || done.at(0)
    );
}

/** 已经知道题目的当场写上，缺的页数等 arXiv 回答 */
export function take(papers: readonly Known[]): void {
    // 只给了一篇、它又正在翻译：直接接上那一次的进度
    const running = papers.length === 1 && editionOf(papers[0].arxivId);
    if (running && !isTerminal(running.status) && !stage.items.length)
        return show(running.task_id);
    const fresh: Item[] = [];
    for (const { arxivId, face } of papers) {
        const same = (item: Item) => isSameArxiv(item.arxivId, arxivId);
        const known = stage.items.find(same);
        if (known) setStage({ front: known.id, adding: false, notice: "" });
        else if (!stage.later.some(same))
            fresh.push({
                id: ++count,
                arxivId,
                face: { ...blankFace(), ...face },
                looking: !face?.title,
            });
    }
    place(fresh);
}

export function takeFiles(files: readonly File[]): void {
    const refused = files.filter((file) => refusal(file));
    place(
        files
            .filter((file) => !refused.includes(file))
            .map((file) => ({
                id: ++count,
                file,
                face: blankFace(),
                looking: true,
            })),
    );
    if (refused.length)
        say(
            colonJoin(
                listJoin(refused.map((file) => file.name)),
                refusal(refused[0]),
            ),
        );
}

/** 这一批文件都读完，再把认出的编号合在一起去问题目与作者 */
async function learn(items: readonly Item[]): Promise<void> {
    const ids = await Promise.all(
        items.map((item) => (item.file ? read(item) : item.arxivId)),
    );
    await Promise.all(
        items.map(async ({ id, file }, at) => {
            const paper = ids[at] && (await lookUp(ids[at]));
            if (paper)
                dress(id, ({ pages }) => {
                    const known = faceOfArxiv(paper);
                    // 文件自己数得出页数；作者在 arXiv 上不一定写
                    return { ...known, pages: pages ?? known.pages };
                });
            if (!file) change(id, { looking: false });
        }),
    );
}

/** 读出编号当场记下。译文包不记：它照原样导入，编号只用来查题目 */
async function read({ id, file }: Item): Promise<string | undefined> {
    const { arxivId, shared, cover, ...seen } = await readFile(file!).catch(
        (): Found => ({}),
    );
    dress(id, () => seen);
    change(id, {
        arxivId: shared ? undefined : arxivId,
        shared,
        looking: false,
    });
    cover?.then(
        (image) => dress(id, () => ({ cover: image })),
        () => {},
    );
    return arxivId;
}

const forgetCover = ({ face }: Item): void => {
    if (face.cover) URL.revokeObjectURL(face.cover);
};

export function drop(id: number): void {
    const at = stage.items.findIndex((item) => item.id === id);
    if (at < 0) return;
    forgetCover(stage.items[at]);
    const next = stage.items[at + 1] ?? stage.items[at - 1];
    setStage({
        items: stage.items.filter((item) => item.id !== id),
        front: frontItem()?.id === id ? (next?.id ?? 0) : stage.front,
        needsKey: false,
        notice: "",
    });
}

export function dropAll(): void {
    stage.items.forEach(forgetCover);
    setStage({ items: [], adding: false, needsKey: false, notice: "" });
}

export const setAgain = (id: number, again: boolean): void =>
    change(id, { again });
export const setOwn = (id: number, own: boolean): void => change(id, { own });
/** 选译哪一版，0 是译最新的。库里译的是别的版本时，选了就是要另译一份 */
export function setVersion(id: number, version: number): void {
    const item = stage.items.find((one) => one.id === id);
    if (!item?.arxivId) return;
    const { base } = canonStrip(item.arxivId);
    const arxivId = version ? `${base}v${version}` : base;
    const done = editionOf(arxivId);
    const other =
        !!done && !!version && arxivVersion(done.arxiv_id) !== version;
    change(id, { arxivId, again: item.again || other });
}
export const addMore = (adding = true): void => setStage({ adding });

// ---------------------------------------------------------------- 已经有的译本

/** 这一篇已经有的译本，或正在译的那次。说了只译这个文件时不算 */
export const existingOf = ({ arxivId, own }: Item): TaskSnapshot | undefined =>
    arxivId && !own ? editionOf(arxivId) : undefined;

/** 题目：文件里写的、arXiv 说的，或库里那一版的；都不知道时为空 */
export const titleOf = ({ face, arxivId }: Item): string =>
    face.title || (arxivId && editionOf(arxivId)?.title) || "";

/** 没有题目时用文件名或编号来叫它 */
export const nameOf = (item: Item): string =>
    titleOf(item) ||
    (item.file?.name.replace(/(?:[.-]share\.zip|\.[^.]+)$/i, "") ??
        s.arxiv(item.arxivId!));

/** 按下按钮就会翻译的那些；已经译好的不算，除非说了另译一版 */
export const wanted = (items: Item[] = stage.items): Item[] =>
    items.filter((item) => item.again || !existingOf(item));

// ---------------------------------------------------------------- 提交

async function send(item: Item, made: Plan): Promise<string> {
    const { arxivId, file, own, shared, again } = item;
    const onProgress = (loaded: number, total: number) =>
        setStage(
            "sending",
            (now) =>
                now && { ...now, percent: Math.round((loaded / total) * 100) },
        );
    const { task_id } = await (arxivId && !own
        ? api.translate(arxivId, made.arxiv(again), made.byok)
        : shared
          ? api.shareImport(file!, made.shared, made.byok, onProgress)
          : api.upload(
                file!,
                { ...made.upload, title: nameOf(item) },
                made.byok,
                onProgress,
            ));
    return task_id;
}

/** 服务说同一篇已经在翻译时，给出那一次的编号 */
const runningIn = (cause: unknown): string | undefined =>
    cause instanceof ApiError && cause.status === 409
        ? (cause.taskId ?? /t_[0-9a-f]{16}/.exec(cause.detail)?.[0])
        : undefined;

const wantsKey = (cause: unknown): boolean =>
    cause instanceof ApiError &&
    (cause.code === "auth_required" || cause.status === 401);

/** 登记观测并把它的第一份快照放进任务列表 */
async function follow(taskId: string, arxivId?: string): Promise<void> {
    taskStore.track(taskId, { arxivId });
    try {
        taskStore.upsert(await api.snapshot(taskId));
    } catch {
        await taskStore.refresh();
    }
}

/** 还能从台上拿走的：没在提交时是全部，提交时是还没轮到的 */
const upcoming = (): Item[] =>
    stage.items.slice(
        stage.items.findIndex((item) => item.id === stage.sending?.id) + 1,
    );
export const removable = (item: Item): boolean => upcoming().includes(item);
/** 这一回一共提交几篇，中途拿走的不算 */
export const sendingTotal = (): number =>
    (stage.sending?.at ?? 0) + wanted(upcoming()).length;

/** 说开始。文件没有读完，或论文库还没有读进来，就不知道译过没有，都清楚了才送走 */
export function start(): void {
    if (committed() || !wanted().length) return;
    if (modelMissing()) return say(s.needModel);
    setStage({ waiting: true, needsKey: false, notice: "" });
}

/** 还没送走就反悔 */
export function callOff(): void {
    setStage({ waiting: false });
    admit();
}

const ready = (): boolean =>
    taskStore.state.loaded &&
    !stage.items.some((item) => item.file && item.looking);
createRoot(() =>
    createEffect(() => {
        if (stage.waiting && ready()) untrack(submit);
    }),
);

/**
 * 依次提交，一篇没成不影响后面的，还没轮到的随时可以拿走。送走一篇，台上就少一篇，
 * 它在下面的清单里继续；全部送走后第一篇回到台上。没成的留在台上，写着各自的原因。
 */
async function submit(): Promise<void> {
    const queue = wanted();
    // 读完才知道都译过了
    if (!queue.length) return callOff();
    const made = plan();
    let first = "";
    let needsKey = false;
    let at = 0;
    for (const item of queue) {
        const { items } = stage;
        // 前面几篇提交的时候，这一篇被拿走了
        if (!items.some(({ id }) => id === item.id)) continue;
        at += 1;
        batch(() => {
            setStage({
                items: items.filter(({ id }) => !sent.has(id)),
                front: item.id,
                waiting: false,
                sending: { id: item.id, at },
            });
            change(item.id, { problem: undefined });
        });
        let id: string;
        try {
            id = await send(item, made);
        } catch (cause) {
            const running = runningIn(cause);
            if (!running) {
                needsKey ||= wantsKey(cause);
                change(item.id, { problem: apiErrText(cause) });
                continue;
            }
            id = running;
            toast.ok(s.duplicate);
        }
        first ||= id;
        sent.set(item.id, id);
        setFaces(id, { ...item.face, title: titleOf(item) });
        await follow(id, item.arxivId);
    }
    const left = stage.items.filter(({ id }) => !sent.has(id));
    const failed = left.some(({ problem }) => problem);
    // 用过的密钥不留着；有没成的还要用它再试
    if (!failed) forgetKey();
    batch(() => {
        setStage({
            sending: undefined,
            items: failed ? left : [],
            front: (left.find(({ problem }) => problem) ?? left[0])?.id ?? 0,
            task: failed ? "" : first,
            adding: false,
            needsKey,
        });
        admit();
    });
}

// ---------------------------------------------------------------- 台上的任务

export const show = (task: string): void =>
    setStage({ task, adding: false, notice: "", needsKey: false });

/** 台上的任务退回清单，把输入框让出来；还没提交的论文都留着 */
export const leave = (): void =>
    setStage({ task: "", adding: stage.items.length > 0, notice: "" });

export type Phase = "idle" | "ready" | "running" | "done" | "trouble";

export function phase(): Phase {
    if (!stage.task) return stage.items.length ? "ready" : "idle";
    const task = taskStore.task(stage.task);
    if (!task || !isTerminal(task.status)) return "running";
    const whole = task.status === "done" || task.status === "partial";
    return canRead(task) || (whole && isDocKind(task.kind))
        ? "done"
        : "trouble";
}
