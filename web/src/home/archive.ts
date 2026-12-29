// 在浏览器里翻看压缩包，只取认论文要用的几个文件，不整包解开。

/** 压缩包里的一个文件 */
export interface Packed {
    name: string;
    size: number;
    read(): Promise<Uint8Array>;
}

const decoder = new TextDecoder();
export const textOf = (bytes: Uint8Array): string => decoder.decode(bytes);

export async function inflate(
    bytes: Uint8Array,
    format: CompressionFormat,
): Promise<Uint8Array> {
    const body = new Response(bytes as Uint8Array<ArrayBuffer>).body!;
    const plain = body.pipeThrough(new DecompressionStream(format));
    return new Uint8Array(await new Response(plain).arrayBuffer());
}

const viewOf = (bytes: Uint8Array) =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** zip 的目录在文件末尾，后面可能还有一段注释；不是 zip 时返回空 */
export function zipEntries(bytes: Uint8Array): Packed[] {
    const view = viewOf(bytes);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) return [];
    const entries: Packed[] = [];
    let at = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left > 0; left--) {
        if (view.getUint32(at, true) !== 0x02014b50) break;
        const deflated = view.getUint16(at + 10, true) === 8;
        const packed = view.getUint32(at + 20, true);
        const size = view.getUint32(at + 24, true);
        const [name, extra, note] = [28, 30, 32].map((offset) =>
            view.getUint16(at + offset, true),
        );
        const head = view.getUint32(at + 42, true);
        entries.push({
            name: textOf(bytes.subarray(at + 46, at + 46 + name)),
            size,
            read: async () => {
                const from =
                    head +
                    30 +
                    view.getUint16(head + 26, true) +
                    view.getUint16(head + 28, true);
                const body = bytes.subarray(from, from + packed);
                return deflated ? inflate(body, "deflate-raw") : body;
            },
        });
        at += 46 + name + extra + note;
    }
    return entries;
}

const BLOCK = 512;

/** tar 是一块文件头接一段内容，都按 512 字节对齐；不是 tar 时返回空 */
export function tarEntries(bytes: Uint8Array): Packed[] {
    const field = (from: number, length: number) =>
        textOf(bytes.subarray(from, from + length)).replace(/\0[\s\S]*$/, "");
    if (field(257, 5) !== "ustar") return [];
    const entries: Packed[] = [];
    let at = 0;
    while (at + BLOCK <= bytes.length && bytes[at]) {
        const size = Number.parseInt(field(at + 124, 12), 8) || 0;
        const from = at + BLOCK;
        const folder = field(at + 345, 155);
        // 类型 0 或空是普通文件，其余是目录、链接与长文件名
        if (/^0?$/.test(field(at + 156, 1)))
            entries.push({
                name: (folder ? `${folder}/` : "") + field(at, 100),
                size,
                read: async () => bytes.subarray(from, from + size),
            });
        at = from + Math.ceil(size / BLOCK) * BLOCK;
    }
    return entries;
}
