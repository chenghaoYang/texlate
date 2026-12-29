// settings —— 排版选了什么、改过什么。改动记在当前那套预设上，切走再切回来还在。

import { createSignal, onCleanup, onMount, untrack } from "solid-js";
import { PAPER_THEME_IDS } from "../theme/catalog";
import { prepare, standIn } from "./faces";
import {
    PAIRING_IDS,
    pairingOf,
    PRESET_IDS,
    presetOf,
    VIEWS,
    type PairingId,
    type Preset,
    type PresetId,
    type View,
} from "./table";

/** 正文怎样对齐；auto 时一行够长才两端对齐 */
export const ALIGNS = ["auto", "justify", "start"] as const;
/** 对照时英文是中文的几倍 */
export const SECOND = [0.85, 0.9, 1] as const;
export const RANGES = {
    size: { min: 14, max: 28, step: 1 },
    line: { min: 1.5, max: 2.1, step: 0.05 },
    measure: { min: 28, max: 44, step: 2 },
    track: { min: 0, max: 0.06, step: 0.01 },
} as const;

/** 一套预设定下来的全部取值，每一项都能单独改 */
export interface Look extends Required<
    Pick<Preset, "fonts" | "size" | "line" | "measure" | "paragraph">
> {
    light: Preset["light"];
    dark: Preset["dark"];
    align: (typeof ALIGNS)[number];
    /** 字距（em） */
    track: number;
    second: (typeof SECOND)[number];
}

interface Saved {
    preset: PresetId;
    /** 每套预设上改过的几项，与预设一样的不记 */
    changes: Partial<Record<PresetId, Partial<Look>>>;
    view: View;
    /** 当前段落清晰，其余略淡 */
    focus: boolean;
    /** 英文在行末按音节断开 */
    hyphens: boolean;
}

// ---------------------------------------------------------------- 存取

export const TYPE_KEY = "texlate-type";

const oneOf =
    (values: readonly unknown[]) =>
    (value: unknown): boolean =>
        values.includes(value);
const within =
    ({ min, max }: { min: number; max: number }) =>
    (value: unknown): boolean =>
        typeof value === "number" && value >= min && value <= max;

const VALID: Record<keyof Look, (value: unknown) => boolean> = {
    fonts: oneOf(PAIRING_IDS),
    size: within(RANGES.size),
    line: within(RANGES.line),
    measure: within(RANGES.measure),
    paragraph: oneOf(["gap", "indent"]),
    light: oneOf(PAPER_THEME_IDS),
    dark: oneOf(PAPER_THEME_IDS),
    align: oneOf(ALIGNS),
    track: within(RANGES.track),
    second: oneOf(SECOND),
};
type Loose = Record<string, unknown>;
const record = (value: unknown): Loose =>
    value && typeof value === "object" ? (value as Loose) : {};

/** 存的内容可能来自别的版本，认不出的项目各自退回预设 */
function read(): Saved {
    let raw: Loose = {};
    try {
        raw = record(JSON.parse(localStorage.getItem(TYPE_KEY) ?? "{}"));
    } catch {
        // 读不到或读坏了都从头来
    }
    const changes: Saved["changes"] = {};
    for (const id of PRESET_IDS) {
        const own = Object.entries(record(record(raw.changes)[id])).filter(
            ([key, value]) => VALID[key as keyof Look]?.(value),
        );
        if (own.length) changes[id] = Object.fromEntries(own);
    }
    const known = <T>(values: readonly T[], value: unknown): T =>
        values.find((one) => one === value) ?? values[0];
    return {
        preset: known(PRESET_IDS, raw.preset),
        changes,
        view: known(VIEWS, raw.view),
        focus: raw.focus === true,
        hyphens: raw.hyphens !== false,
    };
}

const [saved, setSaved] = createSignal(read());

function save(next: Partial<Saved>): void {
    setSaved((was) => ({ ...was, ...next }));
    try {
        localStorage.setItem(TYPE_KEY, JSON.stringify(saved()));
    } catch {
        // 隐私模式下只在当前页面生效
    }
}

/** 另一个标签页改过之后重新读一遍 */
export const refreshType = (): void => hold(() => void setSaved(read()));

// ---------------------------------------------------------------- 正在显示的长文

/** 一页正在显示的长文 */
export interface LongText {
    /** 改排版时由它留住读到的那一行 */
    hold(change: () => void): void;
    /** 页面上有哪些字，换字体之前先把它们备齐 */
    text(): string;
    /** 带着原文，可以选只看译文还是对照着看 */
    bilingual?(): boolean;
    /** 整页的版面也照设置来：行宽、段落、对齐、纸色、焦点模式。不写就只管字 */
    layout?(): boolean;
}
const [pages, setPages] = createSignal<readonly LongText[]>([]);

/** 显示长文的组件都要调用（须在组件内）：备齐当前的字体，换排版时留住读到的那一行 */
export function provideLongText(page: LongText): void {
    onMount(() => void prepare(fonts(), page.text()));
    setPages((list) => [...list, page]);
    onCleanup(() => setPages((list) => list.filter((one) => one !== page)));
}

/** 面板里要不要给「显示」这一项 */
export const bilingual = (): boolean =>
    pages().some((page) => page.bilingual?.());
/** 面板里要不要给行宽、纸色这些 */
export const laidOut = (): boolean => pages().some((page) => page.layout?.());

/** 做一次会让全文重排的改动，每一页读到的那一行都不动 */
export function hold(change: () => void): void {
    let run = change;
    for (const page of untrack(pages)) {
        const inner = run;
        run = () => page.hold(inner);
    }
    run();
}

const words = (): string =>
    untrack(pages)
        .map((page) => page.text())
        .join("");

// ---------------------------------------------------------------- 读

/** 逐段对照时英文只有中文的九成大，行太长就读不过来，窄一些 */
const PAIR_MEASURE = 34;

function resolve(id: PresetId, own: Partial<Look> = {}): Look {
    const base = presetOf(id);
    const fonts = own.fonts ?? base.fonts;
    const pairing = pairingOf(standIn(fonts));
    // 换了字体搭配，行距与行宽就跟着新字体走
    const kept = fonts === base.fonts ? base : undefined;
    const measure = kept?.measure ?? pairing.measure;
    return {
        size: base.size,
        line: kept?.line ?? pairing.line,
        measure: view() === "pair" ? Math.min(measure, PAIR_MEASURE) : measure,
        paragraph: base.paragraph,
        light: base.light,
        dark: base.dark,
        align: "auto",
        track: 0,
        second: 0.9,
        ...own,
        fonts,
    };
}

const own = (): Partial<Look> => saved().changes[saved().preset] ?? {};

/** 那一套预设，连同在它上面改过的几项 */
export const lookOf = (id: PresetId): Look => resolve(id, saved().changes[id]);
/** 现在的取值 */
export const look = (): Look => lookOf(saved().preset);
/** 除了字体，别的都没调过时的样子；行距与行宽的默认值取决于用哪种字体 */
export const usual = (): Look =>
    resolve(saved().preset, own().fonts && { fonts: own().fonts });
export const changed = (): boolean => Object.keys(own()).length > 0;

export const view = (): View => saved().view;
export const focusMode = (): boolean => saved().focus;
export const hyphens = (): boolean => saved().hyphens;

/** 字体还在路上时先选中，正文等字体齐了再换 */
const [coming, setComing] = createSignal<{
    preset?: PresetId;
    fonts?: PairingId;
}>();
export const preset = (): PresetId => coming()?.preset ?? saved().preset;
export const fonts = (): PairingId => coming()?.fonts ?? look().fonts;
export const swapping = (): boolean => coming() !== undefined;

/** 38 字宽正好是 34 个 em，英文约 72 个字符一行 */
const ENGLISH = 34 / 38;
/** 这种显示下一行宽几个 em */
export const measure = (): number =>
    view() === "en" ? Math.round(look().measure * ENGLISH) : look().measure;

// ---------------------------------------------------------------- 改

/** 字体备齐了再换。期间又点了别的，这一次就作罢 */
async function swap(
    next: NonNullable<ReturnType<typeof coming>>,
    to: PairingId,
    change: () => void,
): Promise<void> {
    setComing(next);
    await prepare(to, words());
    if (coming() !== next) return;
    hold(() => {
        setComing();
        change();
    });
}

/** 在当前预设上改几项。改回预设原来的样子就不算改过 */
function edit(change: Partial<Look>): void {
    const { preset: id, changes } = saved();
    const next = { ...own(), ...change };
    for (const key of Object.keys(next) as (keyof Look)[]) {
        const { [key]: value, ...rest } = next;
        if (value === resolve(id, rest)[key]) delete next[key];
    }
    save({ changes: { ...changes, [id]: next } });
}

export const tune = (change: Partial<Look>): void => hold(() => edit(change));

export function choosePreset(id: PresetId): void {
    if (id === preset()) return;
    const from = presetOf(saved().preset);
    const to = presetOf(id);
    void swap({ preset: id }, lookOf(id).fonts, () =>
        save({
            preset: id,
            // 离开带着显示方式的预设，回到只看译文；自己另外选过的不动
            view: to.view ?? (from.view === view() ? "zh" : view()),
        }),
    );
}

export const chooseFonts = (id: PairingId): void =>
    void swap({ fonts: id }, id, () => edit({ fonts: id }));

export function restore(): void {
    const { preset: id, changes } = saved();
    void swap({}, presetOf(id).fonts, () =>
        save({ changes: { ...changes, [id]: undefined } }),
    );
}

export const setView = (view: View): void => hold(() => save({ view }));
export const setFocusMode = (focus: boolean): void => save({ focus });
export const setHyphens = (hyphens: boolean): void =>
    hold(() => save({ hyphens }));

/** 大一号或小一号，到头就停；`undefined` 回到预设的字号 */
export function resize(by?: number): void {
    const { min, max } = RANGES.size;
    const now = look().size;
    const next = by === undefined ? usual().size : now + by;
    const size = Math.min(Math.max(next, min), max);
    if (size !== now) tune({ size });
}

/**
 * 纸色以前单独存一份，两种外观共用。头一次启动时记到当前预设上，旧的随即删掉。
 * 「跟随界面」是那时的默认值，不算选过。
 */
function adoptPaper(): void {
    const key = "texlate-paper-theme";
    try {
        const old = localStorage.getItem(key);
        localStorage.removeItem(key);
        const paper = PAPER_THEME_IDS.find((id) => id === old);
        if (paper && paper !== "auto") edit({ light: paper, dark: paper });
    } catch {
        // 隐私模式下没有存过
    }
}
adoptPaper();
