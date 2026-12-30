// providers —— 有哪些模型服务、每个模型的近况，以及对它们的改动。整张清单一起写入，
// 所以改动排成一队，每一步都从上一步的答复出发：连着点几下也不会互相盖掉。

import { createSignal, onMount } from "solid-js";
import {
    api,
    errText,
    type Channel,
    type ChannelModel,
    type ChannelPreset,
    type ChannelRoute,
    type ChannelsView,
    type ChannelWrite,
    type ModelRuntime,
} from "../api/client";
import { modelName, serviceName, wireName } from "../modelName";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import { basis, toEntry, toWrite, type Access, type Draft } from "./draft";
import { lastOutcome, outcomeOf, reasonOf, type Outcome } from "./outcome";
import { s } from "./strings";

// ---------------------------------------------------------------- 清单

/** 排在前面的先用 */
export const providers = (): Channel[] =>
    [...(settingsStore.channels()?.channels ?? [])].sort(
        (a, b) => b.priority - a.priority,
    );
export const providerOf = (id: string): Channel | undefined =>
    settingsStore.channels()?.channels.find((channel) => channel.id === id);

/** 能添加的服务商。本机的两种要先装好别的东西才用得上，排在后面，自己填的在最后 */
const LATER = ["local-agent", "gateway", "custom"];
export const presets = (): ChannelPreset[] =>
    [...settingsStore.channelPresets()].sort(
        (a, b) => LATER.indexOf(a.id) - LATER.indexOf(b.id),
    );

/** 一个模型和它所在的服务 */
export interface Spot {
    channel: Channel;
    entry: ChannelModel;
}
export const spotName = ({ channel, entry }: Spot): string =>
    modelName(channel, entry.model);
export const usable = ({ channel, entry }: Spot): boolean =>
    channel.enabled && entry.enabled !== false;

/** 按界面上的名称或发送时的名称都找得到；没有给出模型时是第一个启用的 */
export const spotIn = (id: string, model?: string): Spot | undefined => {
    const channel = providerOf(id);
    const entry = channel?.models.find((each) =>
        model
            ? each.model === model || wireName(each) === model
            : each.enabled !== false,
    );
    return channel && entry && { channel, entry };
};

// ---------------------------------------------------------------- 选哪一个

const [wanted, setWanted] = createSignal<ChannelRoute>();
/** 刚选了别的，服务还没有答复：这时不知道新的翻译真正会用哪个 */
export const choosing = (): boolean => !!wanted();
const route = (): ChannelRoute =>
    wanted() ?? settingsStore.channels()?.route ?? {};

export const isAuto = (): boolean => (route().channel_id ?? "auto") === "auto";
/** 选着的那个；自动选择时、或它已经不在清单里时为空 */
export const chosen = (): Spot | undefined =>
    isAuto() ? undefined : spotIn(route().channel_id!, route().model);
/** 选着的那个叫什么，它已经不在清单里时也说得出来 */
export function chosenName(): string {
    const spot = chosen();
    if (spot) return spotName(spot);
    const { channel_id: id = "", model } = route();
    const channel = providerOf(id);
    if (!channel) return id;
    return model ? modelName(channel, model) : serviceName(channel.name);
}
/** 新的翻译现在真正会用的那个 */
export const inUse = (): Spot | undefined => {
    const { active_id: id = "", active_model } = settingsStore.channels() ?? {};
    return id ? spotIn(id, active_model) : undefined;
};

/** 整个服务连着出错，先停几分钟 */
export const isCooling = (id: string): boolean =>
    settingsStore.channels()?.cooling.includes(id) ?? false;

const same = (a?: Spot, b?: Spot): boolean =>
    !!a && a.channel.id === b?.channel.id && a.entry.model === b.entry.model;
/** 这个模型正停着：整个服务停着，或者选着它、新的翻译却没有用它 */
export const isPaused = (spot: Spot): boolean =>
    usable(spot) &&
    (isCooling(spot.channel.id) ||
        (!choosing() && same(spot, chosen()) && !same(spot, inUse())));

/** 本机助手得由人指定，自动选择不会轮到它们 */
const byHand = ({ preset }: Channel): boolean => preset === "local-agent";
/** 不用人指定也轮得到的模型 */
const spares = (): Spot[] =>
    providers()
        .filter((channel) => !byHand(channel))
        .flatMap((channel) =>
            channel.models.map((entry) => ({ channel, entry })),
        )
        .filter(usable);
export const canAuto = (): boolean => spares().length > 0;
/** 选着的译到一半出错时，服务会换用别的；选着本机助手时不换 */
export const canSwitch = (): boolean => {
    const spot = chosen();
    return (
        !!spot &&
        !byHand(spot.channel) &&
        spares().some((other) => !same(other, spot))
    );
};
/** 自动选择不去用的服务叫什么 */
export const leftOut = (): string[] =>
    providers()
        .filter((channel) => byHand(channel) && channel.enabled)
        .map(({ name }) => serviceName(name));

let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = last.then(job);
    last = run.catch(() => {});
    return run;
}
const complain = (cause: unknown) =>
    toast.err(s.saveFailed(errText(cause)), { key: "channels" });

/** 选中立即生效；没存上时退回原来的 */
export async function choose(next: ChannelRoute): Promise<void> {
    setWanted(next);
    try {
        await inTurn(() => settingsStore.setChannelRoute(next));
    } catch (cause) {
        complain(cause);
    } finally {
        // 等答复时又选了别的，就由那一次来收尾
        if (wanted() === next) setWanted(undefined);
    }
}

// ---------------------------------------------------------------- 改动清单

/** 相邻两个之间留出空位，与服务端的编号方式一致 */
const STEP = 10;

const asWrite = (channel: Channel): ChannelWrite => ({
    id: channel.id,
    name: channel.name,
    preset: channel.preset,
    base_url: channel.base_url,
    protocol: channel.protocol,
    models: channel.models.map((entry) => ({ ...entry })),
    max_concurrency: channel.max_concurrency ?? null,
    enabled: channel.enabled,
});

/** edited 是这一次编辑过的服务，里面选着的模型可能改了名 */
function rewrite(
    change: (rows: ChannelWrite[]) => ChannelWrite[],
    edited?: Draft,
): Promise<ChannelsView> {
    return inTurn(() => {
        const rows = change(providers().map(asWrite));
        return settingsStore.saveChannels(
            rows.map((row, i) => ({
                ...row,
                priority: (rows.length - i) * STEP,
            })),
            edited && followRename(edited),
        );
    });
}

const turn = (id: string, enabled: boolean) =>
    rewrite((rows) =>
        rows.map((row) => (row.id === id ? { ...row, enabled } : row)),
    );
const shift = (id: string, by: number) =>
    rewrite((rows) => {
        const from = rows.findIndex((row) => row.id === id);
        const to = from + by;
        if (from < 0 || to < 0 || to >= rows.length) return rows;
        const next = [...rows];
        next.splice(to, 0, ...next.splice(from, 1));
        return next;
    });

async function undoable(
    label: string,
    apply: () => Promise<unknown>,
    back: () => Promise<unknown>,
    merge?: string,
): Promise<void> {
    try {
        await apply();
    } catch (cause) {
        complain(cause);
        return;
    }
    did({
        label,
        undo: async () => {
            await back();
        },
        redo: async () => {
            await apply();
        },
        key: "channels",
        merge,
    });
}

export function setEnabled({ id, name }: Channel, on: boolean): Promise<void> {
    return undoable(
        (on ? s.turnedOn : s.turnedOff)(serviceName(name)),
        () => turn(id, on),
        () => turn(id, !on),
    );
}

export function move({ id, name }: Channel, by: -1 | 1): Promise<void> {
    return undoable(
        (by < 0 ? s.movedUp : s.movedDown)(serviceName(name)),
        () => shift(id, by),
        () => shift(id, -by),
        `channel-${id}`,
    );
}

/** 密钥删了就找不回来，所以先问过再调用；没有删成时抛出原因 */
export const remove = (id: string): Promise<ChannelsView> =>
    rewrite((rows) => rows.filter((row) => row.id !== id));

/** 选着的模型改了名，设置跟着改 */
function followRename(draft: Draft): ChannelRoute | undefined {
    const now = chosen();
    if (now?.channel.id !== draft.id) return undefined;
    const row = draft.models.find((each) => each.was === now.entry.model);
    const model = row?.model.trim();
    return model && model !== row?.was
        ? { channel_id: draft.id, model }
        : undefined;
}

/** 存下编辑好的服务；没有存上时抛出原因 */
export async function store(draft: Draft): Promise<void> {
    const known = new Set(providers().map(({ id }) => id));
    const idle = !inUse();
    const row = toWrite(draft);
    const saved = await rewrite(
        (rows) =>
            draft.id
                ? rows.map((each) => (each.id === draft.id ? row : each))
                : [...rows, row],
        draft,
    );
    const added = saved.channels.find(({ id }) => !known.has(id));
    const id = draft.id || added?.id;
    if (id) carryOver(id, draft);
    if (!added || !idle) return;
    // 之前一个能用的也没有，刚加的这个就是要用的
    const first = added.models.find((entry) => entry.enabled !== false);
    if (first) await choose({ channel_id: added.id, model: first.model });
}

// ---------------------------------------------------------------- 试一下

type Results = Record<string, Outcome>;

/** 编辑时试出来的，按试的时候用的设置记 */
const [drafted, setDrafted] = createSignal<Results>({});
export const draftOutcome = (
    draft: Draft,
    entry: ChannelModel,
): Outcome | undefined => drafted()[basis(draft, entry)];
export const keepOutcome = (of: string, outcome: Outcome): void => {
    setDrafted((all) => ({ ...all, [of]: outcome }));
};

/** 服务只记得存下以后试的；存之前试过的跟着带过来，免得刚试完又写“还没试过” */
const [carried, setCarried] = createSignal<Record<string, Results>>({});
function carryOver(id: string, draft: Draft): void {
    const found: Results = {};
    for (const entry of draft.models.map(toEntry)) {
        const outcome = draftOutcome(draft, entry);
        if (outcome) found[entry.model] = outcome;
    }
    setCarried((all) => ({ ...all, [id]: found }));
    setDrafted({});
}
/** 上一次试这个模型的结果 */
export const lastTry = (channel: Channel, model: string): Outcome | undefined =>
    lastOutcome(channel, model) ?? carried()[channel.id]?.[model];

const [trying, setTrying] = createSignal<readonly string[]>([]);
const keyOf = (id: string, model: string) => `${id} ${model}`;
export const isTrying = (id: string, model: string): boolean =>
    trying().includes(keyOf(id, model));

/** 同时试几个。浏览器对一个服务最多开六条连接，要给别的请求留几条 */
const TRY_AT_ONCE = 3;

/**
 * 一个模型问一次，先答完的先显示。离开这一页也会试完，回来时能看到结果；
 * 已经在试的不重复试。
 */
export async function tryModels(
    channel: Channel,
    models: readonly string[],
): Promise<Results> {
    const { id } = channel;
    const found: Results = {};
    const waiting = models.filter((model) => !isTrying(id, model));
    setTrying((list) => [...list, ...waiting.map((name) => keyOf(id, name))]);
    const ask = async (model: string) => {
        try {
            const report = await settingsStore.probeChannel(id, [model]);
            const result = report.models?.[model];
            if (result)
                found[model] = outcomeOf(result, report.stage1, channel);
        } catch (cause) {
            toast.err(s.tryFailed(errText(cause)), { key: "channels" });
        } finally {
            setTrying((list) => list.filter((key) => key !== keyOf(id, model)));
        }
    };
    const work = async () => {
        for (let next = waiting.shift(); next; next = waiting.shift())
            await ask(next);
    };
    await Promise.all(Array.from({ length: TRY_AT_ONCE }, work));
    return found;
}

const bare = (draft: Draft, api_key: string, models: ChannelModel[]) =>
    settingsStore.probeChannelBare({
        base_url: draft.base_url.trim(),
        protocol: draft.protocol,
        api_key,
        models,
    });

/** 还没有存的设置，用刚输入的密钥试一个模型 */
export async function tryDraft(
    draft: Draft,
    key: string,
    entry: ChannelModel,
): Promise<Results> {
    try {
        const report = await bare(draft, key, [entry]);
        const result = report.models?.[entry.model];
        return result
            ? { [entry.model]: outcomeOf(result, report.stage1, draft) }
            : {};
    } catch (cause) {
        toast.err(s.tryFailed(errText(cause)), { key: "channels" });
        return {};
    }
}

/** 服务给出的模型清单；没有拿到时说明原因 */
export interface Listed {
    models: string[];
    why: string;
}
export async function listModels(draft: Draft, how: Access): Promise<Listed> {
    try {
        const { stage1 } =
            "saved" in how
                ? await settingsStore.probeChannel(how.saved.id, [])
                : await bare(draft, how.key, []);
        const models = [
            ...new Set(
                stage1?.models?.map((name) => name.trim()).filter(Boolean),
            ),
        ];
        const silent = !stage1 || /^(ok|no_models_dir)$/.test(stage1.verdict!);
        return {
            models,
            why: silent ? s.fetchNone : reasonOf(stage1, draft),
        };
    } catch (cause) {
        return { models: [], why: s.fetchFailed(errText(cause)) };
    }
}

// ---------------------------------------------------------------- 真实翻译的记录

const [history, setHistory] = createSignal<ModelRuntime[]>([]);
export const historyOf = ({ channel, entry }: Spot): ModelRuntime | undefined =>
    history().find(
        (each) =>
            each.channel_id === channel.id && each.model === wireName(entry),
    );

/** 须在组件内调用：打开页面时读一次。读不到就不写这一句，不影响选模型 */
export function askHistory(): void {
    onMount(async () => {
        const answer = await api.channelRuntime().catch(() => undefined);
        if (answer) setHistory(answer.models);
    });
}
