// parts —— 排版设置的各个控件。「Aa」面板和设置页各取所需，自己排列。

import { createUniqueId, For, Show, type JSX } from "solid-js";

import Segmented from "../components/Segmented";
import { currentLang } from "../i18n";
import { PAPER_THEME_IDS, paperName } from "../theme/catalog";
import { readerPalette, resolvePaper } from "../theme/palette";
import {
    interfaceScheme,
    paperTheme,
    UI_THEME_IDS,
    uiTheme,
} from "../theme/preferences";
import { Slider, Switch } from "../ui/controls";
import { prepare, stacks, standIn, usable } from "./faces";
import {
    changed,
    chooseFonts,
    choosePreset,
    focusMode,
    fonts,
    hold,
    hyphens,
    look,
    lookOf,
    preset,
    RANGES,
    resize,
    restore,
    SECOND,
    setFocusMode,
    setHyphens,
    setView,
    tune,
    usual,
    view,
    type Look,
} from "./settings";
import { ty } from "./strings";
import {
    PAIRING_IDS,
    pairingOf,
    PRESET_IDS,
    presetOf,
    VIEWS,
    type PairingId,
    type PresetId,
} from "./table";
import "./typography.css";

const named = (name: { zh: string; en: string }) => name[currentLang()];

/** 一组可选的小样。底下是原生单选框，方向键与读屏不自造 */
function Choices<T extends string>(props: {
    label: string;
    class: string;
    options: readonly T[];
    value: T;
    name(id: T): string;
    /** 说明文字的 id */
    describedBy?: string;
    onChoose(id: T): void;
    children(id: T): JSX.Element;
}) {
    const group = createUniqueId();
    return (
        <div
            class={props.class}
            role="radiogroup"
            aria-label={props.label}
            aria-describedby={props.describedBy}
        >
            <For each={props.options}>
                {(id) => (
                    <label class="ty-choice" title={props.name(id)}>
                        <input
                            type="radio"
                            name={group}
                            value={id}
                            aria-label={props.name(id)}
                            checked={props.value === id}
                            onChange={() => props.onChoose(id)}
                        />
                        {props.children(id)}
                    </label>
                )}
            </For>
        </div>
    );
}

/** 左边写名字，右边放控件 */
export function Row(props: { label: string; children: JSX.Element }) {
    return (
        <div class="ty-row">
            <span aria-hidden="true">{props.label}</span>
            {props.children}
        </div>
    );
}

let warm = false;
/** 每种字体都写着自己的名字，指到按钮上时先取来，展开时不必等 */
export function warmUp(): void {
    if (warm) return;
    warm = true;
    const names = [
        ...PRESET_IDS.map((id) => presetOf(id).name.zh),
        ...PAIRING_IDS.map((id) => pairingOf(id).name.zh),
        ...ty.sample,
    ].join("");
    for (const id of PAIRING_IDS.filter(usable)) void prepare(id, names);
}

// ---------------------------------------------------------------- 常用的四样

/** 每张卡片用那套预设自己的纸色和字体写名字，下面一行样张 */
export function Presets() {
    const card = (id: PresetId): JSX.CSSProperties => {
        const own = lookOf(id);
        const fonts = standIn(own.fonts);
        const { head, mixed, whole } = stacks(fonts);
        const { weight } = pairingOf(fonts);
        const { style, scheme } = readerPalette(
            resolvePaper(own[interfaceScheme()]),
        );
        return {
            ...style,
            "--card-head": head,
            "--card-text": mixed,
            "--card-latin": whole,
            "--card-weight": weight.head,
            "--card-text-weight":
                scheme === "dark" ? weight.night : weight.body,
            "--card-scale": pairingOf(fonts).scale,
        };
    };
    const [first, second] = ty.sample;
    return (
        <Choices
            label={ty.presets}
            class="ty-presets"
            options={PRESET_IDS}
            value={preset()}
            name={(id) => named(presetOf(id).name)}
            onChoose={choosePreset}
        >
            {(id) => (
                <span class="ty-card" style={card(id)} aria-hidden="true">
                    <strong>{named(presetOf(id).name)}</strong>
                    <Show
                        when={presetOf(id).view}
                        fallback={<span>{`${first} ${second}`}</span>}
                    >
                        <span>{first}</span>
                        <small>{second}</small>
                    </Show>
                </span>
            )}
        </Choices>
    );
}

export function TextSize() {
    const { min, max } = RANGES.size;
    const step = (by: -1 | 1, label: string, end: number) => (
        <button
            type="button"
            title={label}
            aria-label={label}
            disabled={look().size === end}
            onClick={() => resize(by)}
        >
            A
        </button>
    );
    return (
        <div class="ty-size" role="group" aria-label={ty.size}>
            {step(-1, ty.smaller, min)}
            <button
                type="button"
                title={ty.usualSize}
                aria-live="polite"
                onClick={() => resize()}
            >
                {look().size}
            </button>
            {step(1, ty.bigger, max)}
        </div>
    );
}

export const Scheme = () => (
    <Segmented
        ariaLabel={ty.scheme}
        options={UI_THEME_IDS.map((value) => ({
            value,
            label: ty.schemes[value],
        }))}
        value={uiTheme.get()}
        onChange={(scheme) => hold(() => uiTheme.set(scheme))}
    />
);

export const Views = () => (
    <Segmented
        ariaLabel={ty.view}
        options={VIEWS.map((value) => ({ value, label: ty.views[value] }))}
        value={view()}
        onChange={setView}
    />
);

/** 改过才出现 */
export const Restore = () => (
    <Show when={changed()}>
        <button type="button" class="ui-link" onClick={restore}>
            {ty.restore}
        </button>
    </Show>
);

// ---------------------------------------------------------------- 自定

/** 每种搭配用自己的字写名字。没装的不列；已经选了却没装的留着，说明现在用什么顶替 */
export function Fonts() {
    const note = createUniqueId();
    const missing = (id: PairingId) => standIn(id) !== id;
    return (
        <>
            <Choices
                label={ty.fonts}
                class="ty-fonts"
                options={PAIRING_IDS.filter(
                    (id) => usable(id) || id === fonts(),
                )}
                value={fonts()}
                name={(id) =>
                    `${named(pairingOf(id).name)} ${pairingOf(id).latin[0]}`
                }
                describedBy={missing(fonts()) ? note : undefined}
                onChoose={chooseFonts}
            >
                {(id) => (
                    <span
                        class="ty-font"
                        aria-hidden="true"
                        style={{
                            "--card-text": stacks(standIn(id)).mixed,
                            "--card-latin": stacks(standIn(id)).whole,
                            "--card-scale": pairingOf(standIn(id)).scale,
                        }}
                    >
                        <strong>{pairingOf(id).name.zh}</strong>
                        <small>
                            {missing(id)
                                ? ty.notInstalled
                                : pairingOf(id).latin[0]}
                        </small>
                    </span>
                )}
            </Choices>
            <Show when={missing(fonts())}>
                <p id={note} class="ty-note">
                    {ty.fontsMissing(named(pairingOf(fonts()).name))}
                </p>
            </Show>
        </>
    );
}

type Measured = "line" | "measure" | "track";
/** 滑杆经过这套预设原来的数值时有一道刻痕，双击回到那里 */
function Amount(props: {
    item: Measured;
    label: string;
    value: number;
    text: string;
}) {
    const range = () => RANGES[props.item];
    const mark = () => {
        const { min, max } = range();
        return (usual()[props.item] - min) / (max - min);
    };
    return (
        <div class="ty-amount" style={{ "--mark": mark() }}>
            <Slider
                label={props.label}
                {...range()}
                value={props.value}
                text={props.text}
                initial={usual()[props.item]}
                onInput={(value) => tune({ [props.item]: round(value) })}
            />
        </div>
    );
}
/** 滑杆给出的是 1.7500000000000002 这样的数 */
const round = (value: number) => Math.round(value * 100) / 100;

/** 一行再长，眼睛就不容易找回下一行的开头 */
const COMFORTABLE = 40;

export const LineSpacing = () => (
    <Amount
        item="line"
        label={ty.line}
        value={look().line}
        text={look().line.toFixed(2)}
    />
);
export const LineLength = () => (
    <Amount
        item="measure"
        label={ty.measure}
        value={look().measure}
        text={(look().measure > COMFORTABLE ? ty.lettersWide : ty.letters)(
            look().measure,
        )}
    />
);

/** 一项设置的几个选择，排成一行分段按钮 */
function Choice<K extends "paragraph" | "align">(props: {
    item: K;
    label: string;
    names: Record<Look[K], string>;
}) {
    const options = () =>
        Object.entries<string>(props.names).map(([value, label]) => ({
            value: value as Look[K],
            label,
        }));
    return (
        <Row label={props.label}>
            <Segmented
                ariaLabel={props.label}
                options={options()}
                value={look()[props.item]}
                onChange={(value) => tune({ [props.item]: value })}
            />
        </Row>
    );
}

export const Paragraphs = () => (
    <>
        <Choice item="paragraph" label={ty.paragraph} names={ty.paragraphs} />
        <Choice item="align" label={ty.align} names={ty.aligns} />
    </>
);

/** 纸色只画成一排圆点，名字写在上面；浅色与深色外观各记一种 */
export function Papers() {
    return (
        <div class="ty-papers">
            <div class="ty-row">
                <span>{ty.paper}</span>
                <output>{paperName(paperTheme.get())}</output>
            </div>
            <Choices
                label={ty.paper}
                class="ty-dots"
                options={PAPER_THEME_IDS}
                value={paperTheme.get()}
                name={paperName}
                onChoose={paperTheme.set}
            >
                {(id) => (
                    <span
                        class="ty-dot"
                        aria-hidden="true"
                        style={readerPalette(resolvePaper(id)).style}
                    >
                        文
                    </span>
                )}
            </Choices>
        </div>
    );
}

export const LetterSpacing = () => (
    <Amount
        item="track"
        label={ty.track}
        value={look().track}
        text={
            look().track ? `+${Math.round(look().track * 100)}%` : ty.trackNone
        }
    />
);

export const OriginalSize = () => (
    <Row label={ty.second}>
        <Segmented
            ariaLabel={ty.second}
            options={SECOND.map((size) => ({
                value: String(size),
                label: ty.seconds[size],
            }))}
            value={String(look().second)}
            onChange={(size) =>
                tune({ second: Number(size) as Look["second"] })
            }
        />
    </Row>
);

export const Hyphens = () => (
    <Switch label={ty.hyphens} checked={hyphens()} onChange={setHyphens} />
);

export const Focus = () => (
    <Switch
        label={ty.focus}
        note={ty.focusNote}
        checked={focusMode()}
        onChange={setFocusMode}
    />
);
