// Storage —— 论文占了多少地方、哪些能放心清掉、文件放在哪里。

import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import type { JSX } from "solid-js";
import { api, errText, type StorageUsage } from "../api/client";
import { copyText } from "../blocks/capture";
import { ConfirmDialog } from "../components/Dialog";
import { listJoin } from "../i18n";
import { entriesOf } from "../library/entries";
import RecentlyDeleted from "../library/RecentlyDeleted";
import { trash } from "../library/trash";
import { measure, slim, spare } from "../library/upkeep";
import { inMac, tell } from "../shell/native";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { fmtBytes } from "../taskFiles";
import { Group, Row, Toggle } from "./form";
import { settingName, type SettingId } from "./items";
import { change, locked, saved } from "./policy";
import { askService, service } from "./service";
import { s } from "./strings";
import "../styles/library.css";

type PartId = keyof StorageUsage;

/** 三种色相在浅色与深色界面里都按色觉缺陷验过，两两分得开；其他是中性灰 */
const HUES: Partial<Record<PartId, number>> = {
    papers: 255,
    downloads: 45,
    trash: 165,
};
const ORDER: PartId[] = ["papers", "downloads", "trash", "other"];

const [usage, setUsage] = createSignal<StorageUsage>();

function Usage() {
    const [failure, setFailure] = createSignal("");
    const [asking, setAsking] = createSignal(false);
    const [clearing, setClearing] = createSignal(false);
    const [binOpen, setBinOpen] = createSignal(false);
    /** 指着的那一段，另外几段暂时淡下去 */
    const [hot, setHot] = createSignal<PartId>();

    const weigh = async () => {
        measure();
        try {
            setUsage(await api.storage());
            setFailure("");
        } catch (cause) {
            setFailure(errText(cause));
        }
    };
    onMount(() => {
        void taskStore.ensureFresh();
        void weigh();
    });

    const total = () =>
        Object.values(usage() ?? {}).reduce((sum, size) => sum + size, 0);
    const papers = createMemo(
        () => entriesOf(taskStore.state.tasks, () => undefined).length,
    );
    const clear = async () => {
        const before = usage()?.downloads ?? 0;
        setClearing(true);
        try {
            const now = await api.clearDownloads();
            setUsage(now);
            toast.ok(s.cleared(fmtBytes(before - now.downloads)), {
                key: "storage",
            });
        } catch (cause) {
            toast.err(errText(cause), { key: "storage" });
        }
        setClearing(false);
        setAsking(false);
    };

    const Part = (props: {
        id: PartId;
        item?: SettingId;
        name: string;
        note: string;
        children?: JSX.Element;
    }) => (
        <li
            class="set-row set-part"
            data-setting={props.item}
            onPointerEnter={() => setHot(props.id)}
            onPointerLeave={() => setHot(undefined)}
        >
            <i
                classList={{ hued: props.id in HUES }}
                style={{ "--hue": HUES[props.id] }}
            />
            <span>
                {props.name}
                <small>{props.note}</small>
            </span>
            {props.children}
            <output>
                {usage() ? fmtBytes(usage()![props.id]) : undefined}
            </output>
        </li>
    );
    return (
        <Group
            title={settingName("space")}
            item="space"
            aside={
                <span role="status">
                    {usage()
                        ? s.total(fmtBytes(total()))
                        : failure()
                          ? undefined
                          : s.measuring}
                </span>
            }
        >
            <Show when={failure()}>
                <p class="set-notice" role="alert">
                    <span>{s.usageFailed(failure())}</span>
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() => void weigh()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
            <div class="set-bar" aria-hidden="true">
                <For each={ORDER.filter((id) => usage()?.[id])}>
                    {(id) => (
                        <i
                            classList={{
                                hued: id in HUES,
                                dim: !!hot() && hot() !== id,
                            }}
                            style={{
                                "--hue": HUES[id],
                                "flex-grow": usage()?.[id],
                            }}
                            onPointerEnter={() => setHot(id)}
                            onPointerLeave={() => setHot(undefined)}
                        />
                    )}
                </For>
            </div>
            <ul class="set-parts">
                <Part
                    id="papers"
                    name={s.papers}
                    note={s.papersNote(
                        papers(),
                        spare() ? fmtBytes(spare()) : undefined,
                    )}
                >
                    <Show when={spare()}>
                        <button
                            type="button"
                            class="ui-pill"
                            aria-label={s.clearSpareWhat}
                            onClick={() => void slim().then(weigh)}
                        >
                            {s.clearSpare}
                        </button>
                    </Show>
                </Part>
                <Part
                    id="downloads"
                    item="downloads"
                    name={settingName("downloads")}
                    note={s.downloadsNote}
                >
                    <button
                        type="button"
                        class="ui-pill"
                        aria-label={s.clearWhat}
                        disabled={!usage()?.downloads}
                        onClick={() => setAsking(true)}
                    >
                        {s.clear}
                    </button>
                </Part>
                <Part
                    id="trash"
                    item="trash"
                    name={settingName("trash")}
                    note={
                        trash().length
                            ? s.trashNote(trash().length)
                            : s.trashEmpty
                    }
                >
                    <button
                        type="button"
                        class="ui-pill"
                        disabled={!trash().length}
                        onClick={() => setBinOpen(true)}
                    >
                        {s.openTrash}
                    </button>
                </Part>
                <Part id="other" name={s.other} note={s.otherNote} />
            </ul>
            <ConfirmDialog
                open={asking()}
                title={s.clearTitle}
                description={s.clearText(fmtBytes(usage()?.downloads))}
                confirmLabel={s.clearConfirm}
                busy={clearing()}
                onConfirm={() => void clear()}
                onCancel={() => setAsking(false)}
            />
            <RecentlyDeleted
                open={binOpen()}
                onClose={() => {
                    setBinOpen(false);
                    void weigh();
                }}
            />
        </Group>
    );
}

/** 用户目录写成 ~，与终端里一样 */
const short = (path: string): string =>
    path.replace(/^\/(Users|home)\/[^/]+/, "~");

function Folder() {
    askService();
    const path = () => service()?.data_dir;
    const show = async (where: string) => {
        if (!inMac() || !(await tell("reveal", { path: where })))
            await copyText(where);
    };
    return (
        <Show when={path()}>
            {(where) => (
                <Group title={s.location}>
                    <Row
                        label={settingName("folder")}
                        item="folder"
                        note={<code>{short(where())}</code>}
                    >
                        <button
                            type="button"
                            class="ui-pill"
                            onClick={() => void show(where())}
                        >
                            {inMac() ? s.reveal : s.copyPath}
                        </button>
                    </Row>
                </Group>
            )}
        </Show>
    );
}

/** 按时间或总量自动删除，只能在配置文件里打开；开着时必须让人看到，也能在这里关掉 */
function Expiry() {
    const days = () => saved()?.retention_days ?? 0;
    const gigabytes = () => saved()?.retention_max_gb ?? 0;
    const on = () => days() > 0 || gigabytes() > 0;
    const rules = createMemo<string>(
        (last) =>
            on()
                ? listJoin([
                      ...(days() > 0 ? [s.expiryDays(days())] : []),
                      ...(gigabytes() > 0 ? [s.expirySize(gigabytes())] : []),
                  ])
                : last,
        "",
    );
    return (
        <Show when={rules()}>
            <Group title={s.automation}>
                <Toggle
                    item="expiry"
                    note={s.expiryNote(rules())}
                    checked={on()}
                    disabled={!on()}
                    onChange={() =>
                        void change({ retention_days: 0, retention_max_gb: 0 })
                    }
                />
            </Group>
        </Show>
    );
}

export default function Storage() {
    return (
        <Show when={saved() && !locked()}>
            <Usage />
            <Folder />
            <Expiry />
        </Show>
    );
}
