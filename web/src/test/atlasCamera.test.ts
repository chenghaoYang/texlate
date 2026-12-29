// 镜头：越界有阻力、松手弹回、飞行随时能接住、让一块区域进入视野。
import { beforeEach, describe, expect, it } from "vitest";
import { createCamera, flight, type Camera } from "../explore/atlas/camera";
import type { Box } from "../explore/atlas/lenses";

/** 1000 × 600 的可见区，四边被浮层挡住 20 像素 */
const PORT = {
    width: 1040,
    height: 640,
    inset: [20, 20, 20, 20],
} as const;
/** 全图 2 × 1.2，正好按 500 像素一个单位放下 */
const WORLD: Box = [-1, -0.6, 1, 0.6];
/** 最多放大到 8 倍 */
const CLOSEST = 4000;

let camera: Camera;
beforeEach(() => {
    camera = createCamera();
    camera.fit(PORT, WORLD, CLOSEST);
    settle();
});

/** 走到停稳为止，返回用了几秒 */
function settle(most = 5): number {
    let spent = 0;
    while (camera.tick(1 / 60)) {
        spent += 1 / 60;
        if (spent > most) throw new Error("停不下来");
    }
    return spent;
}
const at = () => ({ ...camera.view });
/** 看着哪里、放大多少，不动画 */
const look = (x: number, y: number, k: number) => {
    camera.fly({ x, y, k }, true);
    settle();
};

it("全图正好放满可见区，停在正中", () => {
    expect(camera.base()).toBeCloseTo(500);
    expect(camera.atHome()).toBe(true);
    expect(camera.eye()).toEqual([520, 320]);
    expect(camera.frame()).toEqual(WORLD);
});

describe("平移", () => {
    it("手指走多少，画面走多少", () => {
        look(0, 0, 4);
        camera.pan(100, -60);
        expect(at().x).toBeCloseTo(-100 / 2000);
        expect(at().y).toBeCloseTo(60 / 2000);
    });

    /** 四倍时画面宽半个单位，镜头最多走到这里 */
    const EDGE = -0.75;
    it("过了边越拉越慢，松手弹回边上", () => {
        look(EDGE, 0, 4);
        const steps = [100, 100, 100].map((by) => {
            const before = at().x;
            camera.pan(by, 0);
            return before - at().x;
        });
        expect(steps[0]).toBeLessThan(100 / 2000);
        expect(steps[1]).toBeLessThan(steps[0]);
        expect(steps[2]).toBeLessThan(steps[1]);
        camera.release();
        settle();
        expect(at().x).toBeCloseTo(EDGE);
    });

    it("拉出去多远只看手指走了多远，一下拉到和慢慢拉到一样，也拉不出四成", () => {
        const pull = (steps: number[]) => {
            look(-0.5, 0, 4);
            for (const by of steps) camera.pan(by, 0);
            return EDGE - at().x;
        };
        const once = pull([900]);
        expect(once).toBeGreaterThan(0.05);
        expect(pull(Array<number>(30).fill(30))).toBeCloseTo(once);
        expect(pull([1e6])).toBeLessThan(0.4 * (1000 / 2000));
    });

    it("松手时还有速度就继续滑，慢慢停下；滑到边上也不出去", () => {
        look(0, 0, 4);
        camera.pan(0, 0);
        camera.release(800, 0);
        expect(settle()).toBeGreaterThan(0.5);
        const slid = at().x;
        expect(slid).toBeLessThan(-0.08);
        expect(slid).toBeGreaterThan(-0.2);
        camera.pan(0, 0);
        camera.release(20000, 0);
        settle();
        expect(at().x).toBeCloseTo(EDGE);
    });

    it("滑行途中按住就停在那一刻", () => {
        look(0, 0, 4);
        camera.release(800, 0);
        camera.tick(0.1);
        const now = at();
        camera.pan(0, 0);
        expect(camera.tick(0.1)).toBe(false);
        expect(at()).toEqual(now);
    });
});

describe("缩放", () => {
    it("指着的地方留在原处", () => {
        const [px, py] = [800, 200];
        const before = camera.toWorld(px, py);
        camera.zoom(3, px, py);
        const after = camera.toWorld(px, py);
        expect(after[0]).toBeCloseTo(before[0]);
        expect(after[1]).toBeCloseTo(before[1]);
    });

    it.each([
        ["缩到比全图还小", 0.2, 1],
        ["放大过了头", 40, 8],
    ])("%s时有阻力，松手弹回", (_, factor, rest) => {
        look(0, 0, rest === 1 ? 1.05 : 7);
        camera.zoom(factor, 520, 320);
        const pulled = at().k;
        expect(pulled).toBeGreaterThan(rest * 0.55);
        expect(pulled).toBeLessThan(rest * 1.7);
        expect(pulled).not.toBeCloseTo(rest, 1);
        camera.release();
        settle();
        expect(at().k).toBeCloseTo(rest);
    });
});

describe("飞行", () => {
    it("去远处先拉远再推近，一秒之内到", () => {
        look(-0.8, 0, 6);
        camera.fly({ x: 0.8, y: 0, k: 6 }, false);
        let widest = Infinity;
        const spent = (() => {
            let sum = 0;
            while (camera.tick(1 / 60)) {
                sum += 1 / 60;
                widest = Math.min(widest, at().k);
            }
            return sum;
        })();
        expect(at().x).toBeCloseTo(0.8);
        expect(at().k).toBeCloseTo(6);
        expect(widest).toBeLessThan(4);
        expect(spent).toBeLessThan(0.9);
    });

    it("路过的每一刻都连着，起点和终点分毫不差", () => {
        const from = { x: 0, y: 0, width: 1 };
        const to = { x: 3, y: 1, width: 0.2 };
        const { at } = flight(from, to);
        for (const key of ["x", "y", "width"] as const) {
            expect(at(0)[key]).toBeCloseTo(from[key]);
            expect(at(1)[key]).toBeCloseTo(to[key]);
        }
        for (let t = 0; t < 1; t += 0.02) {
            const [a, b] = [at(t), at(t + 0.02)];
            // 每一步都只挪半个画面以内，不会跳
            expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(
                a.width * 0.5,
            );
        }
    });

    it("途中伸手就停在那一刻，从那里接着拖", () => {
        camera.fly({ x: 0.5, y: 0.2, k: 5 }, false);
        for (let i = 0; i < 10; i++) camera.tick(1 / 60);
        const now = at();
        camera.pan(0, 0);
        expect(at()).toEqual(now);
        expect(camera.goal()).toEqual(now);
        expect(camera.tick(1 / 60)).toBe(false);
    });

    it("目的地在全图之外时，停在最靠近它的地方", () => {
        camera.fly({ x: 9, y: 9, k: 4 }, true);
        expect(at().x).toBeCloseTo(0.75);
        expect(at().y).toBeCloseTo(0.45);
    });
});

describe("让一块区域进入视野", () => {
    const AIR = [80, 40] as const;
    /** 以 (x, y) 为中心、宽高各 size 的区域 */
    const area = (x: number, y: number, size = 0.05): Box => [
        x - size / 2,
        y - size / 2,
        x + size / 2,
        y + size / 2,
    ];

    it("已经看得见就不动", () => {
        look(0, 0, 4);
        expect(camera.holding(area(0.05, 0.05), AIR)).toEqual(at());
    });

    it("在外面就移到刚好看得见，不缩放", () => {
        look(0, 0, 4);
        const { x, y, k } = camera.holding(area(0.4, 0), AIR);
        expect(k).toBe(4);
        expect(y).toBe(0);
        // 区域的右边离可见区的右边正好八十像素
        expect((0.425 - x) * 2000).toBeCloseTo(500 - 80);
    });

    it("移也放不下才缩小，缩到刚好放得下", () => {
        look(0, 0, 4);
        const { k } = camera.holding(area(0, 0, 0.5), AIR);
        expect(k).toBeCloseTo(((600 - 40 * 2) / 0.5 / 500) as number);
    });

    it("要推近时摆到正中", () => {
        const next = camera.holding(area(0.4, 0.1), AIR, 5, true);
        expect(next.k).toBe(5);
        expect(next.x).toBeCloseTo(0.4);
        expect(next.y).toBeCloseTo(0.1);
    });
});

describe("可见区变了", () => {
    /** 右边打开三百像素的信息栏 */
    const narrower = { ...PORT, inset: [20, 320, 20, 20] } as const;
    const project = ([x, y]: readonly [number, number]) => {
        const [ex, ey] = camera.eye();
        return [
            ex + (x - camera.view.x) * camera.scale(),
            ey + (y - camera.view.y) * camera.scale(),
        ];
    };

    it("放大着的画面留在原处，不跳", () => {
        look(0.2, 0.1, 4);
        const before = project([0.25, 0.12]);
        camera.fit(narrower, WORLD, CLOSEST);
        const after = project([0.25, 0.12]);
        expect(after[0]).toBeCloseTo(before[0]);
        expect(after[1]).toBeCloseTo(before[1]);
    });

    it("正在飞的接着飞，到了还是原来要看的地方、原来的大小", () => {
        look(0, 0, 4);
        camera.fly({ x: 0.3, y: 0, k: 6 }, false);
        camera.tick(0.1);
        camera.fit(narrower, WORLD, CLOSEST);
        settle();
        expect(at().x).toBeCloseTo(0.3);
        expect(camera.scale()).toBeCloseTo(6 * 500);
    });
});
