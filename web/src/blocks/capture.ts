// 把一张图复制成图片，把数据复制成表格文字。

import { toast } from "../stores/toastStore";
import { s } from "./strings";
import type { DataTable } from "./tables";

interface Clipboard {
    webkit?: {
        messageHandlers?: {
            clipboard?: {
                postMessage(body: {
                    text?: string;
                    png?: string;
                }): Promise<boolean>;
            };
        };
    };
}

/** Mac 应用里从系统菜单选中后已不算用户手势，网页剪贴板会拒绝，由原生代写 */
const bridge = () => (window as Clipboard).webkit?.messageHandlers?.clipboard;

const report = async (work: Promise<void>): Promise<void> => {
    try {
        await work;
        toast.ok(s.copied);
    } catch {
        toast.err(s.copyFailed);
    }
};

const refused = (written: boolean): void => {
    if (!written) throw new Error("refused");
};

/**
 * 写进剪贴板，写不进去时抛出，由调用方说明。内容可以晚一点才有，如还要去查：WebKit 只在
 * 点击的当下允许写入，先占住位置。
 */
export async function putText(text: string | Promise<string>): Promise<void> {
    const native = bridge();
    if (native) refused(await native.postMessage({ text: await text }));
    else if (typeof text === "string")
        await navigator.clipboard.writeText(text);
    else
        await navigator.clipboard.write([
            new ClipboardItem({
                "text/plain": text.then(
                    (late) => new Blob([late], { type: "text/plain" }),
                ),
            }),
        ]);
}

export const copyText = (text: string): Promise<void> => report(putText(text));

const cell = (text: string) => text.replace(/[\t\n]+/g, " ");

/** 制表符分隔，贴进表格软件就是一张表 */
export const copyTable = (data: DataTable): Promise<void> =>
    copyText(
        [data.columns, ...data.rows]
            .map((row) => row.map(cell).join("\t"))
            .join("\n"),
    );

/** 影响外观的属性；全部抄一遍会让大图慢上十倍 */
const PROPS = [
    "align-items",
    "background",
    "border",
    "border-radius",
    "bottom",
    "box-shadow",
    "box-sizing",
    "clip-path",
    "color",
    "column-gap",
    "display",
    "fill",
    "fill-opacity",
    "flex",
    "flex-direction",
    "flex-wrap",
    "font",
    "font-variant-numeric",
    "gap",
    "grid-area",
    "grid-template-columns",
    "grid-template-rows",
    "height",
    "inset",
    "justify-content",
    "justify-items",
    "left",
    "line-height",
    "margin",
    "max-width",
    "min-height",
    "min-width",
    "opacity",
    "outline",
    "overflow",
    "overflow-wrap",
    "padding",
    "position",
    "right",
    "rotate",
    "row-gap",
    "scale",
    "stroke",
    "stroke-dasharray",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-opacity",
    "stroke-width",
    "text-align",
    "text-anchor",
    "text-autospace",
    "text-decoration",
    "text-wrap",
    "top",
    "transform",
    "transform-origin",
    "translate",
    "vertical-align",
    "visibility",
    "white-space",
    "width",
    "word-break",
    "writing-mode",
    "z-index",
];

/** 复制一棵子树，并把算好的样式写进行内；带 data-no-copy 的部分不要 */
function frozen(source: Element): Element {
    const copy = source.cloneNode(false) as HTMLElement;
    copy.removeAttribute("class");
    copy.removeAttribute("id");
    const style = getComputedStyle(source);
    for (const name of PROPS)
        copy.style.setProperty(name, style.getPropertyValue(name));
    copy.style.setProperty("animation", "none");
    copy.style.setProperty("transition", "none");
    for (const child of source.childNodes) {
        if (child instanceof Element) {
            if (!child.hasAttribute("data-no-copy")) copy.append(frozen(child));
        } else copy.append(child.cloneNode());
    }
    return copy;
}

const PAD = 24;

async function picture(source: HTMLElement): Promise<Blob> {
    const width = Math.ceil(source.offsetWidth) + PAD * 2;
    const height = Math.ceil(source.offsetHeight) + PAD * 2;
    const ground = getComputedStyle(document.documentElement);
    const page = document.createElement("div");
    page.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    page.style.cssText = `padding:${PAD}px;width:${width}px;height:${height}px;box-sizing:border-box`;
    const body = frozen(source) as HTMLElement;
    body.style.margin = "0";
    page.append(body);
    const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
        `<foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(page)}</foreignObject></svg>`;
    const image = new Image();
    // blob 地址会让画布判为跨域，data 地址不会
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ratio = Math.max(2, devicePixelRatio);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = ground.getPropertyValue("--paper");
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) =>
        canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error("empty"))),
            "image/png",
        ),
    );
}

const base64 = async (blob: Blob): Promise<string> => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
};

export function copyImage(source: HTMLElement): Promise<void> {
    const native = bridge();
    // 图还没画好就先占住剪贴板：WebKit 只在点击的当下允许写入
    return report(
        native
            ? picture(source)
                  .then(base64)
                  .then((png) => native.postMessage({ png }))
                  .then(refused)
            : Promise.resolve().then(() =>
                  navigator.clipboard.write([
                      new ClipboardItem({ "image/png": picture(source) }),
                  ]),
              ),
    );
}
