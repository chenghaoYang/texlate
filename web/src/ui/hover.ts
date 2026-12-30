// 悬停卡，全站只用这一套节奏：停 150 毫秒先去取内容，停满 400 弹出，离开 300 关上；
// 已经有一张开着、或刚关上不久时，移到下一个只要停 150 就换。
//
// 「现在开着哪张」由所有卡片共用，弹出新的就关掉旧的。按下、滚动、拖动、打字、改窗口大小都当场
// 收起；键盘走到触发处不弹，按空格才看。点开的一直留着，指针移开不关，别处的悬停也顶不掉。

import { createSignal, onCleanup } from "solid-js";

export const HOVER_FETCH = 150;
export const HOVER_OPEN = 400;
export const HOVER_CLOSE = 300;
export const HOVER_SKIP = 300;
/** 该弹出时内容还没取到，最多再等这么久；更晚到的不再换进来，免得卡片在眼前变样 */
const GRACE = 150;

interface Live {
    trigger(): Element | undefined;
    panel(): Element | undefined;
    shown(): unknown;
    held(): boolean;
    close(): void;
    walks?: boolean;
}

let current: Live | undefined;
let shutAt = -Infinity;
/** 开着的那张，和正等着弹出的那张 */
const live = new Set<Live>();

/** 按住修饰键、用 ⌘C 复制卡片里的字，都不算打字 */
const quiet = (e: KeyboardEvent) =>
    e.metaKey || e.ctrlKey || e.key === "Shift" || e.key === "Alt";

/** 按在触发处上的这几下由它自己处理，否则先关上又弹出来 */
const presses = (e: Event) =>
    e instanceof KeyboardEvent
        ? e.key === " " || e.key === "Enter"
        : e.type === "pointerdown";

/** 在触发处里走到下一项的几个键 */
const WALKS = /^(?:Arrow|Home$|End$)/;

function interrupt(e: Event) {
    const key = e instanceof KeyboardEvent ? e : undefined;
    if (key && quiet(key)) return;
    const inside = (el?: Element) =>
        e.target instanceof Node && !!el?.contains(e.target);
    for (const card of [...live]) {
        if (inside(card.panel())) continue;
        const own = presses(e) || (card.walks && key && WALKS.test(key.key));
        if (own && inside(card.trigger())) continue;
        // Esc 一次只退一层：先收起卡片，后面的面板留着
        if (key?.key === "Escape" && card.shown()) {
            key.preventDefault();
            key.stopPropagation();
        }
        card.close();
    }
}

const SIGNS = ["pointerdown", "scroll", "dragstart", "keydown", "resize"];

function watch(card: Live, on: boolean) {
    const had = live.size > 0;
    if (on) live.add(card);
    else live.delete(card);
    const has = live.size > 0;
    if (had === has) return;
    for (const sign of SIGNS)
        if (has) window.addEventListener(sign, interrupt, true);
        else window.removeEventListener(sign, interrupt, true);
}

const within = <T>(work: Promise<T> | undefined, ms: number) =>
    Promise.race([
        work?.catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(resolve, ms)),
    ]);

export interface HoverCard<T> {
    /** 开着时才有值；内容没取到也照样弹出，这时 content 为空 */
    shown(): { content?: T; byKey: boolean } | undefined;
    /** 指针进入触发处或卡片。跟着页面滚到指针底下的不算 */
    enter(e: PointerEvent): void;
    leave(): void;
    /** 点一下或按空格：当场弹出并一直留着，再来一次收起 */
    toggle(byKey?: boolean): void;
    close(): void;
}

export function createHoverCard<T>(spec: {
    trigger(): Element | undefined;
    panel(): Element | undefined;
    load?(): Promise<T | undefined>;
    /** 触发处里有好几项，方向键在它们之间走，按了不收起 */
    walks?: boolean;
}): HoverCard<T> {
    const [shown, setShown] = createSignal<{ content?: T; byKey: boolean }>();
    let timer = 0;
    let waiting = false;
    let held = false;
    /** 每次进出换一个号，过时的等待据此作废 */
    let turn = 0;

    const halt = () => {
        turn++;
        waiting = false;
        clearTimeout(timer);
    };
    const close = () => {
        halt();
        held = false;
        watch(self, false);
        if (current !== self) return;
        current = undefined;
        shutAt = performance.now();
        setShown(undefined);
    };
    const self: Live = { ...spec, shown, held: () => held, close };

    const show = async (
        work: Promise<T | undefined> | undefined,
        byKey: boolean,
    ) => {
        const mine = turn;
        const content = await within(work, GRACE);
        if (mine !== turn) return;
        waiting = false;
        current?.close();
        current = self;
        setShown({ content, byKey });
    };
    const enter = (e: PointerEvent) => {
        if (waiting || held || current?.held()) return;
        if (e.movementX === 0 && e.movementY === 0) return;
        halt();
        if (shown()) return;
        waiting = true;
        watch(self, true);
        const browsing = !!current || performance.now() - shutAt < HOVER_SKIP;
        timer = window.setTimeout(() => {
            const work = spec.load?.();
            if (browsing) void show(work, false);
            else
                timer = window.setTimeout(
                    () => void show(work, false),
                    HOVER_OPEN - HOVER_FETCH,
                );
        }, HOVER_FETCH);
    };
    const leave = () => {
        if (held) return;
        halt();
        if (shown()) timer = window.setTimeout(close, HOVER_CLOSE);
        else watch(self, false);
    };
    const toggle = (byKey = true) => {
        if (held) return close();
        halt();
        held = true;
        watch(self, true);
        if (!shown()) void show(spec.load?.(), byKey);
    };
    onCleanup(close);
    return { shown, enter, leave, toggle, close };
}
