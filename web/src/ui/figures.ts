/**
 * 论文图放在哪一面上，就按那一面来：浅色里白底的图融进纸面；深色里画出来的图换成深底浅字，
 * 照片只压暗。换好以前先不露面，免得先白一下。
 *
 * 用法：给 ``<img>`` 加上 ``paper-figure``，其余都在这里和 ui.css 里。
 */

import { createEffect, on, onCleanup } from "solid-js";
import { currentPdfTheme } from "../theme/palette";
import { interfaceScheme } from "../theme/preferences";
import type { FigureDone, FigureJob } from "./figures.worker";

const FIGURES = "img.paper-figure";

/** 白底融进纸面、照片照原样、换成了深底浅字、照片压暗 */
type Look = "white" | "photo" | "night" | "dimmed";

/** 换过色的图来自哪一张 */
const origins = new WeakMap<HTMLImageElement, { night: string; day: string }>();

/** 须在组件内调用一次 */
export function watchFigures(): void {
    const loaded = ({ target }: Event) => {
        if (target instanceof HTMLImageElement && target.matches(FIGURES))
            void dress(target);
    };
    // 图片的 load 不冒泡，只能在捕获阶段接
    document.addEventListener("load", loaded, true);
    onCleanup(() => document.removeEventListener("load", loaded, true));
    createEffect(
        on(
            [interfaceScheme, currentPdfTheme],
            () => {
                for (const image of document.querySelectorAll<HTMLImageElement>(
                    FIGURES,
                ))
                    // 还没取到的，取到时自然会来
                    if (image.complete && image.naturalWidth) void dress(image);
            },
            { defer: true },
        ),
    );
}

const onDark = (image: Element) =>
    image.closest("[data-theme]")?.getAttribute("data-theme") === "dark";

/** 放大看的就是页面上这一张：现成的样子直接拿来，不再从头等一遍 */
export function takeAfter(image: HTMLImageElement, shown: Element | null) {
    if (!(shown instanceof HTMLImageElement) || !shown.dataset.look) return;
    if (onDark(image) !== onDark(shown)) return;
    const origin = origins.get(shown);
    if (origin?.night === shown.src) {
        origins.set(image, origin);
        image.src = origin.night;
    }
    image.dataset.look = shown.dataset.look;
}

async function dress(image: HTMLImageElement): Promise<void> {
    const wear = (look: Look) => (image.dataset.look = look);
    const { src } = image;
    const origin = origins.get(image);
    const redrawn = origin?.night === src;
    if (!onDark(image)) {
        if (!redrawn) return void wear(whiteEdged(image) ? "white" : "photo");
        delete image.dataset.look;
        image.src = origin.day;
        return;
    }
    if (redrawn) return void wear("night");
    if (image.dataset.look !== "dimmed") delete image.dataset.look;
    const night = await nightFor(image, src);
    // 等的这一会儿里，可能换了一张图，也可能换回了浅色。
    if (image.src !== src || !onDark(image)) return;
    if (!night) return void wear("dimmed");
    origins.set(image, { night, day: src });
    image.src = night;
}

// ---------- 换色在后台做，换过的留着 ----------

const KEPT = 60;
const nights = new Map<string, Promise<string | null>>();

function nightFor(image: HTMLImageElement, src: string) {
    const night = nights.get(src) ?? redraw(image);
    nights.delete(src);
    nights.set(src, night);
    if (nights.size > KEPT) {
        const [oldest] = nights.keys();
        // 已经显示出来的不受影响，图还在页面手里。
        void nights.get(oldest)!.then((url) => url && URL.revokeObjectURL(url));
        nights.delete(oldest);
    }
    return night;
}

async function redraw(image: HTMLImageElement): Promise<string | null> {
    try {
        return await send(await createImageBitmap(image));
    } catch {
        return null;
    }
}

let worker: Worker | undefined;
let last = 0;
const waiting = new Map<number, (night: string | null) => void>();

function send(picture: ImageBitmap): Promise<string | null> {
    worker ??= hire();
    const job: FigureJob = { id: ++last, picture };
    return new Promise((resolve) => {
        waiting.set(job.id, resolve);
        worker!.postMessage(job, [picture]);
    });
}

function hire(): Worker {
    const hired = new Worker(new URL("./figures.worker.ts", import.meta.url), {
        type: "module",
    });
    hired.onmessage = ({ data }: MessageEvent<FigureDone>) => {
        waiting.get(data.id)?.(data.night && URL.createObjectURL(data.night));
        waiting.delete(data.id);
    };
    hired.onerror = () => {
        for (const resolve of waiting.values()) resolve(null);
        waiting.clear();
        worker = undefined;
    };
    return hired;
}

// ---------- 是不是白底 ----------

/** 缩到这么大，只看最外一圈。照片一圈里几乎没有白色；示意图常有线框、坐标轴或贴边的小图，
    白色只占两成的也有 */
const SAMPLE = 96;
const NEAR_WHITE = 245;
const WHITE_SHARE = 0.15;

let pen: CanvasRenderingContext2D | null | undefined;

function whiteEdged(image: HTMLImageElement): boolean {
    pen ??= Object.assign(document.createElement("canvas"), {
        width: SAMPLE,
        height: SAMPLE,
    }).getContext("2d", { willReadFrequently: true });
    if (!pen) return false;
    pen.fillStyle = "#fff"; // 透明底的图垫白再看
    pen.fillRect(0, 0, SAMPLE, SAMPLE);
    pen.drawImage(image, 0, 0, SAMPLE, SAMPLE);
    const { data } = pen.getImageData(0, 0, SAMPLE, SAMPLE);
    const white = (x: number, y: number) => {
        const at = (y * SAMPLE + x) * 4;
        return Math.min(data[at], data[at + 1], data[at + 2]) > NEAR_WHITE;
    };
    const end = SAMPLE - 1;
    let count = 0;
    for (let i = 0; i < end; i++)
        for (const [x, y] of [
            [i, 0],
            [end, i],
            [end - i, end],
            [0, end - i],
        ])
            if (white(x, y)) count++;
    return count >= end * 4 * WHITE_SHARE;
}
