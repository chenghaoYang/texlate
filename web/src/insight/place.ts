// 停在哪里：记的是眼前最上面那一处是全文第几处、滚过了它几成。这和栏宽无关，
// 整页与右栏来回换都接得上，重新打开应用也还在。

import { createEffect, on, onCleanup, onMount } from "solid-js";
import { holdPlace } from "../typography/hold";
import { provideLongText } from "../typography/settings";
import type { Reading } from "./reading";

interface Place {
    /** 这一版是什么时候开始写的；重写过就从头看起 */
    of: number;
    /** 全文第几处，见 STEPS */
    at: number;
    /** 滚过了它几成 */
    past: number;
}

const KEY = "texlate-insight-places";
/** 最多记这么多篇，先忘掉最久没看的 */
const MOST = 200;
/** 每节的开头、节里的每一块，以及文末的两样 */
const STEPS =
    "[data-part], [data-part] .block, .insight-article > footer, .insight-next";
/** 离滚动区顶端这么近，算眼前最上面 */
const LINE = 24;
/** 停住这么久再记 */
const REST_MS = 200;
/** 插图和字体到得晚，会把停的地方顶开；这段时间里跟着再对一次，除非人已经动手 */
const SETTLE_MS = 2000;
const HAND = ["wheel", "pointerdown", "keydown"];

function saved(): Map<string, Place> {
    try {
        return new Map(
            JSON.parse(localStorage.getItem(KEY) ?? "[]") as [string, Place][],
        );
    } catch {
        return new Map(); // 存储禁用，或存的不是这个样子
    }
}
const places = saved();

function keep(id: string, place?: Place): void {
    places.delete(id);
    if (place) places.set(id, place);
    if (places.size > MOST) places.delete(places.keys().next().value!);
    try {
        localStorage.setItem(KEY, JSON.stringify([...places]));
    } catch {
        // 存不下时只在这次会话里记得
    }
}

const boxesIn = (view: HTMLElement) =>
    [...view.querySelectorAll(STEPS)].map((el) => el.getBoundingClientRect());

const lineOf = (view: HTMLElement) => view.getBoundingClientRect().top + LINE;

function placeIn(view: HTMLElement, of: number): Place | undefined {
    if (view.scrollTop <= LINE) return undefined;
    const line = lineOf(view);
    const boxes = boxesIn(view);
    // 收起来的块没有高度
    const at = boxes.findLastIndex((box) => box.height && box.top <= line);
    const box = boxes[at];
    return box && { of, at, past: (line - box.top) / box.height };
}

/** 那一处现在在窗口里的高度 */
function heightOf(view: HTMLElement, { at, past }: Place): number | undefined {
    const box = boxesIn(view)[at];
    return box && box.top + past * box.height;
}

function goTo(view: HTMLElement, place: Place): void {
    const top = heightOf(view, place);
    if (top !== undefined) view.scrollTop += top - lineOf(view);
}

/** 正指着的那处出处，不在眼前时才给 */
function hiddenCite(view: HTMLElement): Element | undefined {
    const chip = view.querySelector(".bk-cite[aria-current]");
    const box = chip?.getBoundingClientRect();
    const frame = view.getBoundingClientRect();
    return chip && box && (box.top < frame.top || box.bottom > frame.bottom)
        ? chip
        : undefined;
}

function settle(view: HTMLElement, aim: () => void): void {
    aim();
    const watch = new ResizeObserver(aim);
    watch.observe(view.firstElementChild!);
    const free = () => {
        watch.disconnect();
        for (const sign of HAND) view.removeEventListener(sign, free);
    };
    for (const sign of HAND)
        view.addEventListener(sign, free, { passive: true });
    setTimeout(free, SETTLE_MS);
}

/**
 * 内容一到就回到上次停的地方；正指着的那处出处不在眼前时，改停在它那里。
 * 此后一直记着，改字号、换字体时也停在读到的那一行。须在组件内调用。
 */
export function keepPlace(reading: Reading, scroller: () => HTMLElement): void {
    const { id } = reading;
    const version = () => reading.view()?.shown?.started_at ?? 0;
    let arrived = false;
    let gone = false;
    let timer = 0;

    const save = () => {
        clearTimeout(timer);
        if (arrived) keep(id, placeIn(scroller(), version()));
    };
    const arrive = () => {
        if (gone) return;
        arrived = true;
        const view = scroller();
        const place = places.get(id);
        const back = () => {
            if (place?.of === version()) goTo(view, place);
        };
        back();
        const chip = hiddenCite(view);
        settle(
            view,
            chip ? () => chip.scrollIntoView({ block: "center" }) : back,
        );
    };
    createEffect<boolean>((ready) => {
        if (ready || !reading.view()) return ready;
        requestAnimationFrame(arrive);
        return true;
    }, false);
    // 眼前写完的这份换成了另一份：重写没成退了回来，或换回上一份。从头看起
    createEffect(
        on(
            () => ({
                of: version(),
                whole: reading.view()?.shown?.status === "done",
            }),
            ({ of, whole }, before) => {
                if (arrived && whole && of !== before?.of)
                    scroller().scrollTop = 0;
            },
        ),
    );
    provideLongText({
        text: () => scroller().textContent ?? "",
        hold(change) {
            const view = scroller();
            const place = placeIn(view, version());
            // 还没往下读，就留在开头
            if (!place) return change();
            holdPlace(view, change, () => () => heightOf(view, place));
        },
    });
    onMount(() => {
        const view = scroller();
        const moved = () => {
            clearTimeout(timer);
            timer = window.setTimeout(save, REST_MS);
        };
        view.addEventListener("scroll", moved, { passive: true });
        onCleanup(() => view.removeEventListener("scroll", moved));
    });
    onCleanup(() => {
        save();
        gone = true;
    });
}
