/**
 * 一页要整页换色，照片得留着原样，所以画的时候记下照片盖住了哪里。
 *
 * pdf.js 画半透明的组、蒙版和图案时，会另开一块画布画好再贴回来。每块画布各记各的，贴的
 * 时候一并带过去；裁剪、旋转和透明度都照着画，最后得到和这一页一样大的一张覆盖图。
 */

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

/** 新开一块要逐点读的画布 */
export function easel(width: number, height: number, alpha = true): Draw {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha, willReadFrequently: true });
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

// ---------- 照片还是图表 ----------

/** 横竖最多各取这么多个点，按这么大一块来看 */
const [SAMPLES, BLOCK] = [128, 8];
const known = new WeakMap<object, boolean>();
let sampler: Draw | null = null;

/**
 * 是不是画出来的图：折线图、流程图、公式和线条图标存成了位图，换色时和正文一样换，不然
 * 深色纸上会留下一块刺眼的白，或者透明底上看不见的黑字。照片和彩色图标不算。
 */
function isDrawn(source: CanvasImageSource): boolean {
    let drawn = known.get(source);
    if (drawn === undefined) {
        drawn = sample(source);
        known.set(source, drawn);
    }
    return drawn;
}

function sample(source: CanvasImageSource): boolean {
    const { width, height } = source as ImageBitmap;
    const across = Math.min(SAMPLES, width);
    const down = Math.min(SAMPLES, height);
    if (!(across >= BLOCK * 2 && down >= BLOCK * 2)) return false;
    sampler ??= easel(SAMPLES, SAMPLES);
    sampler.clearRect(0, 0, SAMPLES, SAMPLES);
    // 只取点，不取平均：平均以后，白底上的线会变成一片灰。
    sampler.imageSmoothingEnabled = false;
    sampler.drawImage(source, 0, 0, across, down);
    return looksDrawn(sampler.getImageData(0, 0, across, down));
}

/**
 * 画出来的图大片是白底，色块是平的；照片很少有纯白，相邻的点总差一点，满满当当又处处不同
 * 的一块就算照片，几张照片拼成的图靠这个认出来。
 */
export function looksDrawn({ data, width, height }: ImageData): boolean {
    let clear = 0;
    let white = 0;
    let ink = 0;
    let black = 0;
    let blocks = 0;
    let photos = 0;
    for (let top = 0; top + BLOCK <= height; top += BLOCK)
        for (let left = 0; left + BLOCK <= width; left += BLOCK) {
            let solid = 0;
            let rough = 0;
            for (let y = top; y < top + BLOCK; y++)
                for (let x = left; x < left + BLOCK; x++) {
                    const i = (y * width + x) * 4;
                    if (data[i + 3]! < 16) {
                        clear++;
                        continue;
                    }
                    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
                    const least = Math.min(r, g, b);
                    if (least >= 240) {
                        white++;
                        continue;
                    }
                    solid++;
                    const most = Math.max(r, g, b);
                    if (most < 110 && most - least < 40) black++;
                    const next = x > left ? i - 4 : i + 4;
                    const step = Math.max(
                        Math.abs(r - data[next]!),
                        Math.abs(g - data[next + 1]!),
                        Math.abs(b - data[next + 2]!),
                    );
                    if (step > 2) rough++;
                }
            ink += solid;
            blocks++;
            if (solid >= BLOCK * BLOCK * 0.65 && rough >= solid * 0.5) photos++;
        }
    if (photos > blocks * 0.12) return false;
    const all = clear + white + ink;
    // 透明底的：黑线白框占了一部分才换，彩色的标志和表情留着。
    if (clear >= all * 0.1) return black + white >= (ink + white) * 0.2;
    return white >= all * 0.4;
}
