/** 一张位图是照片，还是画出来的图：前者不能换色，后者和正文一样换。 */

/** 横竖最多各取这么多个点，按这么大一块来看 */
export const SAMPLES = 128;
const BLOCK = 8;

/**
 * 是不是画出来的图：折线图、流程图、公式和线条图标存成了位图，换色时和正文一样换，不然
 * 深色纸上会留下一块刺眼的白，或者透明底上看不见的黑字。照片和彩色图标不算。
 *
 * ``pen`` 是一块边长为 SAMPLES 的画布，借来取点。
 */
export function isDrawing(
    source: CanvasImageSource & { width: number; height: number },
    pen: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
): boolean {
    const across = Math.min(SAMPLES, source.width);
    const down = Math.min(SAMPLES, source.height);
    if (!(across >= BLOCK * 2 && down >= BLOCK * 2)) return false;
    pen.clearRect(0, 0, SAMPLES, SAMPLES);
    // 只取点，不取平均：平均以后，白底上的线会变成一片灰。
    pen.imageSmoothingEnabled = false;
    pen.drawImage(source, 0, 0, across, down);
    return looksDrawn(pen.getImageData(0, 0, across, down));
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
