// 焦点模式：正在读的一份清楚，其余盖一层薄薄的纸色。读的是哪一份，由一条看不见的阅读线定。

import { calmMotion } from "../../motion/spring";
import { INSET, sightOf, type Sight } from "../logic/sight";
import { turn } from "./paging";

/** 一起清楚、一起变淡的几块：一段、一张图，或标题连同它下面的那一块 */
type Unit = HTMLElement[];

/** 长列表一项一项来，长证明一段一段来；比 FEW 个字还短的整个算一份 */
const GROUP = ".read-list, .read-theorem, .read-proof";
const FEW = 240;

/** 线平时停在可见区的三分之一处 */
const REST = 1 / 3;
/** 线不在原位时，每滚一段就朝原位挪它的一半；一下子回去会漏掉中间没读的几份 */
const PULL = 0.5;
/** 按空格换到的一份，开头停在可见区的这里；后面放不下时往上让 */
const LAND = 0.2;

const within = (value: number, low: number, high: number) =>
    Math.min(Math.max(value, low), high);

/** 滚动之后的样子，高度都是窗口坐标 */
interface Room {
    sight: Sight;
    /** 往上、往下各还能滚多少 */
    above: number;
    below: number;
    /** 最后一份的下缘 */
    end: number;
}

/**
 * 滚过 `moved` 之后线在哪里。开头和末尾的几份滚不到原位那么高，线去迎它们：
 * 滚到头时正好在第一份或最后一份上。
 */
export function lineAfter(line: number, moved: number, room: Room): number {
    const { sight, above, below, end } = room;
    const rest = within(
        sight.top + sight.height * REST,
        end - (1 + PULL) * below,
        sight.top + PULL * above,
    );
    const pull = Math.abs(moved) * PULL;
    return line + within(rest - line, -pull, pull);
}

const extent = (unit: Unit) => {
    const { top } = unit[0].getBoundingClientRect();
    const { bottom } = unit.at(-1)!.getBoundingClientRect();
    return { top, bottom, height: bottom - top };
};

export interface Focus {
    /** 线现在在窗口里的高度；没开时没有 */
    line(): number | undefined;
    /** 打开或关上；哪一份清楚要等下一次 `look` */
    set(on: boolean): void;
    /** 滚动过，或者又排出了几块 */
    look(): void;
    /** 从 `y` 那一份读起：点了一段，或跳到了一处 */
    aim(y: number): void;
    /** 换到下一份或上一份；这一份还没看完就先翻它的下一屏 */
    step(direction: 1 | -1, lineHeight: number): void;
    /** 正文整个换过了，重新分份 */
    renew(): void;
}

export function createFocus(
    parts: () => Record<"pane" | "scroller" | "body", HTMLElement>,
): Focus {
    let on = false;
    let units: Unit[] = [];
    /** 正文里前几块已经分过 */
    let counted = 0;
    /** 标题先自成一份，等它下面那一块来了再放进来 */
    let open: Unit | undefined;
    let now: Unit | undefined;
    let line: number | undefined;
    /** 上次看时滚到哪里，`now` 在整页里的高度 */
    let seen = { at: 0, top: 0, height: 0 };
    /** 正滑向这里，路过的都不算 */
    let goal: number | undefined;

    // ---------- 分份 ----------

    const add = (box: HTMLElement) => {
        if (box.matches(GROUP) && box.textContent!.length > FEW) {
            for (const inner of box.children) add(inner as HTMLElement);
            return;
        }
        const unit = open ?? [];
        if (!open) units.push(unit);
        unit.push(box);
        box.classList.add("read-unit");
        box.classList.toggle("read-now", unit === now);
        open = box.matches(".read-h") ? unit : undefined;
    };
    const gather = () => {
        const { scroller, body } = parts();
        const head = scroller.querySelector<HTMLElement>(".read-head");
        if (!units.length && head && body.children.length) add(head);
        while (counted < body.children.length)
            add(body.children[counted++] as HTMLElement);
    };

    // ---------- 哪一份清楚 ----------

    const light = (unit: Unit | undefined) => {
        if (unit === now) return;
        for (const box of now ?? []) box.classList.remove("read-now");
        for (const box of unit ?? []) box.classList.add("read-now");
        now = unit;
    };
    const unitAt = (y: number): Unit => {
        let low = 0;
        let high = units.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (units[middle][0].getBoundingClientRect().top <= y)
                low = middle + 1;
            else high = middle;
        }
        return units[Math.max(low - 1, 0)];
    };
    const remember = () => {
        const at = parts().scroller.scrollTop;
        const { top, height } = extent(now!);
        seen = { at, top: top + at, height };
    };
    const aim = (y: number) => {
        if (!on || !units.length) return;
        goal = undefined;
        line = y;
        light(unitAt(y));
        remember();
    };
    /** 窗口改小之后，线可能已经在外面 */
    const visible = (y: number, { top, bottom } = sightOf(parts().scroller)) =>
        within(y, top, bottom);
    /** 滚过 `moved` 之后的线；不写就是它平时该在的地方 */
    const after = (moved = Infinity) => {
        const { scroller } = parts();
        const sight = sightOf(scroller);
        const { scrollTop, scrollHeight, clientHeight } = scroller;
        return lineAfter(visible(line ?? 0, sight), moved, {
            sight,
            above: scrollTop,
            below: scrollHeight - clientHeight - scrollTop,
            end: extent(units.at(-1)!).bottom,
        });
    };

    const look = () => {
        if (!on) return;
        gather();
        if (!units.length) return;
        if (!now || line === undefined) return aim(line ?? after());
        const { scroller } = parts();
        const at = scroller.scrollTop;
        const left = goal === undefined ? 0 : Math.abs(goal - at);
        if (left > 1 && left <= Math.abs(goal! - seen.at)) return remember();
        const { top, bottom, height } = extent(now);
        const relaid =
            Math.abs(top + at - seen.top) > 1 ||
            Math.abs(height - seen.height) > 1;
        // 滑到了，或者重新排过版：清楚的那一份不换，线跟着它
        if (goal !== undefined || relaid)
            aim(visible(within(line, top, bottom - 1)));
        else if (at !== seen.at) aim(after(at - seen.at));
    };

    // ---------- 一份一份地读 ----------

    const show = (unit: Unit) => {
        const { scroller } = parts();
        const sight = sightOf(scroller);
        const { top, height } = extent(unit);
        const spare = Math.max(sight.height - 2 * INSET - height, 0);
        const to = sight.top + INSET + Math.min(spare, sight.height * LAND);
        const { scrollTop, scrollHeight, clientHeight } = scroller;
        const end = within(
            scrollTop + top - to,
            0,
            scrollHeight - clientHeight,
        );
        aim(top + 1);
        goal = end;
        line = top + 1 - (end - scrollTop);
        scroller.scrollTo({
            top: end,
            behavior: calmMotion() ? "auto" : "smooth",
        });
    };
    const step = (direction: 1 | -1, lineHeight: number) => {
        if (!now) return;
        const { scroller } = parts();
        const sight = sightOf(scroller);
        const { top, bottom, height } = extent(now);
        // 还在滑的时候又按了一下，按滑到之后的样子算
        const left = goal === undefined ? 0 : goal - scroller.scrollTop;
        const hidden =
            direction > 0
                ? bottom - left - sight.bottom
                : sight.top - top + left;
        if (hidden > lineHeight) {
            if (height > sight.height - 2 * INSET)
                aim(turn(scroller, direction, lineHeight) + 1);
            else show(now);
            return;
        }
        const next = units[units.indexOf(now) + direction];
        if (next) show(next);
    };

    return {
        line: () => (line === undefined ? undefined : visible(line)),
        set(next) {
            if (next === on) return;
            const { pane } = parts();
            on = next;
            if (on) {
                gather();
                void pane.offsetWidth; // 先照原样画出来，再淡下去
            } else {
                light(undefined);
                line = goal = undefined;
            }
            pane.toggleAttribute("data-focus", on);
        },
        look,
        aim,
        step,
        renew() {
            units = [];
            counted = 0;
            open = now = undefined;
        },
    };
}
