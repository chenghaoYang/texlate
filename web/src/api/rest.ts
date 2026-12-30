// REST 面 —— §2 JSON/上传端点。错误一律 {detail, code?} → ApiError。
// client.ts 门面对外再导出。

import { currentLang } from "../i18n";
import { createFp, fileFp, intentKey, intentSettle } from "./idem";
import { reportUnreachable } from "./reach";
import { s } from "./strings";
import {
    ApiError,
    type AgentName,
    type AgentTrial,
    type AgentTrials,
    type AlignResponse,
    type ArxivPapers,
    type ArxivVersionsResponse,
    type AskIdeas,
    type AskList,
    type AskRequest,
    type AskThread,
    type AtlasAction,
    type AtlasState,
    type AxOverview,
    type ByokHeaders,
    type ChannelPreset,
    type ChannelProbeReq,
    type ChannelRoute,
    type ChannelRuntimeResponse,
    type ChannelsView,
    type ChannelWrite,
    type Chart,
    type ChartSort,
    type ChartSpan,
    type DiscoverCategory,
    type DiscoverHit,
    type FeedbackRequest,
    type FileKind,
    type FileManifest,
    type GlossaryTable,
    type Health,
    type HighlightsChange,
    type HighlightsResponse,
    type LibraryAction,
    type LibraryChange,
    type LibraryResponse,
    type InsightBatchRequest,
    type InsightIndex,
    type InsightState,
    type InsightRequest,
    type KeptRef,
    type KeptRefsResponse,
    type LatexCutRequest,
    type LatexCutResponse,
    type PaperDetail,
    type PaperFigures,
    type PassageContext,
    type PassageTable,
    type PassageSpot,
    type ProbeReport,
    type Profile,
    type ProfileAction,
    type Proof,
    type ReaderInfo,
    type ReadingDocument,
    type ReadingState,
    type RefLookupItem,
    type RefsLookupResponse,
    type RetranslateChunkResponse,
    type SavedPapers,
    type Settings,
    type SharePackResponse,
    type SlimReport,
    type StorageUsage,
    type TaskTrashResponse,
    type TaskChunksPage,
    type TaskListResponse,
    type TaskRow,
    type TaskSnapshot,
    type TodayAction,
    type TodayState,
    type TranslateOptions,
    type TranslateResponse,
    type UploadProgress,
} from "./types";

const BASE = "/api";

/** 默认请求超时（15s）；request() 支持通过 init.signal 覆盖（上传请求单独走 UPLOAD_TIMEOUT_MS）。 */
export const REQUEST_TIMEOUT_MS = 15_000;

/** /align 懒算宽限——seqpos 缓存未命中时服务端要重解析整本
 *  pypdf CMap（实测大稿 ~19s），默认 15s 必然 abort 成 "signal timed out"。 */
const READER_TIMEOUT_MS = 60_000;

/** 读整座论文库的宽限：几百篇的目录要从磁盘读，刚开机时更慢；没读到时界面会自己重试 */
const LIBRARY_TIMEOUT_MS = 60_000;

/** 问 arXiv 的宽限：服务端每三秒才能问它一次，前面有别的事时要排队 */
const ARXIV_TIMEOUT_MS = 60_000;

/** 上传 xhr 超时——10min：80MB 上限在 ~150KB/s 慢链约 9min 传完 */
const UPLOAD_TIMEOUT_MS = 10 * 60_000;

/**
 * 错误体 → ApiError——request/xhrRequest 同一契约（{detail,code?,task_id?}，
 * 非对象体全缺席）。statusText 形参即 detail 兜底值，调用方各自定（fetch 直用，
 * xhr 空串时降 HTTP 状态码）。
 */
function toApiError(
    status: number,
    statusText: string,
    body: unknown,
): ApiError {
    let detail = statusText;
    let code: string | undefined;
    let taskId: string | undefined;
    if (body && typeof body === "object") {
        const b = body as Record<string, unknown>;
        if (typeof b.detail === "string") detail = b.detail;
        if (typeof b.code === "string") code = b.code;
        if (typeof b.task_id === "string") taskId = b.task_id;
    }
    return new ApiError(status, detail, code, taskId);
}

async function fetchResponse(
    path: string,
    init?: RequestInit,
): Promise<Response> {
    const res = await fetch(`${BASE}${path}`, {
        ...init,
        signal:
            init?.signal ?? AbortSignal.timeout?.(REQUEST_TIMEOUT_MS) ?? null,
    }).catch((cause: unknown) => {
        if (cause instanceof TypeError) {
            void reportUnreachable();
            throw new TypeError(s.unreachable, { cause });
        }
        if (cause instanceof DOMException && cause.name === "TimeoutError")
            throw new DOMException(s.slow, cause.name);
        throw cause;
    });
    if (!res.ok) {
        let body: unknown;
        try {
            body = await res.json();
        } catch {
            /* 非 JSON 错误体 */
        }
        throw toApiError(res.status, res.statusText, body);
    }
    return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetchResponse(path, init);
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get("content-type") ?? "";
    return (ct.includes("json") ? res.json() : res.text()) as Promise<T>;
}

const RETRANSLATE_CURSOR = "X-Texlate-Retranslate-Cursor";

async function requestRetranslation<T>(path: string, init: RequestInit) {
    const res = await fetchResponse(path, init);
    const body: T = await res.json();
    const cursor = res.headers.get(RETRANSLATE_CURSOR);
    return { ...body, ...(cursor ? { cursor } : {}) };
}

/**
 * XHR 版 request——fetch 无上传进度事件，带 onProgress 的 multipart
 * 提交走此路。响应解析口径与 request 一致（JSON 错误体 → ApiError，
 * 网络层失败/超时 → TypeError：createRequest 按「未决」留 idem key）。
 */
function xhrRequest<T>(
    path: string,
    init: RequestInit,
    onProgress?: UploadProgress,
): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(init.method ?? "POST", `${BASE}${path}`);
        const headers = (init.headers ?? {}) as Record<string, string>;
        for (const [k, v] of Object.entries(headers))
            xhr.setRequestHeader(k, v);
        if (onProgress) {
            xhr.upload.onprogress = (e: ProgressEvent) => {
                if (e.lengthComputable && e.total > 0)
                    onProgress(e.loaded, e.total);
            };
        }
        const sig = init.signal;
        const onAbort = () => xhr.abort();
        const cleanupAbort = () => {
            sig?.removeEventListener("abort", onAbort);
        };
        xhr.onload = () => {
            cleanupAbort();
            const ct = xhr.getResponseHeader("content-type") ?? "";
            let body: unknown = xhr.responseText;
            if (ct.includes("json") && xhr.responseText) {
                try {
                    body = JSON.parse(xhr.responseText);
                } catch {
                    /* 非 JSON 体按原文 */
                }
            }
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve((xhr.status === 204 ? undefined : body) as T);
                return;
            }
            reject(
                toApiError(
                    xhr.status,
                    xhr.statusText || `HTTP ${xhr.status}`,
                    body,
                ),
            );
        };
        xhr.onerror = () => {
            cleanupAbort();
            reject(new TypeError(s.unreachable));
        };
        xhr.onabort = () => {
            cleanupAbort();
            reject(new TypeError("upload aborted"));
        };
        // 上传裸挂（连接滞留）此前无超时——用户只能干等。TypeError 与
        // onerror 同类：createRequest 按「未决」留 idem key，重试复用不双建
        xhr.timeout = UPLOAD_TIMEOUT_MS;
        xhr.ontimeout = () => {
            cleanupAbort();
            reject(new TypeError(s.slow));
        };
        // init.signal 接 abort——上传路此前丢 signal，取消语义传不进 XHR
        if (sig) {
            if (sig.aborted) {
                reject(new TypeError("upload aborted"));
                return;
            }
            sig.addEventListener("abort", onAbort, { once: true });
        }
        xhr.send((init.body as XMLHttpRequestBodyInit | null) ?? null);
    });
}

function byokHeaders(byok?: ByokHeaders): Record<string, string> {
    const h: Record<string, string> = {};
    if (byok?.apiKey) h["X-Texlate-Key"] = byok.apiKey;
    if (byok?.baseUrl) h["X-Texlate-Base-URL"] = byok.baseUrl;
    if (byok?.model) h["X-Texlate-Model"] = byok.model;
    if (byok?.dialect) h["X-Texlate-Dialect"] = byok.dialect;
    if (byok?.idempotencyKey) h["Idempotency-Key"] = byok.idempotencyKey;
    return h;
}

/**
 * create 三路（translate/upload/shareImport）共用：生成/复用/结案 Idempotency-Key。
 * onProgress 仅在 multipart 上传路传入（fetch 无上传进度 → xhrRequest）；
 * JSON 路恒走 fetch。
 */
async function createRequest<T>(
    fp: string,
    path: string,
    init: RequestInit,
    onProgress?: UploadProgress,
): Promise<T> {
    const headers = { ...(init.headers as Record<string, string> | undefined) };
    const send = (i: RequestInit) =>
        onProgress ? xhrRequest<T>(path, i, onProgress) : request<T>(path, i);
    if (headers["Idempotency-Key"]) return send(init);
    const key = intentKey(fp);
    headers["Idempotency-Key"] = key;
    try {
        const res = await send({ ...init, headers });
        intentSettle(fp, key);
        return res;
    } catch (e) {
        // ApiError = 服务端已回话 → 结案；TypeError/AbortError = 未决 → 留 key 待重发
        if (e instanceof ApiError) intentSettle(fp, key);
        throw e;
    }
}

const postJson = <T>(path: string, body: unknown) =>
    request<T>(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });

const passagePath = (
    id: string,
    page: number,
    quotes: string | readonly string[],
    kind = "",
) =>
    `/task/${encodeURIComponent(id)}/passage${kind}?page=${page}` +
    [quotes]
        .flat()
        .map((quote) => `&quote=${encodeURIComponent(quote)}`)
        .join("");

/** 旧式编号自带一个斜杠（hep-th/9901001），它是路径的一部分，不能转义 */
const encodeArxivPath = (id: string) =>
    id.split("/").map(encodeURIComponent).join("/");

export const api = {
    today: (date = "") =>
        request<TodayState>(
            `/explore/today${date ? `?date=${encodeURIComponent(date)}` : ""}`,
        ),
    buildToday: (body: TodayAction) =>
        postJson<TodayState>("/explore/today", body),
    profile: () => request<Profile>("/explore/profile"),
    editProfile: (body: ProfileAction) =>
        postJson<Profile>("/explore/profile", body),
    feedback: (body: FeedbackRequest) =>
        postJson<SavedPapers>("/explore/feedback", body),
    savedPapers: () => request<SavedPapers>("/explore/saved"),
    paperDetail: (key: string) =>
        request<PaperDetail>(`/explore/paper/${encodeURIComponent(key)}`),
    atlas: () => request<AtlasState>("/explore/atlas"),
    editAtlas: (body: AtlasAction) =>
        postJson<AtlasState>("/explore/atlas", body),
    asks: () => request<AskList>("/explore/asks"),
    /** 围着这几篇论文可以问的问题；库外的也行 */
    askIdeas: (scope: readonly string[]) =>
        request<AskIdeas>(
            `/explore/asks/suggestions?${new URLSearchParams(scope.map((key) => ["scope", key]))}`,
        ),
    ask: (body: AskRequest) => postJson<AskThread>("/explore/asks", body),
    askThread: (id: string) =>
        request<AskThread>(`/explore/asks/${encodeURIComponent(id)}`),
    stopAsk: (id: string) =>
        postJson<AskThread>(`/explore/asks/${encodeURIComponent(id)}/stop`, {}),
    /** 接着写停下或没答完的最后一问，已有的内容不动 */
    resumeAsk: (id: string) =>
        postJson<AskThread>(
            `/explore/asks/${encodeURIComponent(id)}/resume`,
            {},
        ),
    deleteAsk: (id: string) =>
        request<AskList>(`/explore/asks/${encodeURIComponent(id)}`, {
            method: "DELETE",
        }),
    /** 找回删除的对话，30 天内有效 */
    restoreAsk: (id: string) =>
        postJson<AskList>(
            `/explore/asks/${encodeURIComponent(id)}/restore`,
            {},
        ),
    figures: (taskId: string) =>
        request<PaperFigures>(`/task/${encodeURIComponent(taskId)}/figures`),
    /** 重排阅读的整篇文档；没有 LaTeX 源码的论文 404，code 为 no_latex_source */
    readingDocument: (taskId: string) =>
        request<ReadingDocument>(`/task/${encodeURIComponent(taskId)}/reading`),
    /** 一句引文在原文某页上的位置；这一页上找不到时 404。 */
    passage: (id: string, page: number, quote: string) =>
        request<PassageSpot>(passagePath(id, page, quote)),
    /** 引文在译稿里的前后文与译文；译稿里对不上时 404。 */
    passageContext: (id: string, page: number, quote: string) =>
        request<PassageContext>(passagePath(id, page, quote, "/context")),
    /** 同一页的几句引文所在的那张表，只留表头和相关的几行；不全在一张表里时 404。 */
    passageTable: (id: string, page: number, quotes: readonly string[]) =>
        request<PassageTable>(passagePath(id, page, quotes, "/table")),
    /** 引文那一处的截图地址，自带白底和高亮，可直接放进 `<img>`。 */
    passageUrl: (id: string, page: number, quote: string) =>
        BASE + passagePath(id, page, quote, "/image"),
    getInsight: (id: string) =>
        request<InsightState>(`/task/${encodeURIComponent(id)}/insight`),
    requestInsight: (id: string, body: InsightRequest) =>
        postJson<InsightState>(`/task/${encodeURIComponent(id)}/insight`, body),
    insights: () => request<InsightIndex>("/insights"),
    batchInsights: (body: InsightBatchRequest) =>
        postJson<InsightIndex>("/insights", body),
    /**
     * 整座论文库。第一次要逐篇整理：最多等 wait 秒，还剩几篇写在 pending 里；
     * 不给时等到全部做完
     */
    library: (wait?: number) =>
        request<LibraryResponse>(
            `/library${wait === undefined ? "" : `?wait=${wait}`}`,
            { signal: AbortSignal.timeout?.(LIBRARY_TIMEOUT_MS) ?? null },
        ),
    /** 只答复变了的部分 */
    editLibrary: (action: LibraryAction) =>
        request<LibraryChange>("/library", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(action),
            signal:
                action.action === "enrich"
                    ? AbortSignal.timeout?.(300_000)
                    : undefined,
        }),
    health: () => request<Health>("/health"),
    /**
     * 任务列表全量拉取——服务端 ``limit`` 默认 100（上限 1000），裸调
     * 会静默截断长列表；按 ``{tasks,total}`` 信封 offset 翻页收全。
     * ``trashed`` 改列「最近删除」。
     */
    tasks: async (status?: string, trashed = false): Promise<TaskRow[]> => {
        const PAGE = 1000;
        // 防御页数上限：无 total 且对端无视 offset（恒回满页）时防无限翻页
        const MAX_PAGES = 100;
        const out: TaskRow[] = [];
        for (let i = 0; i < MAX_PAGES; i++) {
            const q = new URLSearchParams({
                limit: String(PAGE),
                offset: String(out.length),
            });
            if (status) q.set("status", status);
            if (trashed) q.set("trashed", "1");
            const res = await request<TaskListResponse>(`/tasks?${q}`);
            const page = res.tasks ?? [];
            out.push(...page);
            // 代理或旧端点可能缩小每页上限。只在没有 total 时用短页判尾。
            if (
                res.total != null ? out.length >= res.total : page.length < PAGE
            )
                return out;
            if (!page.length) break;
        }
        // 缺页时保留 store 的上次完整列表，避免把未收到的任务当作已删除。
        throw new Error("Incomplete task list");
    },

    /** 几篇论文的题目、作者、页数与摘要，键是问的编号；没有查到的不在里面 */
    arxivPapers: (ids: readonly string[]) =>
        request<ArxivPapers>(
            `/arxiv?${new URLSearchParams(ids.map((id) => ["ids", id]))}`,
            { signal: AbortSignal.timeout?.(ARXIV_TIMEOUT_MS) ?? null },
        ),
    /** 一篇论文在 arXiv 上的各个版本，从旧到新 */
    arxivVersions: (arxivId: string, signal?: AbortSignal) =>
        request<ArxivVersionsResponse>(
            `/arxiv/${encodeArxivPath(arxivId)}/versions`,
            signal ? { signal } : undefined,
        ),

    translate(arxivId: string, body?: TranslateOptions, byok?: ByokHeaders) {
        return createRequest<TranslateResponse>(
            createFp("translate", { arxivId, body: body ?? null }, byok),
            `/arxiv/${encodeArxivPath(arxivId)}/translate`,
            {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    ...byokHeaders(byok),
                },
                body: JSON.stringify(body ?? {}),
            },
        );
    },

    upload(
        file: File,
        fields?: {
            /** 从文件里认出的题目，不给时用文件名 */
            title?: string;
            target_lang?: string;
            model?: string;
            main?: string;
            options?: object;
        },
        byok?: ByokHeaders,
        onProgress?: UploadProgress,
    ) {
        const fd = new FormData();
        fd.append("file", file);
        if (fields?.title) fd.append("title", fields.title);
        if (fields?.target_lang) fd.append("target_lang", fields.target_lang);
        if (fields?.model) fd.append("model", fields.model);
        if (fields?.main) fd.append("main", fields.main);
        if (fields?.options)
            fd.append("options", JSON.stringify(fields.options));
        return createRequest<TranslateResponse>(
            createFp(
                "upload",
                { file: fileFp(file), fields: fields ?? null },
                byok,
            ),
            "/upload",
            { method: "POST", headers: byokHeaders(byok), body: fd },
            onProgress,
        );
    },

    /** .share.zip 共享包导入（model/lang/arxiv_id 由包内 manifest 自描述） */
    shareImport(
        file: File,
        options?: object,
        byok?: ByokHeaders,
        onProgress?: UploadProgress,
    ) {
        const fd = new FormData();
        fd.append("file", file);
        if (options) fd.append("options", JSON.stringify(options));
        return createRequest<TranslateResponse>(
            createFp(
                "shareImport",
                { file: fileFp(file), options: options ?? null },
                byok,
            ),
            "/share/import",
            { method: "POST", headers: byokHeaders(byok), body: fd },
            onProgress,
        );
    },

    /** 终态任务事后打 .share.zip 入共享目录（§6；幂等——已打过直返同 share_key） */
    sharePack: (taskId: string) =>
        request<SharePackResponse>(
            `/task/${encodeURIComponent(taskId)}/share/pack`,
            {
                method: "POST",
            },
        ),

    snapshot: (taskId: string) =>
        request<TaskSnapshot>(`/task/${encodeURIComponent(taskId)}`),
    /** 单段重译只查询指定序号，seq 与分页偏移无关。 */
    taskChunksSeqs(taskId: string, seqs: number[], cursor?: string) {
        const q = new URLSearchParams({ seqs: seqs.join(",") });
        return requestRetranslation<TaskChunksPage>(
            `/task/${encodeURIComponent(taskId)}/chunks?${q}`,
            { headers: cursor ? { [RETRANSLATE_CURSOR]: cursor } : {} },
        );
    },
    /** 翻译中的一页校样；不给页码时是正在译的那一页 */
    proof: (taskId: string, page?: number) =>
        request<Proof>(
            `/task/${encodeURIComponent(taskId)}/proof${page === undefined ? "" : `?page=${page}`}`,
        ),
    cancel: (taskId: string) =>
        request(`/task/${encodeURIComponent(taskId)}/cancel`, {
            method: "POST",
        }),
    deleteTask: (taskId: string) =>
        request<void>(`/task/${encodeURIComponent(taskId)}`, {
            method: "DELETE",
        }),
    /** 移到「最近删除」或放回论文库，三十天内都能放回 */
    trash: (task_ids: string[], trashed: boolean) =>
        postJson<TaskTrashResponse>("/tasks/trash", { task_ids, trashed }),
    /** 批量瘦身：终态任务 workdir 清未登记字节——产物/记录全留，非破坏；
     *  dry=true 只算不删，给清理 UI 出「约可释放 X」预估 */
    slimTasks: (opts?: { dry?: boolean }) =>
        request<SlimReport>(`/tasks/slim${opts?.dry ? "?dry=1" : ""}`, {
            method: "POST",
        }),
    // 用一次性密钥建的任务要重带密钥，其余用设置里的
    retry: (
        taskId: string,
        body?: { main?: string; options?: object },
        byok?: ByokHeaders,
    ) =>
        request<TranslateResponse>(
            `/task/${encodeURIComponent(taskId)}/retry`,
            {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    ...byokHeaders(byok),
                },
                body: JSON.stringify(body ?? {}),
            },
        ),
    /** 单段重译（M8 用户侧入口）——202 入队 worker 重译 job，完成后前端轮询 chunks 刷新 */
    retranslateChunk(
        taskId: string,
        seq: number,
        byok?: ByokHeaders,
        target?: { chunkId?: string; dualVersion?: string },
    ) {
        const q = new URLSearchParams();
        if (target?.chunkId) q.set("chunk_id", target.chunkId);
        if (target?.dualVersion) q.set("dual_version", target.dualVersion);
        return requestRetranslation<RetranslateChunkResponse>(
            `/task/${encodeURIComponent(taskId)}/chunk/${seq}/retranslate${q.size ? `?${q}` : ""}`,
            { method: "POST", headers: byokHeaders(byok) },
        );
    },

    /** POST /api/task/{id}/latex —— 切取选中段/句的 LaTeX 源码 */
    taskLatex: (taskId: string, body: LatexCutRequest) =>
        request<LatexCutResponse>(`/task/${encodeURIComponent(taskId)}/latex`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
        }),

    files: (taskId: string) =>
        request<FileManifest>(`/files/${encodeURIComponent(taskId)}`),
    /** 在访达里选中这篇的译文，没有译成时是原来的文件 */
    reveal: (taskId: string) =>
        request(`/task/${encodeURIComponent(taskId)}/reveal`, {
            method: "POST",
        }),
    fileUrl(
        taskId: string,
        kind: FileKind,
        opts?: { download?: boolean; version?: string },
    ) {
        const q = new URLSearchParams();
        if (opts?.download) q.set("download", "1");
        if (opts?.version) q.set("version", opts.version);
        const qs = q.toString();
        return `${BASE}/files/${encodeURIComponent(taskId)}/${kind}${qs ? `?${qs}` : ""}`;
    },

    reader: (taskId: string) =>
        request<ReaderInfo>(`/task/${encodeURIComponent(taskId)}/reader`),
    align: (taskId: string) =>
        request<AlignResponse>(`/task/${encodeURIComponent(taskId)}/align`, {
            signal: AbortSignal.timeout?.(READER_TIMEOUT_MS) ?? null,
        }),
    /**
     * keepalive=true 走 fetch keepalive——pagehide 冲刷期请求可在页面
     * 卸载后送达（载荷上限 64KB，阅读态远低）。M5 关 tab 兜底。
     */
    putPosition(
        taskId: string,
        keep: ReadingState,
        opts?: { keepalive?: boolean },
    ) {
        return request<void>(
            `/task/${encodeURIComponent(taskId)}/reader/position`,
            {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify(keep),
                keepalive: opts?.keepalive,
            },
        );
    },

    /** 两份 PDF 上标过的全部高亮，含旧版译文上的 */
    highlights: (taskId: string) =>
        request<HighlightsResponse>(
            `/task/${encodeURIComponent(taskId)}/highlights`,
        ),
    /** 只交有变化的；keepalive 用在页面要关的时候 */
    saveHighlights(
        taskId: string,
        change: HighlightsChange,
        opts?: { keepalive?: boolean },
    ) {
        return request<void>(`/task/${encodeURIComponent(taskId)}/highlights`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(change),
            keepalive: opts?.keepalive,
        });
    },

    // ---------- discover：alphaXiv 代理面（上游挂 → 502，调用方整块隐藏） ----------
    discoverTopics: () => request<DiscoverCategory[]>("/discover/topics"),
    /** 一页榜单，页码从 1 起，每页最多 30 篇；topics 取并集 */
    chart(want: {
        sort: ChartSort;
        span: ChartSpan;
        topics: readonly string[];
        page: number;
    }) {
        const query = new URLSearchParams({
            sort: want.sort,
            interval: want.span,
            page: String(want.page),
        });
        for (const topic of want.topics) query.append("topic", topic);
        return request<Chart>(`/discover/feed?${query}`);
    },
    discoverSearch: (q: string) =>
        request<DiscoverHit[]>(`/discover/search?q=${encodeURIComponent(q)}`),
    /** alphaXiv 的导读，优先给界面语言的 */
    discoverOverview: (arxivId: string) =>
        request<AxOverview>(
            `/discover/overview/${encodeArxivPath(arxivId)}?lang=${currentLang()}`,
        ),
    /** OG 卡 PNG 直链（img src 用，不经 request——二进制非 JSON） */
    discoverOgUrl: (arxivId: string) =>
        `${BASE}/discover/og/${encodeArxivPath(arxivId)}`,

    // ---------- refs：引用悬浮卡远端增强（机会型；失败静默降级） ----------
    /**
     * 有 arXiv 编号的论文整张表一起查。用户自己上传的文件引用了什么不外传，服务端只接受
     * `asked` 的单条：用户点了「联网查这一条」。
     */
    refsLookup: (
        taskId: string,
        refs: RefLookupItem[],
        opts?: { asked: boolean },
    ) =>
        request<RefsLookupResponse>(
            `/task/${encodeURIComponent(taskId)}/refs/lookup`,
            {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refs, ...opts }),
            },
        ),

    // ---------- kept refs：文献收藏（M4 Phase B；refs.bib 的 keys 子集源） ----------
    /** 任务 kept 全集 {key: payload}——reader mount 时一次取回 */
    refsKept: (taskId: string) =>
        request<KeptRefsResponse>(
            `/task/${encodeURIComponent(taskId)}/refs/kept`,
        ),
    /** kept 写：写走 PUT /task/{id}/refs/kept，删走 DELETE /task/{id}/refs/kept/{key} */
    refsKeepWrite(
        taskId: string,
        key: string,
        payload: KeptRef | null,
    ): Promise<void> {
        if (payload === null) {
            return request<void>(
                `/task/${encodeURIComponent(taskId)}/refs/kept/${encodeURIComponent(key)}`,
                { method: "DELETE" },
            );
        }
        return request<void>(`/task/${encodeURIComponent(taskId)}/refs/kept`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ key, payload }),
        });
    },
    /**
     * refs.bib 导出直链——keys 缺省=kept 全集（无 kept 则全可解 key），
     * all=1 恒全量；download=1 让服务端落 Content-Disposition。上传的文件照文件里的写法
     * 导出，online=1 才联网补全。
     */
    refsBibUrl(
        taskId: string,
        opts?: {
            keys?: string[];
            all?: boolean;
            download?: boolean;
            online?: boolean;
        },
    ): string {
        const q = new URLSearchParams();
        if (opts?.keys?.length) q.set("keys", opts.keys.join(","));
        if (opts?.all) q.set("all", "1");
        if (opts?.download) q.set("download", "1");
        if (opts?.online) q.set("online", "1");
        const qs = q.toString();
        return `${BASE}/task/${encodeURIComponent(taskId)}/refs.bib${qs ? `?${qs}` : ""}`;
    },

    getSettings: () => request<Settings>("/settings"),
    putSettings: (s: Settings) =>
        request<Settings>("/settings", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(s),
        }),

    /** 每个本机助手上次试的结果；只读存档，不去问它们 */
    agentTrials: () => request<AgentTrials>("/agents/trials"),
    /** 问这个助手一句极短的话，最多等一分钟 */
    tryAgent: (name: AgentName) =>
        request<AgentTrial>(`/agents/${name}/trial`, {
            method: "POST",
            signal: AbortSignal.timeout(70_000),
        }),

    /** 用户自己的术语表；译法为空表示保留原文 */
    glossary: () => request<GlossaryTable>("/glossary"),
    putGlossary: (table: GlossaryTable) =>
        request<GlossaryTable>("/glossary", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(table),
        }),
    storage: () => request<StorageUsage>("/storage"),
    /** 清掉下载的 arXiv 源文件，答复是清理后的占用 */
    clearDownloads: () =>
        request<StorageUsage>("/storage/downloads", { method: "DELETE" }),

    // ---------- channels：BYOK 渠道（server 形态整面 403——调用方按闸隐藏） ----------
    getChannels: () => request<ChannelsView>("/channels"),
    /** 整表替换写——卡面任一改动（启用/删除/新建/编辑/排序）都折成全量 PUT；
     *  route 缺省承旧值，显式传即一并写 */
    putChannels: (channels: ChannelWrite[], route?: ChannelRoute) =>
        request<ChannelsView>("/channels", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(route ? { channels, route } : { channels }),
        }),
    /** 路由选择写——渠道表本体不动，只改 route 小节 */
    setChannelRoute: (route: ChannelRoute) =>
        request<ChannelsView>("/channels/route", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(route),
        }),
    /** 服务商预设目录——新建渠道表单预填面 */
    getChannelPresets: () =>
        request<{ presets: ChannelPreset[] }>("/channels/presets"),
    /** 两段探针：{id} 走渠道凭据阶梯；裸 {base_url,api_key,…} 必须自带 key（exfil 闸） */
    channelRuntime: () => request<ChannelRuntimeResponse>("/channels/runtime"),
    probeChannel: (req: ChannelProbeReq) =>
        request<ProbeReport>("/channels/probe", {
            // 8 秒目录请求，加上最多两轮并发短测（每轮 25 秒）。
            signal: AbortSignal.timeout(65_000),
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(req),
        }),
};

/** URL 安全拼接 download=1，兼容已带 ?rev=... 等查询串与 #hash */
export function appendDownloadParam(url: string): string {
    const hashIdx = url.indexOf("#");
    const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
    const hash = hashIdx >= 0 ? url.slice(hashIdx) : "";
    const qIdx = base.indexOf("?");
    const path = qIdx >= 0 ? base.slice(0, qIdx) : base;
    const params = new URLSearchParams(qIdx >= 0 ? base.slice(qIdx + 1) : "");
    params.set("download", "1");
    return `${path}?${params.toString()}${hash}`;
}
