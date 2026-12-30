// 在 jsdom 里打开整张翻译页：后端是内存里的，状态与界面都是真的。用例按用户的动作
// 来写：粘贴、拖文件、按开始，再看页面上写着什么、后端收到了什么。
import { Show } from "solid-js";
import { afterEach, vi } from "vitest";
import {
    api,
    type ArxivPaper,
    type ChannelsView,
    type DiscoverHit,
    type Health,
    type Proof,
    type Settings,
    type TaskSnapshot,
} from "../api/client";
import { resetChoices } from "../home/choices";
import { forgetProof } from "../home/proof";
import { resetStage } from "../home/stage";
import Home from "../pages/Home";
import { navigate, resetRouterForTest, route } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { bindCommandKeys } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { $$, text } from "./_dom";
import { EMPTY_CHANNELS, HEALTHY } from "./_homekit";
import { libraryServer } from "./_librarykit";
import { flush, snap } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";

export { $$, choose, press, text, type } from "./_dom";
export { flush, snap } from "./_taskkit";

/** 一路任务事件，用例替服务往里送 */
class Source {
    static open: Source[] = [];
    closed = false;
    private heard = new Map<string, ((e: MessageEvent) => void)[]>();
    constructor(readonly url: string) {
        Source.open.push(this);
    }
    addEventListener(type: string, fn: (e: MessageEvent) => void) {
        this.heard.set(type, [...(this.heard.get(type) ?? []), fn]);
    }
    close() {
        this.closed = true;
    }
    emit(type: string, data: object) {
        const e = new MessageEvent(type, { data: JSON.stringify(data) });
        for (const fn of this.heard.get(type) ?? []) fn(e);
    }
}

interface Given {
    /** 已经有的任务 */
    tasks?: TaskSnapshot[];
    /** 任务列表到这时才读进来，缺省时一打开就有 */
    loading?: Promise<void>;
    /** arXiv 上的论文，键为编号；没有写到的查不到 */
    arxiv?: Record<string, Partial<ArxivPaper>>;
    /** arXiv 上最新是第几版，键为不带版本号的编号；没有写到的问不到 */
    versions?: Record<string, number>;
    /** 按题目能查到的 */
    hits?: DiscoverHit[];
    /** 正在翻译的论文分成的页，每个数是这一页译好了多少 */
    proof?: number[];
    /** 本机服务的状况 */
    health?: Health;
    settings?: Settings;
    channels?: Partial<ChannelsView>;
    /** 打开哪个地址 */
    at?: string;
}

const known: string[] = [];

export async function openTranslate({
    tasks = [],
    loading,
    arxiv = {},
    versions = {},
    hits = [],
    proof = [],
    health = HEALTHY,
    settings = {},
    channels = { active_id: "c", active_model: "m", service: "ready" },
    at = "#/",
}: Given = {}) {
    const rows = structuredClone(tasks);
    known.push(...rows.map((row) => row.task_id));
    const row = (id: string) => rows.find((each) => each.task_id === id)!;

    const begin = (over: Partial<TaskSnapshot>) => {
        const id = `t_${(rows.length + 1).toString(16).padStart(16, "0")}`;
        known.push(id);
        rows.push(
            snap(id, {
                status: "queued",
                progress: 0,
                created_at: 1_800_000_000 + rows.length,
                ...over,
            }),
        );
        return Promise.resolve({
            task_id: id,
            status: "queued" as const,
            events_url: `/api/task/${id}`,
            reader_url: `/api/task/${id}/reader`,
        });
    };
    libraryServer({ groups: [], papers: {} });
    vi.spyOn(api, "tasks").mockImplementation(async () => {
        await loading;
        return structuredClone(rows);
    });
    vi.spyOn(api, "snapshot").mockImplementation((id) =>
        Promise.resolve(structuredClone(row(id))),
    );
    vi.spyOn(api, "getSettings").mockResolvedValue(settings);
    vi.spyOn(api, "getChannels").mockResolvedValue({
        ...EMPTY_CHANNELS,
        ...channels,
    } as ChannelsView);
    vi.spyOn(api, "proof").mockImplementation((_id, page) =>
        Promise.resolve({
            title: "",
            fill: 1,
            page: page ?? proof.findIndex((share) => share < 1),
            pages: proof,
            parts: [],
            sections: [{ page: 0, title: "引言" }],
        } satisfies Proof),
    );
    const server = {
        rows,
        row,
        lookUp: vi.spyOn(api, "arxivPapers").mockImplementation((ids) =>
            Promise.resolve({
                papers: Object.fromEntries(
                    ids
                        .filter((id) => arxiv[id])
                        .map((id) => [
                            id,
                            { arxiv_id: id, title: "", ...arxiv[id] },
                        ]),
                ),
            }),
        ),
        versions: vi.spyOn(api, "arxivVersions").mockImplementation((id) =>
            versions[id]
                ? Promise.resolve({
                      arxiv_id: id,
                      latest: versions[id],
                      versions: Array.from(
                          { length: versions[id] },
                          (_, at) => `v${at + 1}`,
                      ),
                  })
                : Promise.reject(new Error("offline")),
        ),
        translate: vi
            .spyOn(api, "translate")
            .mockImplementation((arxiv_id) => begin({ arxiv_id })),
        upload: vi
            .spyOn(api, "upload")
            .mockImplementation(({ name }) =>
                begin({ kind: "upload_tex", title: name }),
            ),
        shareImport: vi
            .spyOn(api, "shareImport")
            .mockImplementation(() => begin({ kind: "share" as never })),
        cancel: vi
            .spyOn(api, "cancel")
            .mockResolvedValue({ ok: true } as never),
        search: vi.spyOn(api, "discoverSearch").mockResolvedValue(hits),
        health: vi.spyOn(api, "health").mockResolvedValue(health),
        /** 改一个任务的样子，并像服务那样告诉正看着它的页面 */
        async tell(id: string, over: Partial<TaskSnapshot>) {
            Object.assign(row(id), over);
            Source.open
                .filter((source) => !source.closed && source.url.endsWith(id))
                .forEach((source) => source.emit("snapshot", row(id)));
            await flush();
            await flush();
        },
    };

    vi.stubGlobal("EventSource", Source);
    // 没有替身的请求一概不回答，免得真的发出去
    vi.stubGlobal(
        "fetch",
        vi.fn(() => new Promise(() => {})),
    );
    URL.createObjectURL ??= () => "blob:cover";
    URL.revokeObjectURL ??= () => {};
    HTMLImageElement.prototype.decode ??= () => Promise.resolve();
    Source.open = [];
    toast.clear();
    resetStage();
    resetChoices();
    forgetProof();
    window.location.hash = at;
    resetRouterForTest();
    const listed = taskStore.refresh();
    await Promise.all([!loading && listed, settingsStore.refresh()]);
    mountToBody(() => {
        bindCommandKeys();
        const home = () => {
            const now = route();
            return now.page === "home" ? now : undefined;
        };
        return (
            <>
                <Show when={home()} fallback={<p>别的页面</p>}>
                    <Home arxivId={home()?.arxivId} />
                </Show>
                <MenuHost />
            </>
        );
    });
    await settle();
    return server;
}

afterEach(() => {
    // 页面收起后任务还在后台更新，用例之间要停干净
    unmountLast();
    for (const id of known.splice(0)) taskStore.unwatch(id);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** 等几轮异步的事做完 */
export async function settle(): Promise<void> {
    for (let i = 0; i < 6; i++) await flush();
}

/** 换到别的页面，再回来 */
export async function comeBack(): Promise<void> {
    navigate({ page: "tasks" });
    await settle();
    navigate({ page: "home" });
    await settle();
}

/** 台上写着的字 */
export const words = () => text($$(".home-words")[0]);
export const title = () => text($$(".home-words h2")[0]);
/** 台上现在是哪个阶段 */
export const phase = () => $$(".home-stage")[0].dataset.phase;
/** 几篇一起时清单里的每一行 */
export const queue = () =>
    $$(".home-queue > li > button:first-child").map((el) =>
        [...el.children].map(text).join(" | "),
    );
export const field = () => $$<HTMLInputElement>(".home-field input")[0];
export const hits = () => $$(".home-hits li").map(text);
export const toasts = () => toast.toasts().map((each) => each.text);

function send(type: string, more: object, at?: Element): Event {
    const e = new Event(type, { bubbles: true, cancelable: true });
    for (const [name, value] of Object.entries(more))
        Object.defineProperty(e, name, { value });
    (at ?? document.activeElement ?? document.body).dispatchEvent(e);
    return e;
}

/** 按 ⌘V。不给文字时剪贴板里是文件 */
export async function paste(what: string | File[], at?: Element) {
    const e = send(
        "paste",
        {
            clipboardData: {
                files: typeof what === "string" ? [] : what,
                getData: () => (typeof what === "string" ? what : ""),
            },
        },
        at,
    );
    await settle();
    return e;
}

/** 从访达或浏览器拖过来放下 */
export async function dropIn(what: File[] | string) {
    const files = typeof what === "string" ? [] : what;
    const dataTransfer = {
        files,
        types: files.length ? ["Files"] : ["text/uri-list"],
        getData: () => (typeof what === "string" ? what : ""),
        dropEffect: "none",
    };
    const page = $$("main.home")[0];
    const over = send("dragover", { dataTransfer }, page);
    const dropped = send("drop", { dataTransfer }, page);
    await settle();
    return { over, dropped };
}

export const file = (name: string, body = "", size?: number): File => {
    const made = new File([body], name);
    if (size !== undefined)
        Object.defineProperty(made, "size", { value: size });
    return made;
};
