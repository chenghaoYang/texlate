// ModelRows —— 一个服务里有哪些模型：向服务要清单、手动添加、开关和先后；点开一行，
// 是名称、思考强度这些细节，也在那里试它、看它以往翻译论文的记录。

import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import { errText, REASONING_EFFORTS, type Channel } from "../api/client";
import { copyText } from "../blocks/capture";
import Icon from "../components/Icon";
import { ago } from "../library/when";
import { modelName, wireName } from "../modelName";
import { Pick, Row } from "../settings/form";
import { toast } from "../stores/toastStore";
import { showMenu, type MenuEntry } from "../ui/menu";
import { holdPlace } from "../ui/place";
import {
    access,
    asSaved,
    bareName,
    basis,
    draftModel,
    MAX_MODELS,
    toEntry,
    type Access,
    type Draft,
    type DraftModel,
} from "./draft";
import { AtOnce, Field } from "./Field";
import LastTry from "./LastTry";
import Listing from "./Listing";
import { record, type Outcome } from "./outcome";
import {
    draftOutcome,
    historyOf,
    isTrying,
    keepOutcome,
    lastTry,
    tryDraft,
    tryModels,
} from "./providers";
import { s } from "./strings";

interface Shared {
    draft: Draft;
    saved?: Channel;
    onChange(rows: DraftModel[]): void;
    onRow(id: number, change: Partial<DraftModel>): void;
}

const EFFORTS = [
    { value: "", label: s.effortDefault },
    ...REASONING_EFFORTS.map((value) => ({
        value: value as string,
        label: s.efforts[value] ?? value,
    })),
];

const sentAs = (row: DraftModel): string => wireName(toEntry(row));
/** 只换界面上的名称，发给服务的还是原来那个 */
const renamed = (row: DraftModel, to: (name: string) => string): DraftModel => {
    const model = to(toEntry(row).model);
    const sent = sentAs(row);
    return { ...row, model, redirect_model: sent === model ? "" : sent };
};

function Details(
    props: Shared & { row: DraftModel; name: string; outcome?: Outcome },
) {
    let name!: HTMLInputElement;
    let up!: HTMLButtonElement;
    let down!: HTMLButtonElement;
    onMount(() => {
        if (!props.row.model) name.focus();
    });
    const change = (patch: Partial<DraftModel>) =>
        props.onRow(props.row.id, patch);
    const at = () => props.draft.models.indexOf(props.row);
    const move = (by: -1 | 1) => {
        const rows = [...props.draft.models];
        rows.splice(at() + by, 0, ...rows.splice(at(), 1));
        props.onChange(rows);
        // 换了位置的一行会重新放进页面，焦点要跟过去；到头了就停在另一个方向上
        const last = at() === rows.length - 1;
        (at() && (by < 0 || last) ? up : down).focus();
    };
    const remove = () => {
        const goOn = holdPlace();
        props.onChange(
            props.draft.models.filter(({ id }) => id !== props.row.id),
        );
        goOn();
    };
    const past = () => {
        const { saved, row } = props;
        return saved && historyOf({ channel: saved, entry: toEntry(row) });
    };
    return (
        <div class="prov-details" role="group" aria-label={props.name}>
            <Field label={s.modelName}>
                <input
                    ref={(el) => (name = el)}
                    type="text"
                    autocomplete="off"
                    spellcheck={false}
                    aria-label={s.modelName}
                    placeholder={s.modelPlaceholder}
                    value={props.row.model}
                    onInput={(e) => change({ model: e.currentTarget.value })}
                />
            </Field>
            <Field label={s.wire} note={s.wireNote}>
                <input
                    type="text"
                    autocomplete="off"
                    spellcheck={false}
                    aria-label={s.wire}
                    placeholder={s.wirePlaceholder}
                    value={props.row.redirect_model}
                    onInput={(e) =>
                        change({ redirect_model: e.currentTarget.value })
                    }
                />
            </Field>
            <Row label={s.effort}>
                <Pick
                    label={s.effort}
                    value={props.row.reasoning_effort}
                    choices={EFFORTS}
                    onChange={(reasoning_effort) =>
                        change({ reasoning_effort })
                    }
                />
            </Row>
            <Row label={s.parallel}>
                <AtOnce
                    label={s.parallel}
                    value={props.row.max_concurrency}
                    onChange={(max_concurrency) => change({ max_concurrency })}
                />
            </Row>
            <Show when={props.outcome?.why || props.outcome?.sample}>
                <p class="prov-said">
                    {props.outcome?.why}
                    <Show when={props.outcome?.sample}>
                        {(sample) => (
                            <>
                                <span>{s.sample}</span>
                                <q>{sample()}</q>
                            </>
                        )}
                    </Show>
                    <Show when={props.outcome?.unlisted}>{s.unlisted}</Show>
                </p>
            </Show>
            <Show when={past()}>
                {(now) => (
                    <p class="prov-past">
                        {s.record(record(now()))}
                        {s.calls(
                            now().calls,
                            now().retries,
                            now().truncated_calls,
                        )}
                        <Show when={now().last_success_at}>
                            {(time) => s.lastGood(ago(time()))}
                        </Show>
                        <Show when={now().last_failure_at}>
                            {(time) => s.lastBad(ago(time()))}
                        </Show>
                    </p>
                )}
            </Show>
            <p class="prov-moves">
                <button
                    type="button"
                    class="ui-pill"
                    ref={(el) => (up = el)}
                    disabled={at() === 0}
                    onClick={() => move(-1)}
                >
                    {s.moveUp}
                </button>
                <button
                    type="button"
                    class="ui-pill"
                    ref={(el) => (down = el)}
                    disabled={at() === props.draft.models.length - 1}
                    onClick={() => move(1)}
                >
                    {s.moveDown}
                </button>
                <button type="button" class="ui-pill danger" onClick={remove}>
                    {s.removeModel}
                </button>
            </p>
        </div>
    );
}

function ModelItem(
    props: Shared & { row: DraftModel; open: boolean; onOpen(): void },
) {
    const entry = () => toEntry(props.row);
    const name = () => modelName(props.draft, entry().model) || s.unnamed;
    const wire = () => sentAs(props.row);
    /** 怎么去试这一行；要用存着的密钥时，这一行也得和存着的一样 */
    const way = (): Access | undefined => {
        const how = access(props.draft, props.saved);
        return how && "saved" in how && !asSaved(props.row, how.saved)
            ? undefined
            : how;
    };
    /** 现在试不了的原因，写在本来放结果的地方 */
    const notYet = (): string => {
        if (way() || !entry().model) return "";
        return props.saved || props.draft.keyFrom === "env"
            ? s.testFirst
            : s.testNoKey;
    };
    const [asking, setAsking] = createSignal(false);
    const outcome = (): Outcome | undefined => {
        const how = way();
        return (
            draftOutcome(props.draft, entry()) ??
            (how && "saved" in how
                ? lastTry(how.saved, entry().model)
                : undefined)
        );
    };
    const busy = () =>
        asking() || (!!props.saved && isTrying(props.saved.id, entry().model));
    const test = async () => {
        const how = way();
        if (!how || busy()) return;
        const of = basis(props.draft, entry());
        const { model } = entry();
        setAsking(true);
        const results =
            "saved" in how
                ? await tryModels(how.saved, [model])
                : await tryDraft(props.draft, how.key, entry());
        setAsking(false);
        if (results[model]) keepOutcome(of, results[model]);
    };
    return (
        <li>
            <div class="prov-model">
                <button
                    type="button"
                    class="prov-open"
                    aria-expanded={props.open}
                    aria-label={s.details(name())}
                    onClick={() => props.onOpen()}
                >
                    <Icon name="chevronRight" size={11} />
                    <span>
                        {name()}
                        <Show when={wire() !== name()}>
                            <small>{wire()}</small>
                        </Show>
                    </span>
                </button>
                <Show
                    when={notYet()}
                    fallback={
                        <Show when={outcome() || busy()}>
                            <LastTry outcome={outcome()} busy={busy()} />
                        </Show>
                    }
                >
                    {(why) => <span class="mod-last">{why()}</span>}
                </Show>
                <button
                    type="button"
                    class="ui-pill"
                    aria-label={s.tryNote(name())}
                    aria-disabled={busy()}
                    disabled={!way() || !entry().model}
                    onClick={() => void test()}
                >
                    {s.test}
                </button>
                <label class="ui-switch">
                    <span class="screen-reader">{s.enabled(name())}</span>
                    <input
                        type="checkbox"
                        role="switch"
                        checked={props.row.enabled}
                        onChange={(e) =>
                            props.onRow(props.row.id, {
                                enabled: e.currentTarget.checked,
                            })
                        }
                    />
                </label>
            </div>
            <Show when={props.open}>
                <Details {...props} name={name()} outcome={outcome()} />
            </Show>
        </li>
    );
}

export default function ModelRows(
    props: Shared & { ref?(el: HTMLElement): void },
) {
    const rows = () => props.draft.models;
    const [open, setOpen] = createSignal<number>();
    const [listing, setListing] = createSignal(false);
    const full = () => rows().length >= MAX_MODELS;
    const add = (model = "") => {
        const row = draftModel({ model });
        props.onChange([...rows(), row]);
        if (!model) setOpen(row.id);
    };
    const all = (change: (row: DraftModel) => DraftModel) =>
        props.onChange(rows().map(change));
    const copy = async () => {
        const lines = rows()
            .map(toEntry)
            .filter(({ model }) => model)
            .map(({ model, redirect_model: wire }) =>
                wire ? `${model},${wire}` : model,
            );
        try {
            await copyText(lines.join("\n"));
            toast.ok(s.copied(lines.length));
        } catch (cause) {
            toast.err(s.copyFailed(errText(cause)));
        }
    };
    const entries = (): MenuEntry[] => [
        {
            label: s.allOn,
            run: () => all((row) => ({ ...row, enabled: true })),
        },
        {
            label: s.allOff,
            run: () => all((row) => ({ ...row, enabled: false })),
        },
        "-",
        {
            label: s.lower,
            run: () => all((row) => renamed(row, (name) => name.toLowerCase())),
        },
        { label: s.strip, run: () => all((row) => renamed(row, bareName)) },
        "-",
        { label: s.copyList, icon: "copy", run: () => void copy() },
    ];
    /** 已经加进来的，按发送时的名称算 */
    const taken = createMemo(() => new Set(rows().map(sentAs)));
    return (
        <section class="prov-models" ref={(el) => props.ref?.(el)}>
            <header>
                <h3>{s.models}</h3>
                <output>{s.count(rows().length, MAX_MODELS)}</output>
                <button
                    type="button"
                    class="ui-pill"
                    aria-expanded={listing()}
                    onClick={() => setListing((on) => !on)}
                >
                    {listing() ? s.closeList : s.fetch}
                </button>
                <button
                    type="button"
                    class="ui-pill"
                    disabled={full()}
                    onClick={() => add()}
                >
                    {s.manual}
                </button>
                <button
                    type="button"
                    class="ui-icon"
                    aria-label={s.moreModelActions}
                    aria-haspopup="menu"
                    disabled={!rows().length}
                    onClick={(e) => showMenu(e.currentTarget, entries())}
                >
                    <Icon name="moreHorizontal" size={16} />
                </button>
            </header>
            <Show when={listing()}>
                <Listing
                    draft={props.draft}
                    saved={props.saved}
                    taken={taken()}
                    full={full()}
                    onAdd={add}
                    onStale={() => setListing(false)}
                />
            </Show>
            <Show when={full()}>
                <p class="set-note">{s.full(MAX_MODELS)}</p>
            </Show>
            <Show
                when={rows().length}
                fallback={<p class="set-none">{s.modelsNone}</p>}
            >
                <ul>
                    <For each={rows()}>
                        {(row) => (
                            <ModelItem
                                draft={props.draft}
                                saved={props.saved}
                                row={row}
                                onChange={props.onChange}
                                onRow={props.onRow}
                                open={open() === row.id}
                                onOpen={() =>
                                    setOpen((id) =>
                                        id === row.id ? undefined : row.id,
                                    )
                                }
                            />
                        )}
                    </For>
                </ul>
            </Show>
        </section>
    );
}
