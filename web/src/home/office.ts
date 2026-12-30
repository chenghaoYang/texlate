// Word、EPUB 与译文包：都是 zip，题目和作者写在固定的几个文件里。

import { textOf, type Packed } from "./archive";
import type { Found } from "./face";

const xmlOf = async (
    entries: readonly Packed[],
    name: string,
): Promise<Document | undefined> => {
    const entry = entries.find((item) => item.name === name);
    return (
        entry &&
        new DOMParser().parseFromString(
            textOf(await entry.read()),
            "application/xml",
        )
    );
};

/** 不论命名空间前缀叫什么，按标签名取文字 */
const values = (xml: Document | undefined, tag: string): string[] =>
    [...(xml?.getElementsByTagNameNS("*", tag) ?? [])]
        .map((node) => node.textContent?.trim() ?? "")
        .filter(Boolean);

/** Word 新建文件时会自动填的题目，不算数 */
const UNTITLED = /^(?:untitled|document\d*|文档\d*|未命名)?$/i;

export async function readWord(entries: readonly Packed[]): Promise<Found> {
    const [core, app, body] = await Promise.all(
        ["docProps/core.xml", "docProps/app.xml", "word/document.xml"].map(
            (name) => xmlOf(entries, name),
        ),
    );
    const [written = ""] = values(core, "title");
    // 题目常常只写在正文第一段
    const first = [...(body?.getElementsByTagNameNS("*", "p") ?? [])]
        .map((node) => values(node as unknown as Document, "t").join(" "))
        .find(Boolean);
    return {
        title: UNTITLED.test(written) ? (first ?? "") : written,
        authors: values(core, "creator").flatMap((name) => name.split(/;\s*/)),
        pages: Number(values(app, "Pages")[0]) || undefined,
    };
}

/** 相对 base 所在目录的路径 */
const beside = (base: string, name: string): string =>
    base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) + name : name;

export async function readEpub(entries: readonly Packed[]): Promise<Found> {
    const container = await xmlOf(entries, "META-INF/container.xml");
    const root =
        container
            ?.getElementsByTagNameNS("*", "rootfile")[0]
            ?.getAttribute("full-path") ?? "";
    const book = await xmlOf(entries, root);
    if (!book) return {};
    const items = [...book.getElementsByTagNameNS("*", "item")];
    const named = [...book.getElementsByTagNameNS("*", "meta")]
        .find((meta) => meta.getAttribute("name") === "cover")
        ?.getAttribute("content");
    const cover = items.find(
        (item) =>
            item.getAttribute("properties")?.includes("cover-image") ||
            (named && item.getAttribute("id") === named),
    );
    const path = cover?.getAttribute("href");
    const image =
        path && entries.find((entry) => entry.name === beside(root, path));
    return {
        title: values(book, "title")[0] ?? "",
        authors: values(book, "creator"),
        cover: image
            ? image.read().then((bytes) =>
                  URL.createObjectURL(
                      new Blob([bytes as Uint8Array<ArrayBuffer>], {
                          type: cover!.getAttribute("media-type") ?? "",
                      }),
                  ),
              )
            : undefined,
    };
}

/** 别人分享的译文包，清单里写着是哪篇论文；没有这份清单时为空 */
export async function readShared(
    entries: readonly Packed[],
): Promise<Found | undefined> {
    const manifest = entries.find((entry) => entry.name === "manifest.json");
    const text = manifest && textOf(await manifest.read());
    // 源码包里也可能有同名的文件
    if (!text?.includes('"share_key"')) return undefined;
    const { key_parts: parts } = JSON.parse(text) as {
        key_parts?: Record<string, string>;
    };
    return { shared: true, arxivId: parts?.arxiv_id };
}
