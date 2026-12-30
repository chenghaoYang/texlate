// 拿到一个文件，先看能不能翻译，再认出是哪篇论文。全在浏览器里做，不必先上传。

import { reasonOf } from "../library/progress";
import {
    inflate,
    tarEntries,
    textOf,
    zipEntries,
    type Packed,
} from "./archive";
import type { Found } from "./face";
import { mainOf, readTex } from "./tex";

export const MAX_BYTES = 80 * 1024 * 1024;
export const ACCEPTED = [
    "pdf",
    "tex",
    "tar",
    "gz",
    "tgz",
    "zip",
    "docx",
    "epub",
];
const KNOWN = new RegExp(`\\.(?:${ACCEPTED.join("|")})$`, "i");

/** 不能翻译的原因；可以翻译时为空 */
export function refusal(file: File): string {
    if (!KNOWN.test(file.name)) return reasonOf("unsupported_format");
    return file.size > MAX_BYTES ? reasonOf("upload_too_large") : "";
}

/** 应用导出译文包时起的名字：texlate-2501.12948-share.zip，存在本机的写作 ….share.zip */
const SHARED = /[.-]share\.zip$/i;

/** 源码包里单个文件超过这个大小就不会是正文 */
const TEX_LIMIT = 4 * 1024 * 1024;

async function fromSources(entries: readonly Packed[]): Promise<Found> {
    const files = entries.filter(
        ({ name, size }) =>
            /\.tex$/i.test(name) &&
            !name.startsWith("__MACOSX/") &&
            size < TEX_LIMIT,
    );
    const main = mainOf(
        await Promise.all(
            files.map(async (entry) => ({
                name: entry.name,
                text: textOf(await entry.read()),
            })),
        ),
    );
    return main ? readTex(main.text) : {};
}

async function fromZip(file: File, bytes: Uint8Array): Promise<Found> {
    const entries = zipEntries(bytes);
    const { readEpub, readShared, readWord } = await import("./office");
    if (/\.docx$/i.test(file.name)) return readWord(entries);
    if (/\.epub$/i.test(file.name)) return readEpub(entries);
    // 译文包与源码包都是 .zip，里面有没有清单说了算；损坏了打不开时才看名字
    if (!entries.length) return { shared: SHARED.test(file.name) };
    return (await readShared(entries)) ?? fromSources(entries);
}

export async function readFile(file: File): Promise<Found> {
    if (/\.pdf$/i.test(file.name)) {
        const { readPdf } = await import("./readPdf");
        return readPdf(await file.arrayBuffer());
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.(?:zip|docx|epub)$/i.test(file.name)) return fromZip(file, bytes);
    const plain = /\.t?gz$/i.test(file.name)
        ? await inflate(bytes, "gzip")
        : bytes;
    const entries = tarEntries(plain);
    if (entries.length) return fromSources(entries);
    // 只有一个文件的 .gz 解开就是 TeX
    return readTex(textOf(plain));
}
