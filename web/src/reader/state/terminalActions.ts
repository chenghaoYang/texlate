// state/terminalActions —— 终态任务编排工厂与单段重译轮询辅助（纯 TS 无 JSX，Node 环境可直测）。

import { batch, createSignal } from "solid-js";
import {
    api,
    ApiError,
    apiErrText,
    errText,
    type SharePackResponse,
    type TaskChunkRow,
    type TaskStatus,
} from "../../api/client";
import { navigate, route } from "../../router";
import { taskStore } from "../../stores/tasks";
import { parenText, t } from "../../i18n";

export interface RetryError {
    status: number;
    code?: string;
    message: string;
}

export interface ShareError {
    code?: string;
    message: string;
}

/** 换成另起的那一次翻译。等答复时人可能已经去了别处，那就不把他拉回来 */
export function followRun(from: string, to: string): void {
    const at = route();
    if (at.page === "reader" && at.taskId === from)
        navigate({ page: "reader", taskId: to }, { replace: true });
}

export function createTaskRetry(deps: {
    taskId(): string;
    onAccepted(status: TaskStatus): void;
}) {
    const [retrying, setRetrying] = createSignal(false);
    const [retryError, setRetryError] = createSignal<RetryError | null>(null);
    const [authKey, setAuthKey] = createSignal("");

    const run = async () => {
        if (retrying()) return;
        setRetrying(true);
        setRetryError(null);
        const taskId = deps.taskId();
        try {
            const res = await api.retry(
                taskId,
                undefined,
                authKey() ? { apiKey: authKey() } : undefined,
            );
            if (res.task_id !== taskId) {
                followRun(taskId, res.task_id);
                return;
            }
            batch(() => {
                taskStore.resetLive(taskId, { pin: true });
                taskStore.patch(taskId, {
                    status: res.status,
                    stage: undefined,
                    message: undefined,
                    error: null,
                    progress: 0,
                });
                deps.onAccepted(res.status);
            });
            setAuthKey("");
        } catch (e) {
            const ae = e instanceof ApiError ? e : null;
            setRetryError({
                status: ae?.status ?? 0,
                code: ae?.code,
                message: apiErrText(e),
            });
        } finally {
            setRetrying(false);
        }
    };

    return { retrying, retryError, authKey, setAuthKey, run };
}

const SHARE_ERR_TEXT: Record<string, string> = {
    share_pack_rejected: t.reader.shareErrRejected,
    share_pack_artifacts: t.reader.shareErrArtifacts,
    share_pack_failed: t.reader.shareErrFailed,
};

const shareErrText = (ae: ApiError | null, e: unknown) => {
    const detail = ae?.detail ?? errText(e);
    const mapped =
        ae?.status === 409
            ? t.reader.shareErrState
            : SHARE_ERR_TEXT[ae?.code ?? ""];
    return mapped ? (detail ? parenText(mapped, detail) : mapped) : detail;
};

export function createSharePack(taskId: () => string) {
    const [busy, setBusy] = createSignal(false);
    const [result, setResult] = createSignal<SharePackResponse | null>(null);
    const [error, setError] = createSignal<ShareError | null>(null);

    const pack = async () => {
        if (busy() || result()) return;
        setBusy(true);
        setError(null);
        try {
            setResult(await api.sharePack(taskId()));
        } catch (e) {
            const ae = e instanceof ApiError ? e : null;
            setError({ code: ae?.code, message: shareErrText(ae, e) });
        } finally {
            setBusy(false);
        }
    };

    const reset = () => {
        setResult(null);
        setError(null);
    };

    return { busy, result, error, pack, reset };
}

/** 只有同一块成功落地才确认重译。旧 dual 未附 chunk_id 时按 seq 匹配。 */
export async function pollChunkRetranslate(opts: {
    taskId: string;
    seq: number;
    chunkId?: string;
    dualVersion?: string;
    prevZh: string;
    prevStatus?: string;
    pollMs: number;
    maxPolls: number;
    alive(): boolean;
}): Promise<TaskChunkRow | null> {
    const { cursor } = await api.retranslateChunk(
        opts.taskId,
        opts.seq,
        undefined,
        {
            chunkId: opts.chunkId,
            dualVersion: opts.dualVersion,
        },
    );
    for (let i = 0; i < opts.maxPolls && opts.alive(); i++) {
        await new Promise((r) => window.setTimeout(r, opts.pollMs));
        if (!opts.alive()) return null;
        const page = await api
            .taskChunksSeqs(opts.taskId, [opts.seq], cursor)
            .catch((error) => {
                if (error instanceof ApiError && error.status === 409)
                    throw error;
                return undefined;
            });
        const row = page?.chunks.find((c) => c.seq === opts.seq);
        if (row?.status !== "ok") continue;
        if (opts.chunkId && row.chunk_id !== opts.chunkId) continue;
        // 同文重译靠目标段发布事件确认。旧服务没有游标才退回内容比较。
        if (
            cursor
                ? page?.cursor === cursor
                : opts.prevStatus !== "ok" || row.zh !== opts.prevZh
        )
            return row;
    }
    return null;
}
