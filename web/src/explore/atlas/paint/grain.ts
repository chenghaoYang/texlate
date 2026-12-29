// 手裁的纸边：取高度之前先把位置推歪一点，海岸因此有湾有岬。推多远由一张固定的噪声
// 决定，每次打开都一样。着色器照它画纸边，处理器也照它算，两边的岸线才对得上。

/** 噪声每边多少格 */
export const GRAIN = 64;
/** 海岸最多被裁歪多远，世界坐标 */
export const CUT = 0.085;

interface Wave {
    /** 每单位世界坐标多少格 */
    pitch: number;
    /** 每高一层纸错开几格：相邻两层走势相近又不重合 */
    shift: number;
    /** 最多推多远 */
    reach: number;
}
/** 大的湾岬 */
export const BAY: Wave = { pitch: 2.4, shift: 0.46, reach: CUT * 1.6 };
/** 剪刀留下的小起伏 */
export const NICK: Wave = { pitch: 7.5, shift: 1.3, reach: CUT * 0.4 };

/** 两路噪声，每格两个字节 */
export const SPECKS: Uint8Array = (() => {
    const out = new Uint8Array(GRAIN * GRAIN * 2);
    let seed = 7;
    for (let i = 0; i < out.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        out[i] = seed >> 16;
    }
    return out;
})();

const speck = (i: number, j: number, channel: number): number =>
    SPECKS[((j & (GRAIN - 1)) * GRAIN + (i & (GRAIN - 1))) * 2 + channel] / 255;

const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** 第 level 层纸画在 (x, y) 的一点，高度取自哪里。cut 是裁歪的幅度，1 最歪 */
export function cutAt(
    x: number,
    y: number,
    level: number,
    cut: number,
): [number, number] {
    const at: [number, number] = [x, y];
    for (const { pitch, shift, reach } of [BAY, NICK]) {
        const px = x * pitch + level * shift;
        const py = y * pitch + level * shift;
        const i = Math.floor(px);
        const j = Math.floor(py);
        const u = ease(px - i);
        const v = ease(py - j);
        for (const channel of [0, 1] as const) {
            const a = speck(i, j, channel);
            const b = speck(i + 1, j, channel) - a;
            const c = speck(i, j + 1, channel) - a;
            const d = speck(i + 1, j + 1, channel) - a - b - c;
            at[channel] += (a + b * u + c * v + d * u * v - 0.5) * reach * cut;
        }
    }
    return at;
}
