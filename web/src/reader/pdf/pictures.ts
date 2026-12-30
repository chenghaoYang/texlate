/**
 * 一页要整页换色，照片得留着原样，所以画的时候记下照片盖住了哪里。
 *
 * pdf.js 画半透明的组、蒙版和图案时，会另开一块画布画好再贴回来。每块画布各记各的，贴的
 * 时候一并带过去；裁剪、旋转和透明度都照着画，最后得到和这一页一样大的一张覆盖图。
 */

import { isDrawing, SAMPLES } from "../../theme/drawings";

type Draw = CanvasRenderingContext2D;
type Clip = { args: [Path2D, CanvasFillRule?]; at: DOMMatrix };
type Picture = [source: CanvasImageSource, x: number, y: number];
type Box = [x: number, y: number, width: number, height: number];

/** 只留重叠部分的几种画法：盖上去的是蒙版，不是新画的东西 */
const MASKING = new Set(["destination-in", "destination-out"]);

/** 一块画布上照片盖住的范围；透明处不是照片 */
export class Cover {
    private marks: Draw | null = null;
    private clips: readonly Clip[] = [];
    private kept: (readonly Clip[])[] = [];

    constructor(private readonly ctx: Draw) {}

    save(): void {
        this.kept.push(this.clips);
    }

    restore(): void {
        this.clips = this.kept.pop() ?? this.clips;
    }

    clip(args: Clip["args"]): void {
        this.clips = [...this.clips, { args, at: this.ctx.getTransform() }];
    }

    /** 画了一张图：照片整张算上，另一块画布只算它上面的照片 */
    draw([source, ...place]: Picture): void {
        const paint = (
            from: CanvasImageSource,
            how: GlobalCompositeOperation,
        ) => this.paint(how, (marks) => marks.drawImage(from, ...place));
        const how = this.ctx.globalCompositeOperation;
        if (MASKING.has(how)) {
            if (this.marks) paint(source, how);
            return;
        }
        const canvas = covers.get(source);
        const from = canvas ? canvas.marks?.canvas : source;
        if (from && (canvas || !isDrawn(source))) paint(from, "source-over");
    }

    /** 逐点写进来的也是图片：没有位图可用时，pdf.js 一段一段地写 */
    put(args: [ImageData, number, number]): void {
        this.sheet().putImageData(...args);
    }

    /** 整块换成了一种颜色：图片只借来当形状，例如用位图做的字 */
    fill(): void {
        if (this.ctx.globalCompositeOperation === "source-in") this.forget();
    }

    erase(args: Box): void {
        if (this.marks) this.paint("source-over", (m) => m.clearRect(...args));
    }

    /** 某几行的覆盖情况；没有照片时为空 */
    rows(top: number, height: number): ImageData | null {
        const { marks } = this;
        return marks && marks.getImageData(0, top, marks.canvas.width, height);
    }

    /** 画布改了大小，或者用完了：像新的一样，裁剪也从头记 */
    clear(): void {
        this.forget();
        this.clips = [];
        this.kept = [];
    }

    private forget(): void {
        if (this.marks) this.marks.canvas.width = 0;
        this.marks = null;
    }

    private sheet(): Draw {
        const { width, height } = this.ctx.canvas;
        return (this.marks ??= easel(width, height));
    }

    private paint(how: GlobalCompositeOperation, run: (marks: Draw) => void) {
        const { ctx } = this;
        const marks = this.sheet();
        marks.save();
        for (const { args, at } of this.clips) {
            marks.setTransform(at);
            marks.clip(...args);
        }
        marks.setTransform(ctx.getTransform());
        marks.globalAlpha = ctx.globalAlpha;
        marks.globalCompositeOperation = how;
        marks.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
        run(marks);
        marks.restore();
    }
}

const covers = new WeakMap<object, Cover>();

/** 新开一块画布。多数要逐点读回来，不读的可以交给显卡 */
export function easel(
    width: number,
    height: number,
    alpha = true,
    willReadFrequently = true,
): Draw {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha, willReadFrequently });
    if (!ctx) throw new Error("no 2d context");
    return ctx;
}

/** 从这时起记下画布上哪里画了照片 */
export function watch(ctx: Draw): Cover {
    const cover = new Cover(ctx);
    covers.set(ctx.canvas, cover);
    const tell = <A extends unknown[]>(
        name: keyof Draw,
        note: (...args: A) => void,
    ) => {
        const draw = ctx[name] as unknown as (...args: A) => void;
        Object.assign(ctx, {
            [name]: (...args: A) => {
                note(...args);
                draw.apply(ctx, args);
            },
        });
    };
    tell("save", () => cover.save());
    tell("restore", () => cover.restore());
    tell("clip", (...args: Clip["args"]) => cover.clip(args));
    tell("drawImage", (...args: Picture) => cover.draw(args));
    tell("putImageData", (...args: [ImageData, number, number]) =>
        cover.put(args),
    );
    tell("fillRect", () => cover.fill());
    tell("clearRect", (...args: Box) => cover.erase(args));
    return cover;
}

/** 用完一块画布，还掉它占的内存 */
export function release(canvas: HTMLCanvasElement): void {
    covers.get(canvas)?.clear();
    canvas.width = canvas.height = 0;
}

const known = new WeakMap<object, boolean>();
let sampler: Draw | null = null;

/** 存成了位图的图表和文字一样换色，不算照片 */
function isDrawn(source: CanvasImageSource): boolean {
    let drawn = known.get(source);
    if (drawn === undefined) {
        sampler ??= easel(SAMPLES, SAMPLES);
        drawn = isDrawing(source as ImageBitmap, sampler);
        known.set(source, drawn);
    }
    return drawn;
}
