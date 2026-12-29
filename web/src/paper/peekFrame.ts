// 速览多大。首页要按显示的高度去取图才清楚，所以尺寸在这里算好，再交给样式。
// 宽屏左图右文，面板的高度跟着首页走；窄屏上图下文，首页只露出上半张。

export interface PeekFrame {
    /** 上图下文 */
    tall: boolean;
    /** 整个面板 */
    width: number;
    height: number;
    /** 图那一块：左图时是宽度，上图时是高度 */
    stage: number;
    /** 首页的高度，宽度按信纸的 17:22 */
    page: number;
}

/** 窗口窄于这个宽度就上图下文 */
const NARROW = 860;
/** 面板最高占窗口的 82%，再大的窗口也不超过 740 */
const PART = 0.82;
const TALLEST = 740;
/** 面板左右离窗口边缘合计至少这么多 */
const MARGIN = 48;
/** 首页四周合计的空 */
const AROUND = 56;
/** 文字一栏的宽度，含左右留白 */
const TEXT = 456;
/** 窗口不够宽时，图最多占这么宽 */
const SHARE = 0.57;
const PAPER = 17 / 22;

export function frameOf(view: { width: number; height: number }): PeekFrame {
    const height = Math.min(view.height * PART, TALLEST);
    const room = view.width - MARGIN;
    if (view.width < NARROW) {
        const width = Math.min(room, 600);
        const page = Math.min(width * 0.66, 400) / PAPER;
        return { tall: true, width, height, stage: height * 0.43, page };
    }
    const width = Math.min((height - AROUND) * PAPER + AROUND + TEXT, room);
    const page = Math.min(height, (width * SHARE - AROUND) / PAPER + AROUND);
    return {
        tall: false,
        width,
        height: page,
        stage: (page - AROUND) * PAPER + AROUND,
        page: page - AROUND,
    };
}
