/**
 * 论文图都是给白纸画的。深色底上把画出来的图换成深底浅字，色相不变，和 PDF 里换纸色是同一套
 * 算法；里面夹着的照片和本来就是深底的小图原样留着，整张都是照片的不换。
 */

import { Inks } from "../theme/inks";
import { panelsIn } from "../theme/panels";
import { photosIn, type Box } from "../theme/photos";

type Draw = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Picture = CanvasImageSource & { width: number; height: number };

/** 叠上去用的是滤色，纯黑的地方透出底下的颜色，所以一张图配得上任何一种深色 */
const NIGHT = new Inks({ background: "#000000", foreground: "#e8e8ea" });
/** 再大就先缩小，免得占太多内存 */
const LARGEST = 12e6;

/** 换好的图画在新开的画布上；换不得的得到空 */
export function nightOf<D extends Draw>(
    picture: Picture,
    easel: (width: number, height: number) => D,
): D | null {
    const { width: w, height: h } = picture;
    const scale = Math.min(1, Math.sqrt(LARGEST / (w * h)));
    const [width, height] = [Math.round(w * scale), Math.round(h * scale)];
    const sheet = easel(width, height);
    sheet.fillStyle = "#fff"; // 透明底的图本来也是放在白纸上看的
    sheet.fillRect(0, 0, width, height);
    sheet.drawImage(picture, 0, 0, width, height);
    const page = sheet.getImageData(0, 0, width, height);
    const { boxes, loose } = photosIn(page);
    const kept = covering(page, boxes, panelsIn(page));
    if (loose > 0.08 || !isDrawn(page, kept)) return null;
    NIGHT.repaint(page, kept);
    sheet.putImageData(page, 0, 0);
    return sheet;
}

/** 和图一样大的一张，要留着的地方不透明；没有要留的得到空 */
function covering(
    { data, width, height }: ImageData,
    photos: readonly Box[],
    panels: readonly Box[],
): ImageData | null {
    if (!photos.length && !panels.length) return null;
    const cover = new ImageData(width, height);
    const pixels = new Uint32Array(cover.data.buffer);
    const isWhite = (at: number) =>
        Math.min(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!) >= 200;
    for (const { left, top, right, bottom } of photos)
        for (let y = top; y < bottom; y++)
            pixels.fill(0xff000000, y * width + left, y * width + right);
    // 深底的小图常是圆角，角外面露出来的白纸照样要换
    for (const { left, top, right, bottom } of panels)
        for (let y = top; y < bottom; y++) {
            let [from, to] = [y * width + left, y * width + right];
            while (from < to && isWhite(from)) from++;
            while (to > from && isWhite(to - 1)) to--;
            pixels.fill(0xff000000, from, to);
        }
    return cover;
}

/**
 * 留着的以外像不像画在白纸上：大片是白的，也没有大块的黑。满是颜色的热力图、整张黑底的
 * 分割图换了会读错。
 */
function isDrawn({ data }: ImageData, kept: ImageData | null): boolean {
    let all = 0;
    let white = 0;
    let black = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (kept?.data[i + 3]) continue;
        all++;
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        if (r >= 240 && g >= 240 && b >= 240) white++;
        else if (r < 40 && g < 40 && b < 40) black++;
    }
    // 几乎全都留着的，没什么可换。
    if (all < data.length / 80) return false;
    return white >= all * 0.4 && black <= all * 0.12;
}
