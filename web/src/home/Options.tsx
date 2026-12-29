// 「选项」：平时用不着改。每项显示现在的值，跟随设置的写着设置里的那个；
// 改回原来的值就不再算改过。

import { createSignal, onMount, Show } from "solid-js";
import Segmented from "../components/Segmented";
import { ENGINES } from "../options";
import { settingsStore } from "../stores/settings";
import { Slider, Switch } from "../ui/controls";
import {
    changedCount,
    choices,
    choose,
    chooseOver,
    resetOptions,
    type Choices,
} from "./choices";
import { s } from "./strings";

/** 设置还没读到时，先按服务自己的默认值写 */
const DEFAULTS = { engine: "auto", concurrency: 10, context_guidance: true };
const initial = () => ({ ...DEFAULTS, ...settingsStore.settings() });

const names = <T extends string>(texts: Record<T, string>) =>
    (Object.keys(texts) as T[]).map((value) => ({
        value,
        label: texts[value],
    }));

function Row<T extends string>(props: {
    label: string;
    options: { value: T; label: string }[];
    value: T;
    onChange(value: T): void;
}) {
    return (
        <div class="home-option">
            <span>{props.label}</span>
            <Segmented
                options={props.options}
                value={props.value}
                onChange={(value) => props.onChange(value)}
                ariaLabel={props.label}
            />
        </div>
    );
}

function Text(props: {
    name: "main" | "model" | "key";
    label: string;
    note?: string;
    focus?: boolean;
}) {
    let input!: HTMLInputElement;
    onMount(() => props.focus && input.focus());
    return (
        <label class="home-option-text">
            {props.label}
            <input
                ref={(el) => (input = el)}
                type={props.name === "key" ? "password" : "text"}
                autocomplete="off"
                spellcheck={false}
                value={choices[props.name]}
                onInput={(e) => choose({ [props.name]: e.currentTarget.value })}
            />
            <Show when={props.note}>
                <small>{props.note}</small>
            </Show>
        </label>
    );
}

export default function Options() {
    const engine = () => choices.engine || initial().engine;
    const parallel = () => choices.concurrency ?? initial().concurrency;
    // 改过里面的项，或刚说要手动填写模型时，直接展开
    const [more] = createSignal(
        choices.typed ||
            choices.prefer !== "" ||
            !!(choices.main || choices.glossary || choices.key) ||
            choices.html ||
            choices.share ||
            !choices.terms ||
            !choices.abstract ||
            !choices.title ||
            choices.author,
    );
    const toggle = (
        name: "abstract" | "title" | "author" | "terms" | "share",
        label: string,
        note?: string,
    ) => (
        <Switch
            label={label}
            note={note}
            checked={choices[name]}
            onChange={(on) => choose({ [name]: on })}
        />
    );
    return (
        <>
            <header>
                <h2>{s.options}</h2>
                <Show when={changedCount()}>
                    <button
                        type="button"
                        class="ui-link"
                        onClick={resetOptions}
                    >
                        {s.reset}
                    </button>
                </Show>
            </header>
            <Row
                label={s.engine}
                options={ENGINES.map((value) => ({
                    value,
                    label:
                        (s.engines as Record<string, string>)[value] ?? value,
                }))}
                value={engine()}
                onChange={(value) =>
                    chooseOver(
                        "engine",
                        value as Choices["engine"],
                        initial().engine,
                    )
                }
            />
            <Slider
                label={s.parallel}
                min={1}
                max={16}
                step={1}
                value={parallel()}
                text={s.parts(parallel())}
                initial={initial().concurrency}
                onInput={(value) =>
                    chooseOver("concurrency", value, initial().concurrency)
                }
            />
            <Switch
                label={s.guidance}
                note={s.guidanceNote}
                checked={choices.guidance ?? initial().context_guidance}
                onChange={(on) =>
                    chooseOver("guidance", on, initial().context_guidance)
                }
            />
            <details open={more()}>
                <summary>{s.more}</summary>
                <Show when={choices.typed}>
                    <Text name="model" label={s.modelName} focus />
                </Show>
                <h3>{s.what}</h3>
                {toggle("abstract", s.abstract)}
                {toggle("title", s.paperTitle)}
                {toggle("author", s.author)}
                <h3>{s.how}</h3>
                {toggle("terms", s.terms, s.termsNote)}
                {toggle("share", s.share, s.shareNote)}
                <Row
                    label={s.reuse}
                    options={names(s.reuses)}
                    value={choices.prefer}
                    onChange={(prefer) => choose({ prefer })}
                />
                <Row
                    label={s.source}
                    options={names(s.sources)}
                    value={choices.html ? "html" : "latex"}
                    onChange={(value) => choose({ html: value === "html" })}
                />
                <Text name="main" label={s.main} note={s.mainNote} />
                <label class="home-option-text">
                    {s.glossary}
                    <textarea
                        rows={3}
                        spellcheck={false}
                        value={choices.glossary}
                        onInput={(e) =>
                            choose({ glossary: e.currentTarget.value })
                        }
                    />
                    <small>{s.glossaryNote}</small>
                </label>
                <Text name="key" label={s.key} note={s.keyOnce} />
            </details>
        </>
    );
}
