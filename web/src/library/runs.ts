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
import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";
import { paperLabel } from "../library";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import { showMenu, type MenuItem } from "../ui/menu";
import { troubleOf } from "./progress";
import { paperOf } from "./shelf";
import { a } from "./strings";

const s = pick(
    {
        stopped: (name: string) => `已停止翻译《${name}》，译好的部分还在`,
        again: "再试一次",
        resume: "接着翻译",
        settings: "去设置填写密钥",
        engine: "换个排版引擎…",
        html: "改用网页版翻译",
        auto: "自动选择",
    },
    {
        stopped: (name: string) =>
            `Stopped translating “${name}”. What was done is kept`,
        again: "Try Again",
        resume: "Resume",
        settings: "Add a Key in Settings",
        engine: "Try Another Engine…",
        html: "Use the arXiv HTML Version",
        auto: "Automatic",
    },
);

/** 这些状态可以接着译或重来；缺密钥的要先去设置 */
export const canRerun = (task: TaskSnapshot): boolean =>
    /^(fault|partial|cancelled|interrupted)$/.test(task.status);

const nameOf = (task: TaskSnapshot): string =>
    (currentLang() === "zh" && paperOf(task.task_id)?.title_zh) ||
    paperLabel(task);

/**
 * 接着翻译，已译好的段落不重来。engine 缺省时沿用上次的排版引擎，
 * "auto" 表示重新自动挑选。
 */
export async function rerun(task: TaskSnapshot, engine?: string) {
    try {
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
        void taskStore.refresh();
    } catch (cause) {
        toast.err(apiErrText(cause));
    }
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
export async function stop(task: TaskSnapshot): Promise<void> {
    const cancel = async () => {
        await api.cancel(task.task_id);
        void taskStore.refresh();
    };
    try {
        await cancel();
    } catch (cause) {
        toast.err(apiErrText(cause));
        return;
    }
    did({
        key: `run:${task.task_id}`,
        label: s.stopped(nameOf(task)),
        undo: async () => {
            await settled(task.task_id);
            await rerun(task);
        },
        redo: cancel,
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

/** 把一次没有译成的翻译移到「最近删除」，三十天内可以找回 */
export async function discard(task: TaskSnapshot): Promise<void> {
    const write = async (trashed: boolean) => {
        await api.trash([task.task_id], trashed);
        await taskStore.refresh();
    };
    try {
        await write(true);
    } catch (cause) {
        toast.err(apiErrText(cause));
        return;
    }
    did({
        key: "library:trash",
        label: a.removed(1, nameOf(task)),
        undo: () => write(false),
        redo: () => write(true),
    });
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
        run: () => void rerun(task, engine),
    }));

/** 没译成时最该做的那件事；没有能做的就不给按钮。另起了一次翻译时把它的编号交给 follow */
export function remedyOf(
    task: TaskSnapshot,
    follow?: (taskId: string) => void,
): { label: string; run(at: MouseEvent | Element): void } | undefined {
    const trouble = troubleOf(task);
    switch (trouble?.remedy) {
        case "key":
            return {
                label: s.settings,
                run: () =>
                    navigate(
                        // 多人部署时没有设置页可进，密钥在阅读器里临时填写
                        settingsStore.serverMode()
                            ? { page: "reader", taskId: task.task_id }
                            : { page: "settings" },
                    ),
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
                label:
                    task.status === "cancelled" || task.status === "interrupted"
                        ? s.resume
                        : s.again,
                run: () => void rerun(task),
            };
        default:
            return undefined;
    }
}
