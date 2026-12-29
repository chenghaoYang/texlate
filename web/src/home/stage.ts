// 台上的事：认出来等着翻译的论文、正在提交哪一篇，以及台上正在翻译的那一篇。
// 放在模块里，去别的页面再回来时还在。

import { batch } from "solid-js";
import { createStore } from "solid-js/store";
import {
    api,
    ApiError,
    apiErrText,
    isTerminal,
    type TaskSnapshot,
} from "../api/client";
import { canonArxivKey } from "../arxivId";
import { colonJoin, listJoin } from "../i18n";
import { canRead } from "../library";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { isDocKind } from "../taskFiles";
import { forgetKey, langOf, modelMissing, plan, type Plan } from "./choices";
import { blankFace, faceOfArxiv, lookUp, type Face, type Found } from "./face";
import { isShared, readFile, refusal } from "./readFile";
import { s } from "./strings";

/** 等着翻译的一篇：从编号认的有 arxivId，从文件认的有 file */
export interface Item {
    id: number;
    arxivId?: string;
    file?: File;
    face: Face;
    /** 还在认是哪篇 */
    looking: boolean;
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
    /** 正在提交哪一篇，是这一回的第几篇 */
    sending?: { id: number; at: number; percent?: number };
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
    sending: undefined,
    task: "",
    needsKey: false,
    notice: "",
};
const [stage, setStage] = createStore<Stage>({ ...EMPTY });
export { stage };

/** 从头开始，测试用 */
export const resetStage = (): void => setStage({ ...EMPTY, items: [] });

export const say = (notice: string): void => setStage({ notice });

// ---------------------------------------------------------------- 认论文

let count = 0;
const change = (id: number, patch: Partial<Item>): void =>
    setStage("items", (item) => item.id === id, patch);

const frontItem = (): Item | undefined =>
    stage.items.find((item) => item.id === stage.front) ?? stage.items.at(-1);
export { frontItem as front };
export const bringForward = (id: number): void => setStage({ front: id });

const samePaper = (a?: string | null, b?: string | null): boolean =>
    !!a && !!b && canonArxivKey(a) === canonArxivKey(b);

/** 放到台上。正在翻译的那篇让位，它在下面的清单里继续 */
function place(items: Item[]): void {
    batch(() => {
        setStage("items", (list) => [...list, ...items]);
        setStage({
            front: items[0].id,
            adding: false,
            task: "",
            needsKey: false,
            notice: "",
        });
    });
}

/** 提交到一半时不再收新的，免得分不清哪些已经送走 */
function refuseWhileSending(): boolean {
    if (stage.sending) say(s.busy);
    return !!stage.sending;
}

/** 同一篇、同一种语言里正在译的那次，其次是最近译好的 */
function editionOf(arxivId: string): TaskSnapshot | undefined {
    const editions = taskStore.state.tasks.filter(
        (task) =>
            samePaper(task.arxiv_id, arxivId) &&
            (!task.target_lang || task.target_lang === langOf()),
    );
    return (
        editions.find((task) => !isTerminal(task.status)) ??
        editions
            .filter(canRead)
            .sort((a, b) => b.created_at - a.created_at)
            .at(0)
    );
}

export function take(ids: readonly string[]): void {
    if (refuseWhileSending()) return;
    // 只给了一篇、它又正在翻译：直接接上那一次的进度
    const running = ids.length === 1 && editionOf(ids[0]);
    if (running && !isTerminal(running.status) && !stage.items.length)
        return show(running.task_id);
    const fresh: Item[] = [];
    for (const arxivId of ids) {
        const known = stage.items.find((item) =>
            samePaper(item.arxivId, arxivId),
        );
        if (known) setStage({ front: known.id, adding: false, notice: "" });
        else
            fresh.push({
                id: ++count,
                arxivId,
                // 库里有的先写上题目，不用等 arXiv 回答
                face: blankFace(editionOf(arxivId)?.title ?? ""),
                looking: true,
            });
    }
    if (!fresh.length) return;
    place(fresh);
    for (const { id, arxivId } of fresh)
        lookUp(arxivId!).then(
            (paper) => change(id, { face: faceOfArxiv(paper), looking: false }),
            () => change(id, { looking: false }),
        );
}

export function takeFiles(files: readonly File[]): void {
    if (!files.length || refuseWhileSending()) return;
    const refused = files.filter((file) => refusal(file));
    const fresh = files
        .filter((file) => !refused.includes(file))
        .map((file): Item => ({
            id: ++count,
            file,
            face: blankFace(file.name.replace(/(?:\.share)?\.[^.]+$/, "")),
            looking: true,
        }));
    if (fresh.length) place(fresh);
    if (refused.length)
        say(
            colonJoin(
                listJoin(refused.map((file) => file.name)),
                refusal(refused[0]),
            ),
        );
    for (const item of fresh) void read(item);
}

/** 先看文件里写着什么；印着 arXiv 编号的，再去 arXiv 上问全 */
async function read({ id, file, face }: Item): Promise<void> {
    const { arxivId, ...seen } = await readFile(file!).catch((): Found => ({}));
    const mine: Face = { ...face, ...seen, title: seen.title || face.title };
    if (!arxivId) return change(id, { face: mine, looking: false });
    change(id, { face: mine });
    // 分享包照样导入，编号只用来认出是哪篇
    const own = isShared(file!) || undefined;
    try {
        const paper = faceOfArxiv(await lookUp(arxivId));
        change(id, {
            arxivId: own ? undefined : arxivId,
            face: {
                ...paper,
                cover: mine.cover,
                pages: mine.pages ?? paper.pages,
            },
            looking: false,
        });
    } catch {
        change(id, { looking: false });
    }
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
export const addMore = (adding = true): void => setStage({ adding });

// ---------------------------------------------------------------- 已经有的译本

/** 这一篇已经有的译本，或正在译的那次。说了只译这个文件时不算 */
export const existingOf = ({ arxivId, own }: Item): TaskSnapshot | undefined =>
    arxivId && !own ? editionOf(arxivId) : undefined;

/** 按下按钮就会翻译的那些；已经译好的不算，除非说了另译一版 */
export const wanted = (items: Item[] = stage.items): Item[] =>
    items.filter((item) => item.again || !existingOf(item));

// ---------------------------------------------------------------- 提交

/** 台上任务原来的样子，译稿出来之前用它当首页 */
const faces = new Map<string, Face>();
export const faceOf = (taskId: string): Face | undefined => faces.get(taskId);

async function send(item: Item, made: Plan): Promise<string> {
    const { arxivId, file, own, again, face } = item;
    const onProgress = (loaded: number, total: number) =>
        setStage(
            "sending",
            (now) =>
                now && { ...now, percent: Math.round((loaded / total) * 100) },
        );
    const { task_id } = await (arxivId && !own
        ? api.translate(arxivId, made.arxiv(again), made.byok)
        : isShared(file!)
          ? api.shareImport(file!, made.shared, made.byok, onProgress)
          : api.upload(
                file!,
                { ...made.upload, title: face.title },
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

/**
 * 依次提交，一篇没成不影响后面的，还没轮到的随时可以拿走。送走一篇，台上就少一篇，
 * 它在下面的清单里继续；全部送走后第一篇回到台上。没成的留在台上，写着各自的原因。
 */
export async function start(): Promise<void> {
    const queue = wanted();
    if (stage.sending || !queue.length) return;
    if (modelMissing()) return say(s.needModel);
    const made = plan();
    /** 已经开始翻译的：items 里的 id 对任务编号 */
    const started = new Map<number, string>();
    let needsKey = false;
    let at = 0;
    setStage({ needsKey: false, notice: "" });
    for (const item of queue) {
        const { items } = stage;
        // 前面几篇提交的时候，这一篇被拿走了
        if (!items.some(({ id }) => id === item.id)) continue;
        at += 1;
        batch(() => {
            setStage({
                items: items.filter(({ id }) => !started.has(id)),
                front: item.id,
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
        started.set(item.id, id);
        faces.set(id, item.face);
        await follow(id, item.arxivId);
    }
    const [first = ""] = started.values();
    const { items } = stage;
    const left = items.filter(({ id }) => !started.has(id));
    const failed = left.some(({ problem }) => problem);
    // 用过的密钥不留着；有没成的还要用它再试
    if (!failed) forgetKey();
    setStage({
        sending: undefined,
        items: failed ? left : [],
        front: (left.find(({ problem }) => problem) ?? left[0])?.id ?? 0,
        task: failed ? "" : first,
        adding: false,
        needsKey,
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
