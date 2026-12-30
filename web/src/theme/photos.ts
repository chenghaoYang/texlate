/**
 * 一张图里哪几块是照片。论文的头几张图常把小照片和流程图画在一起，换色时照片要留着。
 *
 * 画出来的东西颜色少：色块是平的，字和线的边也只是几种过渡色。照片里几乎每个点的颜色都不
 * 一样，按小格数一数有多少种颜色，就分得出来。连成片的格子取外框，再一行一列地推到照片真正
 * 的边上；边外面还是花的，说明框不住，例如密密麻麻的散点。
 */

export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export interface Photos {
    boxes: Box[];
    /** 像照片、又没能框住的占整张图几成 */
    loose: number;
}

/** 小格的边长 */
const TILE = 10;
/** 一格一百个点里有这么多种颜色，就像是照片 */
const COLOURS = 40;
/** 照片里的白最多占几成：小格里，整块里 */
const [PALE_TILE, PALE_BOX] = [0.35, 0.5];
/** 隔着这么多格的算同一张：中间可能是一小片天空，或者压在上面的字 */
const REACH = 2;
/** 横竖不到这么长的，只有颜色特别杂、几乎没有白的才算，不然多半是字和图标 */
const SMALL = 60;
const [TINY, TINY_COLOURS, TINY_PALE] = [30, 78, 0.12];
/** 整块平均每格多少种颜色才算照片。平滑的渲染图只有三十来种，一般的照片都过五十 */
const [AVERAGE, VARIED] = [28, 50];
/** 看照片外面时离开几个点，躲开边上过渡的那一圈 */
const GAP = 3;

export function photosIn(picture: ImageData): Photos {
    const sheet = new Sheet(picture);
    const boxes = sheet
        .groups()
        .map((box) => sheet.fit(box))
        .filter((box) => sheet.isPhoto(box));
    return { boxes, loose: sheet.loose(boxes) };
}

class Sheet {
    private readonly pixels: Uint32Array;
    private readonly width: number;
    private readonly height: number;
    private readonly across: number;
    private readonly down: number;
    /** 每一格有几种颜色；白太多的记作零 */
    private readonly colours: Uint8Array;

    constructor({ data, width, height }: ImageData) {
        this.pixels = new Uint32Array(data.buffer, data.byteOffset);
        this.width = width;
        this.height = height;
        this.across = Math.floor(width / TILE);
        this.down = Math.floor(height / TILE);
        this.colours = new Uint8Array(this.across * this.down);
        const count = this.counter();
        for (let y = 0; y < this.down; y++)
            for (let x = 0; x < this.across; x++)
                this.colours[y * this.across + x] = count(x * TILE, y * TILE);
    }

    /** 数一格里有几种颜色。整张图有两三万格，表反复用，不逐格新建 */
    private counter(): (left: number, top: number) => number {
        const seen = new Uint32Array(256);
        const turns = new Uint32Array(256);
        let turn = 0;
        return (left, top) => {
            turn++;
            let colours = 0;
            let pale = 0;
            for (let y = top; y < top + TILE; y++)
                for (let x = left; x < left + TILE; x++) {
                    const pixel = this.pixels[y * this.width + x]!;
                    if (isPale(pixel)) pale++;
                    let slot = Math.imul(pixel, 0x9e3779b1) >>> 24;
                    while (turns[slot] === turn && seen[slot] !== pixel)
                        slot = (slot + 1) & 255;
                    if (turns[slot] === turn) continue;
                    turns[slot] = turn;
                    seen[slot] = pixel;
                    colours++;
                }
            return pale > TILE * TILE * PALE_TILE ? 0 : colours;
        };
    }

    /** 把连成片的格子并在一起，各取外框 */
    groups(): Box[] {
        const { across, down } = this;
        const left = new Set<number>();
        this.colours.forEach((n, tile) => n >= COLOURS && left.add(tile));
        const boxes: Box[] = [];
        for (const start of left) {
            left.delete(start);
            const queue = [start];
            const box = { left: across, top: down, right: 0, bottom: 0 };
            for (const tile of queue) {
                const [x, y] = [tile % across, Math.floor(tile / across)];
                box.left = Math.min(box.left, x);
                box.top = Math.min(box.top, y);
                box.right = Math.max(box.right, x + 1);
                box.bottom = Math.max(box.bottom, y + 1);
                for (let v = y - REACH; v <= y + REACH; v++)
                    for (let u = x - REACH; u <= x + REACH; u++) {
                        const next = v * across + u;
                        if (u >= 0 && u < across && left.delete(next))
                            queue.push(next);
                    }
            }
            boxes.push({
                left: box.left * TILE,
                top: box.top * TILE,
                right: box.right * TILE,
                bottom: box.bottom * TILE,
            });
        }
        return boxes;
    }

    /** 四边各自推到照片的边上：外面还是照片就往外，里面已经不是就往里 */
    fit(box: Box): Box {
        const { rows, columns } = this.lines(box);
        const push = (
            line: (at: number) => Line,
            from: number,
            out: 1 | -1,
            end: number,
        ) => {
            let at = from;
            while (at !== end && isAlive(line(at + out))) at += out;
            if (at === from)
                for (let i = 0; i < TILE && !isAlive(line(at)); i++) at -= out;
            return at;
        };
        return {
            left: push(columns, box.left, -1, 0),
            top: push(rows, box.top, -1, 0),
            right: push(columns, box.right - 1, 1, this.width - 1) + 1,
            bottom: push(rows, box.bottom - 1, 1, this.height - 1) + 1,
        };
    }

    /** 颜色够杂，边也干净。边上贴着字、有线穿过的，要更像照片才算 */
    isPhoto(box: Box): boolean {
        const side = Math.min(box.right - box.left, box.bottom - box.top);
        if (side < TINY) return false;
        const { colours, pale } = this.look(box);
        if (side < SMALL && (colours < TINY_COLOURS || pale > TINY_PALE))
            return false;
        if (pale > PALE_BOX) return false;
        const clean = this.cleanSides(box);
        if (clean === 4) return colours >= AVERAGE;
        if (clean >= 2) return colours >= VARIED;
        return colours >= VARIED && pale <= TINY_PALE;
    }

    /** 四边有几边外面是平的；紧贴着图边的也算 */
    private cleanSides(box: Box): number {
        const { rows, columns } = this.lines(box);
        const [x, y] = [box.right + GAP - 1, box.bottom + GAP - 1];
        return [
            box.left < GAP || isQuiet(columns(box.left - GAP)),
            box.top < GAP || isQuiet(rows(box.top - GAP)),
            x >= this.width || isQuiet(columns(x)),
            y >= this.height || isQuiet(rows(y)),
        ].filter(Boolean).length;
    }

    /** 平均每格几种颜色，白占几成 */
    private look({ left, top, right, bottom }: Box) {
        const count = this.counter();
        let tiles = 0;
        let colours = 0;
        for (let y = top; y + TILE <= bottom; y += TILE)
            for (let x = left; x + TILE <= right; x += TILE) {
                tiles++;
                colours += count(x, y);
            }
        let pale = 0;
        for (let y = top; y < bottom; y++)
            for (let x = left; x < right; x++)
                if (isPale(this.pixels[y * this.width + x]!)) pale++;
        return {
            colours: colours / tiles,
            pale: pale / ((right - left) * (bottom - top)),
        };
    }

    loose(boxes: readonly Box[]): number {
        let loose = 0;
        this.colours.forEach((colours, tile) => {
            if (colours < COLOURS) return;
            const x = ((tile % this.across) + 0.5) * TILE;
            const y = (Math.floor(tile / this.across) + 0.5) * TILE;
            const held = boxes.some(
                (b) => x > b.left && x < b.right && y > b.top && y < b.bottom,
            );
            if (!held) loose++;
        });
        return loose / Math.max(1, this.colours.length);
    }

    /** 沿着框的一行、一列看过去 */
    private lines({ left, top, right, bottom }: Box) {
        const w = this.width;
        return {
            rows: (y: number) => this.line(y * w + left, 1, right - left),
            columns: (x: number) => this.line(top * w + x, w, bottom - top),
        };
    }

    private line(from: number, step: number, length: number): Line {
        let pale = 0;
        let changes = 0;
        for (let i = 0, at = from; i < length; i++, at += step) {
            const pixel = this.pixels[at]!;
            if (isPale(pixel)) pale++;
            if (i && pixel !== this.pixels[at - step]) changes++;
        }
        return { pale: pale / length, changes: changes / length };
    }
}

/** 一行（列）里白占几成，相邻两点不同的占几成 */
interface Line {
    pale: number;
    changes: number;
}

/** 还在照片里：相邻的点总差一点，白的不过半 */
const isAlive = (line: Line) => line.pale < 0.5 && line.changes > 0.3;

/** 照片外面：一片白，或者一片平的底色，顶多有一两条线穿过 */
const isQuiet = (line: Line) => line.changes < 0.12;

const isPale = (pixel: number) =>
    (pixel & 255) >= 245 &&
    ((pixel >> 8) & 255) >= 245 &&
    ((pixel >> 16) & 255) >= 245;
