// Models —— 用哪个模型翻译：一行一个，旁边是上次试的快慢。地址、密钥、并发和模型的
// 增减都收在每个服务的「…」里，多数时候不用碰。

import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import { errText, type Channel } from "../api/client";
import { ConfirmDialog, lingering } from "../components/Dialog";
import Icon from "../components/Icon";
import { keepTime } from "../library/when";
import { serviceName, wireName } from "../modelName";
import { Group, Option } from "../settings/form";
import { settingName } from "../settings/items";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { composing } from "../ui/keys";
import { contextMenu, showMenu, type MenuEntry } from "../ui/menu";
import { holdPlace } from "../ui/place";
import "../styles/providers.css";
import { draftOf, newDraft, providerName } from "./draft";
import LastTry from "./LastTry";
import { record } from "./outcome";
import ProviderEditor, { begin, type Editing } from "./ProviderEditor";
import {
    askHistory,
    canAuto,
    canSwitch,
    choose,
    choosing,
    chosen,
    chosenName,
    historyOf,
    inUse,
    isAuto,
    isCooling,
    isPaused,
    isTrying,
    lastTry,
    leftOut,
    move,
    presets,
    providerOf,
    providers,
    remove,
    setEnabled,
    spotIn,
    spotName,
    tryModels,
    usable,
    type Spot,
} from "./providers";
import { s } from "./strings";

/** 能选的模型 */
const offered = (channel?: Channel): string[] =>
    channel?.enabled
        ? channel.models
              .filter((entry) => entry.enabled !== false)
              .map(({ model }) => model)
        : [];

/** 名字下面的一行：接口里用的原名、思考强度、真实翻译的快慢 */
function facts(spot: Spot): string {
    const { reasoning_effort: effort } = spot.entry;
    const wire = wireName(spot.entry);
    const past = historyOf(spot);
    return [
        wire !== spotName(spot) && wire,
        effort &&
            (effort === "none"
                ? s.efforts.none
                : s.thinking(s.efforts[effort] ?? effort)),
        past?.tasks && record(past),
    ]
        .filter(Boolean)
        .join(" · ");
}

function ModelRow(props: { id: string; model: string }) {
    // 这一行撤下之前，清单可能已经换了
    const spot = createMemo<Spot>(
        (last) => spotIn(props.id, props.model) ?? last!,
    );
    const name = () => spotName(spot());
    const last = () => lastTry(spot().channel, props.model);
    const busy = () => isTrying(props.id, props.model);
    const picked = () => {
        const now = chosen();
        return now?.channel.id === props.id && now.entry.model === props.model;
    };
    return (
        <Option
            name="model"
            label={name()}
            sub={facts(spot())}
            note={(!busy() && last()?.why) || undefined}
            alert={picked()}
            checked={picked()}
            onChoose={() =>
                void choose({ channel_id: props.id, model: props.model })
            }
        >
            <LastTry outcome={last()} busy={busy()} paused={isPaused(spot())} />
            <button
                type="button"
                class="ui-pill"
                aria-label={s.tryNote(name())}
                aria-disabled={busy()}
                onClick={() => void tryModels(spot().channel, [props.model])}
            >
                {s.tryIt}
            </button>
        </Option>
    );
}

interface Actions {
    edit(channel: Channel, at?: Editing["at"]): void;
    ask(channel: Channel): void;
}

/** 一个服务：名字、要处理的事和「…」，下面是它的模型 */
function Provider(props: { id: string; first: boolean; actions: Actions }) {
    const channel = createMemo<Channel>(
        (last) => providerOf(props.id) ?? last!,
    );
    const name = () => serviceName(channel().name);
    const models = () => offered(channel());
    // 按过「启用」它就不见了，换了位置的一组会重新放进页面，焦点都要留住
    const toggle = async () => {
        const goBack = holdPlace();
        await setEnabled(channel(), !channel().enabled);
        goBack();
    };
    const shift = async (by: -1 | 1) => {
        const goBack = holdPlace();
        await move(channel(), by);
        goBack();
    };
    /** 要处理的事，一次只说最要紧的一件 */
    const state = ():
        { text: string; act?: string; run?(): void } | undefined => {
        if (!channel().enabled)
            return { text: s.off, act: s.turnOnNow, run: () => void toggle() };
        if (channel().needs_key)
            return {
                text: s.needsKey,
                act: s.fillKey,
                run: () => props.actions.edit(channel(), "key"),
            };
        if (!models().length)
            return {
                text: s.noModels,
                act: s.pickModels,
                run: () => props.actions.edit(channel(), "models"),
            };
        // 选着的那个停了，清单上面已经说过
        return isCooling(props.id) && chosen()?.channel.id !== props.id
            ? { text: s.paused }
            : undefined;
    };
    const entries = (): MenuEntry[] => {
        const ids = providers().map(({ id }) => id);
        return [
            {
                label: s.edit,
                icon: "edit",
                run: () => props.actions.edit(channel()),
            },
            {
                label: s.tryAll,
                icon: "gauge",
                disabled: !models().length,
                run: () => void tryModels(channel(), models()),
            },
            "-",
            ...(ids.length > 1
                ? ([
                      {
                          label: s.moveUp,
                          icon: "arrowUp",
                          keys: "⌥↑",
                          disabled: ids[0] === props.id,
                          run: () => void shift(-1),
                      },
                      {
                          label: s.moveDown,
                          icon: "arrowDown",
                          keys: "⌥↓",
                          disabled: ids.at(-1) === props.id,
                          run: () => void shift(1),
                      },
                  ] satisfies MenuEntry[])
                : []),
            {
                label: channel().enabled ? s.turnOff : s.turnOn,
                icon: "power",
                run: () => void toggle(),
            },
            "-",
            {
                label: s.remove,
                icon: "trash",
                danger: true,
                run: () => props.actions.ask(channel()),
            },
        ];
    };
    const onKeyDown = (e: KeyboardEvent) => {
        const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        if (!by || !e.altKey || composing(e)) return;
        e.preventDefault();
        const ids = providers().map(({ id }) => id);
        if (ids[ids.indexOf(props.id) + by]) void shift(by);
    };
    return (
        <div
            role="group"
            aria-label={name()}
            class="mod-provider"
            onContextMenu={contextMenu(() => entries())}
            onKeyDown={onKeyDown}
        >
            <div
                class="mod-head"
                data-setting={props.first ? "services" : undefined}
            >
                <h3>{name()}</h3>
                <Show when={state()}>
                    {(now) => (
                        <>
                            <span role="status">{now().text}</span>
                            <Show when={now().act}>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => now().run?.()}
                                >
                                    {now().act}
                                </button>
                            </Show>
                        </>
                    )}
                </Show>
                <button
                    type="button"
                    class="ui-icon"
                    aria-label={s.moreFor(name())}
                    aria-haspopup="menu"
                    onClick={(e) => showMenu(e.currentTarget, entries())}
                >
                    <Icon name="moreHorizontal" size={16} />
                </button>
            </div>
            <For each={models()}>
                {(model) => <ModelRow id={props.id} model={model} />}
            </For>
        </div>
    );
}

/** 选着的那个用不了时，说清楚现在用的是哪个、该怎么办 */
function trouble(): string | undefined {
    if (choosing()) return undefined;
    const now = inUse();
    const using = now && s.nowUsing(spotName(now));
    if (isAuto())
        return now && !now.channel.needs_key ? undefined : s.noneUsable;
    const picked = chosen();
    if (!picked || !usable(picked))
        return s.chosenGone(chosenName()) + (using ?? s.pickOne);
    if (!isPaused(picked)) return undefined;
    return isCooling(picked.channel.id)
        ? s.chosenPaused(spotName(picked)) + (using ?? "")
        : s.chosenReplaced(spotName(picked)) + (using ?? s.pickOne);
}

export default function Models() {
    keepTime();
    askHistory();
    onMount(() => void settingsStore.refreshChannelPresets());
    const ids = createMemo(() => providers().map(({ id }) => id));
    const [editing, setEditing] = createSignal<Editing>();
    const [doomed, setDoomed] = createSignal<Channel>();
    const [removing, setRemoving] = createSignal(false);
    const [removeError, setRemoveError] = createSignal("");
    const asked = lingering(doomed);

    const actions: Actions = {
        edit: (channel, at) => setEditing(begin(draftOf(channel), at)),
        ask: (channel) => {
            setRemoveError("");
            setDoomed(channel);
        },
    };
    const add = (preset?: string) =>
        setEditing(begin(newDraft(presets(), preset)));
    const erase = async () => {
        const target = doomed();
        if (!target) return;
        setRemoving(true);
        try {
            await remove(target.id);
            setDoomed(undefined);
        } catch (cause) {
            setRemoveError(s.removeFailed(errText(cause)));
        } finally {
            setRemoving(false);
        }
    };
    /** 改到一半关上了：不拦着问，留一条能回去的路。填过的东西丢了可惜，多留一会儿 */
    const drop = (left: Editing) => {
        const { id, name } = left.draft;
        toast.note(
            id
                ? s.dropped(serviceName(providerOf(id)?.name ?? name))
                : s.droppedNew,
            {
                key: "channel-draft",
                ttl: 12_000,
                action: { label: s.resume, onClick: () => setEditing(left) },
            },
        );
    };
    const now = () => {
        const spot = choosing() ? undefined : inUse();
        return spot && !spot.channel.needs_key
            ? s.autoNow(spotName(spot))
            : undefined;
    };
    const farewell = () => {
        const spot = chosen();
        return spot && spot.channel.id === doomed()?.id
            ? s.removeText + s.removeChosen(spotName(spot))
            : s.removeText;
    };

    return (
        <Show
            when={settingsStore.channels()}
            fallback={<Unread hidden={settingsStore.channelsOff()} />}
        >
            <Group
                title={settingName("model")}
                item="model"
                note={ids().length ? s.note(canSwitch()) : undefined}
            >
                <Show
                    when={ids().length}
                    fallback={
                        <div data-setting="services">
                            <p class="set-none">{s.empty}</p>
                            <p class="set-links">
                                <For each={presets()}>
                                    {(preset) => (
                                        <button
                                            type="button"
                                            class="ui-pill"
                                            onClick={() => add(preset.id)}
                                        >
                                            {providerName(preset)}
                                        </button>
                                    )}
                                </For>
                            </p>
                        </div>
                    }
                >
                    <Show when={trouble()}>
                        {(text) => (
                            <p class="set-alert" role="status">
                                {text()}
                            </p>
                        )}
                    </Show>
                    <div role="radiogroup" aria-label={settingName("model")}>
                        <Show when={isAuto() || canAuto()}>
                            <Option
                                name="model"
                                label={s.auto}
                                sub={s.autoNote(leftOut())}
                                note={isAuto() ? now() : undefined}
                                checked={isAuto()}
                                onChoose={() =>
                                    void choose({
                                        channel_id: "auto",
                                        model: "",
                                    })
                                }
                            />
                        </Show>
                        <For each={ids()}>
                            {(id, i) => (
                                <Provider
                                    id={id}
                                    first={i() === 0}
                                    actions={actions}
                                />
                            )}
                        </For>
                    </div>
                    <p class="mod-add">
                        <button
                            type="button"
                            class="ui-pill"
                            onClick={() => add()}
                        >
                            {s.add}
                        </button>
                    </p>
                </Show>
            </Group>
            <ProviderEditor
                editing={editing()}
                onClose={() => setEditing(undefined)}
                onDrop={drop}
            />
            <ConfirmDialog
                open={!!doomed()}
                title={s.removeTitle(serviceName(asked()?.name ?? ""))}
                description={farewell()}
                confirmLabel={s.removeConfirm}
                danger
                busy={removing()}
                error={removeError()}
                onConfirm={() => void erase()}
                onCancel={() => setDoomed(undefined)}
            />
        </Show>
    );
}

/** 连的是远程服务时整组不显示；本机服务没有答复时说明并可重试 */
function Unread(props: { hidden: boolean }) {
    const [asking, setAsking] = createSignal(false);
    const retry = async () => {
        if (asking()) return;
        setAsking(true);
        await settingsStore.refreshChannels().catch(() => {});
        setAsking(false);
    };
    return (
        <Show when={!props.hidden}>
            <Group title={settingName("model")} item="model">
                <p class="set-notice" role="alert">
                    {s.loadFailed}
                    <button
                        type="button"
                        class="ui-pill"
                        aria-disabled={asking()}
                        onClick={() => void retry()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Group>
        </Show>
    );
}
