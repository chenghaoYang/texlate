// 服务端任务策略、渠道配置以及本地阅读操作偏好。界面与纸色由 theme/preferences 管理。

import { createSignal } from "solid-js";
import { askHealth } from "./health";
import {
    api,
    ApiError,
    isLocalHealth,
    type AgentName,
    type ChannelModel,
    type ChannelPreset,
    type ChannelRoute,
    type ChannelsView,
    type ChannelWrite,
    type ProbeReport,
    type Settings,
} from "../api/client";

const [settings, setSettings] = createSignal<Settings | null>(null);
const [loaded, setLoaded] = createSignal(false);
/** 服务端形态标志（!isLocalHealth(health)）：为 true 时只读禁用服务端策略字段并跳过 /api/channels */
const [serverMode, setServerMode] = createSignal(false);
/** 这台电脑上装了的助手；还没问到、或连的是远程服务时为空 */
const [agents, setAgents] = createSignal<AgentName[]>();

// ---- 渠道（channels.json UI 面；local 形态限定）----
// server 形态整面 403：channelsOff 置位后 Settings 页隐藏整块。
const [channels, setChannels] = createSignal<ChannelsView | null>(null);
const [channelsOff, setChannelsOff] = createSignal(false);
/** 上次在这里改动渠道的时刻（秒）；这次打开之后没有改过时是 0 */
const [channelsEditedAt, setChannelsEditedAt] = createSignal(0);
/** 改动渠道的回答就是新的渠道表 */
const adopt = (view: ChannelsView): ChannelsView => {
    setChannels(view);
    setChannelsEditedAt(Date.now() / 1000);
    return view;
};
// 服务商预设目录——新建渠道预填面；拉过一次即驻留（静态目录）
const [channelPresets, setChannelPresets] = createSignal<ChannelPreset[]>([]);

// ---- 划词浮条（sel-system FloatBar 总开关，默认开）----
// localStorage "texlate-floatbar"：'0'/'off'/'false' → 关；缺省/其他 → 开。
const FLOATBAR_KEY = "texlate-floatbar";

const readFloatbar = (): boolean => {
    try {
        const v = localStorage.getItem(FLOATBAR_KEY);
        if (v === "0" || v === "off" || v === "false") return false;
    } catch {
        /* localStorage 禁用/node 环境 */
    }
    return true;
};

const [floatbar, setFloatbarSig] = createSignal<boolean>(readFloatbar());

// ---- 句级双语对位（sent-align 总开关，默认开）----
// localStorage "texlate-sent-align"：'0'/'off'/'false' → 关；缺省/其他 → 开。
// 关掉即全剥注入 span（features/sentalign 的 enabled() 源）。
const SENT_ALIGN_KEY = "texlate-sent-align";

const readSentAlign = (): boolean => {
    try {
        const v = localStorage.getItem(SENT_ALIGN_KEY);
        if (v === "0" || v === "off" || v === "false") return false;
    } catch {
        /* localStorage 禁用/node 环境 */
    }
    return true;
};

const [sentAlign, setSentAlignSig] = createSignal<boolean>(readSentAlign());

// ---- 由服务保存的设置：先改眼前的值，再按改动的先后一个个送 ----
let sending: Promise<unknown> = Promise.resolve();
let edits = 0;

export const settingsStore = {
    settings,
    loaded,
    serverMode,
    agents,
    floatbar,
    sentAlign,
    channels,
    channelsOff,
    channelsEditedAt,
    channelPresets,

    setFloatbar(on: boolean) {
        setFloatbarSig(on);
        try {
            localStorage.setItem(FLOATBAR_KEY, on ? "1" : "0");
        } catch {
            /* 同上 */
        }
    },

    setSentAlign(on: boolean) {
        setSentAlignSig(on);
        try {
            localStorage.setItem(SENT_ALIGN_KEY, on ? "1" : "0");
        } catch {
            /* 同上 */
        }
    },

    async refresh() {
        // 先经 /api/health 判别 local vs server 形态：server 形态跳过 /api/channels（避免无谓 403），
        // 且标志 serverMode 供 Settings 页只读禁用后端持久化字段。
        try {
            const h = await askHealth();
            const isServer = h !== null && !isLocalHealth(h);
            setServerMode(isServer);
            setAgents(isLocalHealth(h) ? h.agents : undefined);
            if (isServer) {
                setChannelsOff(true);
                setChannels(null);
                setSettings(await api.getSettings());
            } else {
                const [s] = await Promise.all([
                    api.getSettings(),
                    this.refreshChannels().catch(() => {}),
                ]);
                setSettings(s);
            }
        } catch {
            /* 页面层按 settings()==null 自行提示 */
        } finally {
            setLoaded(true);
        }
    },

    /** 立即生效；没存上时退回服务里的值并抛出原因 */
    async save(patch: Settings) {
        const turn = ++edits;
        const before = settings();
        setSettings((now) => now && { ...now, ...patch });
        const sent = sending.then(() => api.putSettings(patch));
        sending = sent.catch(() => {});
        try {
            const next = await sent;
            // 等答复时又改了别的，就以最后一次的答复为准
            if (turn === edits)
                setSettings((now) => ({
                    ...now,
                    ...next,
                    // 只在有字段没被接受时才下发，不清掉会一直留着
                    ignored: next.ignored ?? [],
                }));
            return next;
        } catch (cause) {
            if (turn === edits)
                setSettings(await api.getSettings().catch(() => before));
            throw cause;
        }
    },

    /** 渠道路由对下一请求决议出的上游线名（未加载/无决议 → ""） */
    routedModel() {
        return channels()?.active_model ?? "";
    },

    /**
     * 有没有填好密钥的模型服务，由服务判断。还没问到、或多人部署时不替人保存密钥的，
     * 是 undefined；只有明确的 false 才拦，其余交给提交时的答复。
     */
    hasCredential(): boolean | undefined {
        const view = channelsOff() ? undefined : channels();
        return view ? view.service !== "missing" : undefined;
    },

    /** 渠道或模型刚出过错、正在歇着；密钥是好的，过几分钟就能用 */
    resting: (): boolean => channels()?.service === "resting",

    /** 页面打开时调用。问过就不再问；上次说译不了时除外，可能刚填好密钥，或已经歇够了 */
    async ensure() {
        const service = channels()?.service;
        if (!loaded() || (service && service !== "ready")) await this.refresh();
    },

    /** 渠道表拉取：403（server 形态）→ channelsOff 置位走隐藏，非 403 上抛 */
    async refreshChannels() {
        try {
            setChannels(await api.getChannels());
            setChannelsOff(false);
        } catch (e) {
            if (e instanceof ApiError && e.status === 403) {
                setChannelsOff(true);
                setChannels(null);
                return;
            }
            setChannelsOff(false);
            throw e;
        }
    },

    /** 整表替换写——回包即新视图直接落 store；route 缺省承旧 */
    async saveChannels(rows: ChannelWrite[], route?: ChannelRoute) {
        return adopt(await api.putChannels(rows, route));
    },

    /** 路由选择写（POST /channels/route）——渠道表不动，回包落 store */
    async setChannelRoute(route: ChannelRoute) {
        return adopt(await api.setChannelRoute(route));
    },

    /** 服务商预设目录——幂等懒拉（目录静态，失败留空不阻塞表单） */
    async refreshChannelPresets() {
        if (channelPresets().length) return;
        try {
            const r = await api.getChannelPresets();
            setChannelPresets(r.presets);
        } catch {
            /* 预设拉取失败 → 面板回落纯手工表单 */
        }
    },

    /**
     * 探针（渠道条目路：{id}——裸端点路是 exfil 闸内操作走 probeChannelBare）。
     * ``models`` 给本地名子集 → 逐模型测（服务端 merge 语义，未探保留旧 verdict）。
     */
    async probeChannel(id: string, models?: string[]): Promise<ProbeReport> {
        const r = await api.probeChannel(
            models === undefined ? { id } : { id, models },
        );
        await this.refreshChannels().catch(() => {
            /* last_probe 已钉回渠道；刷新失败由下次进入补齐 */
        });
        return r;
    },

    /** 裸端点探测：草稿态按表单现值测（必须显式 api_key——exfil 闸），不钉渠道 */
    async probeChannelBare(req: {
        base_url: string;
        api_key: string;
        protocol?: string;
        models?: ChannelModel[];
    }): Promise<ProbeReport> {
        return api.probeChannel(req);
    },
};
