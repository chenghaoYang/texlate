// 停止一次翻译、接着译，以及没译成时换个办法再来。论文库与翻译页共用。

import {
    api,
    apiErrText,
    ENGINE_NAMES,
    isTerminal,
    type TaskOptions,
    type TaskSnapshot,
    type TranslateOptions,
} from "../api/client";
import { pick } from "../i18n/pick";
import { navigate } from "../router";
import { settingRoute } from "../settings/items";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { perform } from "../stores/undo";
import { showMenu, type MenuItem } from "../ui/menu";
import { entryOf, titleOf } from "./entries";
import { troubleOf } from "./progress";
import { paperOf } from "./shelf";

const s = pick(
    {
        stopped: (n: number, name: string) =>
            `已停止翻译${n === 1 ? `《${name}》` : ` ${n} 篇`}，译好的部分还在`,
        again: "再试一次",
        resume: "接着翻译",
        notAll: (n: number, why: string) => `有 ${n} 篇没能接着翻译：${why}`,
        settings: "去设置填写密钥",
        key: "填写密钥",
        engine: "换个排版引擎…",
        html: "改用网页版翻译",
        auto: "自动选择",
    },
    {
        stopped: (n: number, name: string) =>
            `Stopped translating ${n === 1 ? `“${name}”` : `${n} papers`}. What was done is kept`,
        again: "Try Again",
        resume: "Resume",
        notAll: (n: number, why: string) => `${n} could not be resumed: ${why}`,
        settings: "Add a Key in Settings",
        key: "Add a Key",
        engine: "Try Another Engine…",
        html: "Use the arXiv HTML Version",
        auto: "Automatic",
    },
);

/** 能不能在原来那一条上接着译。因为缺密钥停下的，要等有了能用的模型 */
export const canRerun = (task: TaskSnapshot): boolean =>
    /^(fault|partial|cancelled|interrupted)$/.test(task.status) ||
    (task.status === "needs_auth" && troubleOf(task)?.remedy === "retry");

/** 原样再来一次就可能译成。要换引擎、换原文的和根本译不了的不算 */
export const worthRerun = (task: TaskSnapshot): boolean =>
    canRerun(task) && /^(retry|key)$/.test(troubleOf(task)?.remedy ?? "");

const nameOf = (task: TaskSnapshot): string =>
    titleOf(entryOf(task, paperOf(task.task_id)));

/** 一篇篇来，排队的先后与给出的一致；有没做成的不耽误后面的，交回各自的原因 */
async function each(
    tasks: readonly TaskSnapshot[],
    act: (task: TaskSnapshot) => Promise<unknown>,
): Promise<unknown[]> {
    const failed: unknown[] = [];
    for (const task of tasks)
        await act(task).catch((cause: unknown) => failed.push(cause));
    void taskStore.refresh();
    return failed;
}

async function restart(task: TaskSnapshot, engine?: string): Promise<void> {
    await api.retry(
        task.task_id,
        engine === undefined
            ? undefined
            : { options: engine === "auto" ? {} : { engine } },
    );
    taskStore.resetLive(task.task_id, { pin: false });
    taskStore.patch(task.task_id, {
        status: "queued",
        stage: undefined,
        progress: 0,
        error: null,
    });
}

/**
 * 接着翻译，已译好的段落不重来。engine 缺省时沿用上次的排版引擎，
 * "auto" 表示重新自动挑选。
 */
export async function rerun(
    tasks: readonly TaskSnapshot[],
    engine?: string,
): Promise<void> {
    const failed = await each(tasks, (task) => restart(task, engine));
    if (!failed.length) return;
    const why = apiErrText(failed[0]);
    toast.err(tasks.length === 1 ? why : s.notAll(failed.length, why));
}

/** 停止是立即返回的，任务要等手头这一段收尾；重来之前先等它停稳 */
async function settled(id: string): Promise<void> {
    for (let tries = 0; tries < 20; tries++) {
        const task = await api.snapshot(id);
        if (isTerminal(task.status)) return;
        await new Promise((done) => setTimeout(done, 300));
    }
}

/** 停止翻译。译好的部分留着，撤销就是接着译 */
export function stop(tasks: readonly TaskSnapshot[]): Promise<boolean> {
    /** 几篇里有刚好译完的不算没做成，一篇都没停下才算 */
    const all = async (act: (task: TaskSnapshot) => Promise<unknown>) => {
        const failed = await each(tasks, act);
        if (failed.length === tasks.length) throw failed[0];
    };
    return perform({
        key: `run:${tasks.map((task) => task.task_id).join()}`,
        label: s.stopped(tasks.length, nameOf(tasks[0])),
        undo: () =>
            all(async (task) => {
                await settled(task.task_id);
                await restart(task);
            }),
        redo: () => all((task) => api.cancel(task.task_id)),
    });
}

/** 改从 arXiv 网页版取原文，另起一次翻译并返回它的编号；其余选项照旧 */
export async function viaHtml(task: TaskSnapshot): Promise<string | undefined> {
    if (!task.arxiv_id) return undefined;
    try {
        const { options, glossary, target_lang } = await api.snapshot(
            task.task_id,
        );
        const kept: Partial<TaskOptions> & Record<string, unknown> = {
            ...options,
            source: "html",
        };
        // 这几项只属于原来那一次
        for (const name of ["idempotency_key", "channel_id", "retry_model"])
            delete kept[name];
        const { task_id } = await api.translate(task.arxiv_id, {
            target_lang,
            glossary,
            options: kept,
        } as TranslateOptions);
        taskStore.track(task_id, { arxivId: task.arxiv_id });
        await taskStore.refresh();
        return task_id;
    } catch (cause) {
        toast.err(apiErrText(cause));
        return undefined;
    }
}

const ENGINE_LABEL: Record<string, string> = {
    auto: s.auto,
    "hjfy-pdflatex": "pdfLaTeX",
    xelatex: "XeLaTeX",
};

export const engineMenu = (task: TaskSnapshot): MenuItem[] =>
    ENGINE_NAMES.map((engine) => ({
        label: ENGINE_LABEL[engine] ?? engine,
        checked: engine === task.published_engine,
        run: () => void rerun([task], engine),
    }));

/** 没译成时最该做的那件事；没有能做的就不给按钮。另起了一次翻译时把它的编号交给 follow */
export function remedyOf(
    task: TaskSnapshot,
    follow?: (taskId: string) => void,
): { label: string; run(at: MouseEvent | Element): void } | undefined {
    const trouble = troubleOf(task);
    switch (trouble?.remedy) {
        case "key":
            // 多人部署时设置里没有渠道，密钥在阅读页里临时填写
            return settingsStore.serverMode()
                ? {
                      label: s.key,
                      run: () =>
                          navigate({ page: "reader", taskId: task.task_id }),
                  }
                : {
                      label: s.settings,
                      run: () => navigate(settingRoute("services")),
                  };
        case "engine":
            return {
                label: s.engine,
                run: (at) => showMenu(at, engineMenu(task)),
            };
        case "html":
            return {
                label: s.html,
                run: () => void viaHtml(task).then((id) => id && follow?.(id)),
            };
        case "retry":
            return {
                label: /^(cancelled|interrupted|needs_auth)$/.test(task.status)
                    ? s.resume
                    : s.again,
                run: () => void rerun([task]),
            };
        default:
            return undefined;
    }
}
