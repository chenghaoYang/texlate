// ProviderEditor —— 添加或编辑一个模型服务的对话框。改动存储之后才算数；没存就关上，
// 会留一条能回来接着改的提示。

import { createMemo, createSignal, Show, untrack, type JSX } from "solid-js";
import { createStore, unwrap } from "solid-js/store";
import { API_DIALECTS, errText } from "../api/client";
import Dialog, { lingering } from "../components/Dialog";
import Icon from "../components/Icon";
import { serviceName } from "../modelName";
import { Pick, Row } from "../settings/form";
import { holdPlace } from "../ui/place";
import {
    keyGoesTo,
    keyless,
    problem,
    providerName,
    switchPreset,
    type Draft,
} from "./draft";
import { AtOnce, Field } from "./Field";
import ModelRows from "./ModelRows";
import { presets, providerOf, store } from "./providers";
import { s } from "./strings";

export interface Editing {
    draft: Draft;
    /** 打开时的样子，关上时与它比就知道改没改过 */
    before: string;
    /** 打开后先去哪里 */
    at?: "key" | "models";
}
export const begin = (draft: Draft, at?: Editing["at"]): Editing => ({
    draft,
    before: JSON.stringify(draft),
    at,
});

/** 各家发放密钥的页面 */
const KEY_PAGES: Record<string, string> = {
    deepseek: "https://platform.deepseek.com/api_keys",
    openai: "https://platform.openai.com/api-keys",
    anthropic: "https://platform.claude.com/settings/keys",
    openrouter: "https://openrouter.ai/settings/keys",
    qwen: "https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key",
};

function Editor(props: {
    editing: Editing;
    open: boolean;
    onClose(): void;
    onDrop(left: Editing): void;
}) {
    // 换一个服务编辑时整个重来，所以只取打开时的那一份
    const { draft: from, before, at } = untrack(() => props.editing);
    const [draft, setDraft] = createStore<Draft>(structuredClone(from));
    const [saving, setSaving] = createSignal(false);
    const [failure, setFailure] = createSignal("");
    let name!: HTMLInputElement;
    let address!: HTMLInputElement;
    let secret: HTMLInputElement | undefined;
    let models!: HTMLElement;

    const saved = () => (draft.id ? providerOf(draft.id) : undefined);
    const title = () =>
        draft.id
            ? s.editTitle(serviceName(saved()?.name ?? from.name))
            : s.addTitle;
    const preset = () => presets().find(({ id }) => id === draft.preset);
    const choices = createMemo(() => {
        const known = presets().map((each) => ({
            value: each.id,
            label: providerName(each),
        }));
        return known.some(({ value }) => value === draft.preset)
            ? known
            : [{ value: draft.preset, label: draft.preset }, ...known];
    });
    const protocols = () =>
        [...new Set([...API_DIALECTS, draft.protocol])].map((value) => ({
            value,
            label: s.protocols[value] ?? value,
        }));
    const why = () => problem(draft);
    /** 「更多」里有不是缺省的值时一打开就展开 */
    const unusual = () =>
        from.max_concurrency !== null ||
        (!!from.id && from.protocol !== (preset()?.protocol ?? "auto"));

    const close = () => {
        const left = structuredClone(unwrap(draft));
        props.onClose();
        if (JSON.stringify(left) !== before)
            props.onDrop({ draft: left, before });
    };
    const save = async () => {
        if (saving() || why()) return;
        const goBack = holdPlace();
        setSaving(true);
        setFailure("");
        try {
            await store(structuredClone(unwrap(draft)));
            props.onClose();
        } catch (cause) {
            setFailure(s.saveFailed(errText(cause)));
        } finally {
            setSaving(false);
        }
        if (failure()) goBack();
    };
    /** 清掉存着的密钥，或者反悔。刚按的那个按钮随即不见，焦点留在密钥这一项 */
    const clearKey = (on: boolean) => {
        setDraft({
            clear_credentials: on,
            api_key: "",
            key_env: on ? "" : (saved()?.key_env ?? ""),
        });
        secret?.focus();
    };
    /** 添加时先填还空着的；从「填写…」「选模型…」来的直接到那里 */
    const first = () => {
        if (at === "models") return models.querySelector("button") ?? undefined;
        if (at === "key") return secret;
        if (draft.id) return name;
        return draft.base_url && !keyless(draft) ? secret : address;
    };

    const hasKey = () => !!saved()?.has_api_key;
    /** 填着的环境变量服务读不读得到；不知道时为空 */
    const envKnown = (): boolean | undefined => {
        const name = draft.key_env.trim();
        if (!name) return undefined;
        if (name === saved()?.key_env) return saved()?.has_env_key;
        return name === preset()?.key_env ? preset()?.has_env_key : undefined;
    };
    const keyNote = (): JSX.Element => {
        if (draft.clear_credentials)
            return (
                <>
                    {s.keyCleared}
                    <button
                        type="button"
                        class="prov-link"
                        onClick={() => clearKey(false)}
                    >
                        {s.keepKey}
                    </button>
                </>
            );
        if (draft.keyFrom === "env") {
            const known = envKnown();
            if (known === undefined) return undefined;
            return known ? s.envFound : s.envMissing;
        }
        const host = keyGoesTo(draft, saved());
        if (host) return s.keyFollows(host);
        const page = KEY_PAGES[draft.preset];
        return page && !hasKey() ? (
            <a
                class="prov-link"
                href={page}
                target="_blank"
                rel="noopener noreferrer"
            >
                {s.getKey(preset() ? providerName(preset()!) : draft.preset)}
            </a>
        ) : undefined;
    };
    const Secret = () => (
        <input
            ref={(el) => (secret = el)}
            type="password"
            autocomplete="off"
            aria-label={s.key}
            placeholder={
                hasKey()
                    ? s.keyKept
                    : keyless(draft)
                      ? s.keyOptional
                      : s.keyPlaceholder
            }
            value={draft.api_key}
            onInput={(e) =>
                setDraft({
                    api_key: e.currentTarget.value,
                    clear_credentials: false,
                })
            }
        />
    );
    const Variable = () => (
        <input
            ref={(el) => (secret = el)}
            type="text"
            autocomplete="off"
            spellcheck={false}
            aria-label={s.keyEnv}
            placeholder={s.envPlaceholder}
            value={draft.key_env}
            onInput={(e) =>
                setDraft({
                    key_env: e.currentTarget.value,
                    clear_credentials: false,
                })
            }
        />
    );

    return (
        <Dialog
            open={props.open}
            onClose={close}
            busy={saving()}
            form
            ariaLabel={title()}
            class="prov"
            first={first}
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    void save();
                }}
            >
                <h2>{title()}</h2>
                <div class="prov-body" inert={saving()}>
                    <Row label={s.provider}>
                        <Pick
                            label={s.provider}
                            value={draft.preset}
                            choices={choices()}
                            onChange={(id) =>
                                setDraft(switchPreset(draft, presets(), id))
                            }
                        />
                    </Row>
                    <Field label={s.name}>
                        <input
                            ref={(el) => (name = el)}
                            type="text"
                            aria-label={s.name}
                            maxlength={48}
                            placeholder={s.namePlaceholder}
                            value={draft.name}
                            onInput={(e) =>
                                setDraft("name", e.currentTarget.value)
                            }
                        />
                    </Field>
                    <Field label={s.url}>
                        <input
                            ref={(el) => (address = el)}
                            type="text"
                            inputmode="url"
                            autocomplete="off"
                            spellcheck={false}
                            aria-label={s.url}
                            placeholder="https://…"
                            value={draft.base_url}
                            onInput={(e) =>
                                setDraft("base_url", e.currentTarget.value)
                            }
                        />
                    </Field>
                    <Field label={s.key} note={keyNote()}>
                        <Show
                            when={draft.keyFrom === "typed"}
                            fallback={<Variable />}
                        >
                            <Secret />
                        </Show>
                        <Show
                            when={
                                (hasKey() || saved()?.key_env) &&
                                !draft.clear_credentials
                            }
                        >
                            <button
                                type="button"
                                class="ui-pill"
                                onClick={() => clearKey(true)}
                            >
                                {s.clearKey}
                            </button>
                        </Show>
                        <Pick
                            label={s.keyFrom}
                            value={draft.keyFrom}
                            choices={[
                                { value: "typed", label: s.keyTyped },
                                { value: "env", label: s.keyEnv },
                            ]}
                            onChange={(keyFrom) => setDraft({ keyFrom })}
                        />
                    </Field>
                    <ModelRows
                        ref={(el) => (models = el)}
                        draft={draft}
                        saved={saved()}
                        onChange={(rows) => setDraft("models", rows)}
                        onRow={(id, change) =>
                            setDraft("models", (row) => row.id === id, change)
                        }
                    />
                    <details class="prov-more" open={unusual()}>
                        <summary>
                            <Icon name="chevronRight" size={11} />
                            {s.more}
                        </summary>
                        <Row label={s.protocol} note={s.protocolNote}>
                            <Pick
                                label={s.protocol}
                                value={draft.protocol}
                                choices={protocols()}
                                onChange={(protocol) => setDraft({ protocol })}
                            />
                        </Row>
                        <Row label={s.limit} note={s.limitNote}>
                            <AtOnce
                                label={s.limit}
                                value={draft.max_concurrency}
                                onChange={(max_concurrency) =>
                                    setDraft({ max_concurrency })
                                }
                            />
                        </Row>
                    </details>
                </div>
                <footer class="tx-dialog-foot">
                    <p
                        classList={{ alert: !!failure() }}
                        role={failure() ? "alert" : "status"}
                    >
                        {failure() || why()}
                    </p>
                    <button
                        type="button"
                        class="btn-ghost"
                        disabled={saving()}
                        onClick={close}
                    >
                        {s.cancel}
                    </button>
                    <button
                        type="submit"
                        class="btn-primary"
                        disabled={saving() || !!why()}
                    >
                        {saving() ? s.saving : s.save}
                    </button>
                </footer>
            </form>
        </Dialog>
    );
}

export default function ProviderEditor(props: {
    editing?: Editing;
    onClose(): void;
    /** 没有存储就关上了，改过的内容还在这里 */
    onDrop(left: Editing): void;
}) {
    const last = lingering(() => props.editing);
    return (
        <Show when={last()} keyed>
            {(editing) => (
                <Editor
                    editing={editing}
                    open={props.editing === editing}
                    onClose={props.onClose}
                    onDrop={props.onDrop}
                />
            )}
        </Show>
    );
}
