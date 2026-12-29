// 空白的航线：从一座岛的岸边到另一座的岸边，沿水面走，不横穿别的岛，也不和别的航线相交。
// 问号挂在途中宽敞的一处，不压岸、不压论文。只随排列变，筛选时不挪动。

import type { Chart, Gap, Isle } from "./chart";
import type { Coast } from "./coast";
import type { Point } from "./curve";
import type { Layout } from "./lenses";
import { clamp, mix } from "./motion";

export interface Bridge {
    gap: Gap;
    /** 从一岸到另一岸依次经过的点 */
    path: Point[];
    /** 问号挂在这里 */
    middle: Point;
    /** 从问号到两岸，长的一头有多长 */
    leg: number;
    /** 第一座岛在问号的哪个方向，度；正上方是 0，顺时针数 */
    toward: number;
}

/** 以下几个距离都是世界坐标；全图时一单位约三百多像素 */
/** 问号的半径，连同四周一点余地 */
const MARK = 0.048;
/** 问号到岸边至少留这么长，虚线才看得出连着谁 */
const LEG = 0.085;
/** 离岸这么远，问号旁边才写得下字 */
const OPEN = 0.12;
/** 两个问号至少隔这么远 */
const ASIDE = 0.2;
/** 上岸走一格抵水上多少格：实在绕不开才横穿别的岛 */
const LAND = 9;
/** 离岸这么远就算宽敞，不必再让 */
const TIGHT = 0.05;
/** 贴着岸走，走出画面，和穿过别的航线 */
const SHORE = 1.2;
const OUTSIDE = 5;
const TAKEN = 25;

const NEXT = [-1, 0, 1].flatMap((dy) =>
    [-1, 0, 1].flatMap((dx) =>
        dx || dy ? [{ dx, dy, far: Math.hypot(dx, dy) }] : [],
    ),
);

interface Tide {
    /** 与队列里的键同样精确，否则舍入会让同一格反复进队 */
    far: Float64Array;
    via: Int32Array;
}

/** 最小堆：先取离得最近的格子 */
function createQueue() {
    const cells: number[] = [];
    const keys: number[] = [];
    const swap = (a: number, b: number) => {
        [cells[a], cells[b]] = [cells[b], cells[a]];
        [keys[a], keys[b]] = [keys[b], keys[a]];
    };
    return {
        get size() {
            return cells.length;
        },
        push(cell: number, key: number) {
            let i = cells.length;
            cells.push(cell);
            keys.push(key);
            while (i && keys[(i - 1) >> 1] > keys[i]) {
                swap(i, (i - 1) >> 1);
                i = (i - 1) >> 1;
            }
        },
        pop(): [cell: number, key: number] {
            const top: [number, number] = [cells[0], keys[0]];
            swap(0, cells.length - 1);
            cells.pop();
            keys.pop();
            for (let i = 0; ;) {
                let least = i;
                for (const child of [i * 2 + 1, i * 2 + 2])
                    if (child < keys.length && keys[child] < keys[least])
                        least = child;
                if (least === i) return top;
                swap(i, least);
                i = least;
            }
        },
    };
}

export function bridgesOf(
    { gaps, papers }: Chart,
    { x, y, box }: Layout,
    coast: Coast,
): Bridge[] {
    const { cols, rows, step, left, top, isle } = coast;
    const cellAt = (px: number, py: number): number =>
        Math.floor((py - top) / step) * cols + Math.floor((px - left) / step);
    const middleOf = (cell: number): [number, number] => [
        left + ((cell % cols) + 0.5) * step,
        top + (Math.floor(cell / cols) + 0.5) * step,
    ];
    /** 逐个走访相邻的格子；到边为止 */
    const around = (
        cell: number,
        visit: (next: number, far: number) => void,
    ) => {
        const i = cell % cols;
        const j = (cell - i) / cols;
        for (const { dx, dy, far } of NEXT)
            if (i + dx >= 0 && j + dy >= 0 && i + dx < cols && j + dy < rows)
                visit(cell + dy * cols + dx, far);
    };

    // 每格水面离岸多远
    const clear = new Float32Array(isle.length);
    isle.forEach((owner, cell) => (clear[cell] = owner < 0 ? Infinity : 0));
    for (const back of [false, true])
        for (let k = 0; k < clear.length; k++) {
            const cell = back ? clear.length - 1 - k : k;
            if (clear[cell])
                around(cell, (next, far) => {
                    clear[cell] = Math.min(
                        clear[cell],
                        clear[next] + far * step,
                    );
                });
        }
    /** 任意一点离岸多远，格子之间连续过渡 */
    const shoreAt = (px: number, py: number): number => {
        const u = clamp((px - left) / step - 0.5, 0, cols - 1.001);
        const v = clamp((py - top) / step - 0.5, 0, rows - 1.001);
        const cell = Math.floor(v) * cols + Math.floor(u);
        const [s, t] = [u % 1, v % 1];
        return mix(
            mix(clear[cell], clear[cell + 1], s),
            mix(clear[cell + cols], clear[cell + cols + 1], s),
            t,
        );
    };
    // 问号放在这里会压进论文或别的航线多深
    const near = new Float32Array(isle.length);
    const keepOff = (px: number, py: number, room: number) => {
        const span = Math.ceil(room / step);
        const home = cellAt(px, py);
        for (let j = -span; j <= span; j++)
            for (let i = -span; i <= span; i++) {
                const cell = home + j * cols + i;
                const [cx, cy] = middleOf(cell);
                const deep = room - Math.hypot(cx - px, cy - py);
                if (deep > near[cell]) near[cell] = deep;
            }
    };
    for (const { index, r } of papers)
        keepOff(x[index], y[index], MARK + r * 0.003);
    /** 离四边不到 margin，或者已经出了全图：差多远 */
    const outside = ([px, py]: Point, margin: number): number =>
        Math.max(
            0,
            box[0] + margin - px,
            box[1] + margin - py,
            px + margin - box[2],
            py + margin - box[3],
        );
    const toll = Float32Array.from(clear, (far, cell) =>
        !far
            ? LAND
            : 1 +
              SHORE * Math.max(0, 1 - far / MARK) +
              (outside(middleOf(cell), 0) && OUTSIDE),
    );

    /** 从一座岛的岸边出发，到每一格要走多远、从哪一格来 */
    const tideFrom = (index: number): Tide => {
        const far = new Float64Array(isle.length).fill(Infinity);
        const via = new Int32Array(isle.length).fill(-1);
        const queue = createQueue();
        const begin = (cell: number) => {
            far[cell] = 0;
            queue.push(cell, 0);
        };
        isle.forEach((owner, cell) => {
            if (owner === index) begin(cell);
        });
        // 被邻岛盖住、没有露出水面的，从论文所在的地方出发
        if (!queue.size)
            for (const paper of papers)
                if (paper.isle === index)
                    begin(cellAt(x[paper.index], y[paper.index]));
        while (queue.size) {
            const [cell, key] = queue.pop();
            if (key > far[cell]) continue;
            around(cell, (next, length) => {
                const total =
                    key + (length * step * (toll[cell] + toll[next])) / 2;
                if (total >= far[next]) return;
                far[next] = total;
                via[next] = cell;
                queue.push(next, total);
            });
        }
        return { far, via };
    };
    /** 沿来路走回岸边 */
    const trace = ({ via }: Tide, cell: number): Point[] => {
        const path: Point[] = [];
        for (let at = cell; at >= 0; at = via[at]) path.push(middleOf(at));
        return path;
    };

    const centreOf = (land: Isle): Point =>
        [x, y].map(
            (at) =>
                land.papers.reduce((sum, { index }) => sum + at[index], 0) /
                land.papers.length,
        ) as unknown as Point;

    const marks: Point[] = [];
    const span = (gap: Gap) => {
        const [a, b] = gap.isles.map(centreOf);
        return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    // 远的先定；近的两座岛共用一长段海岸，哪里都能搭，让得开
    const order = [...gaps].sort((a, b) => span(b) - span(a));
    return order.map((gap): Bridge => {
        const [a, b] = gap.isles.map(({ index }) => tideFrom(index));
        let best = 0;
        let least = Infinity;
        for (let cell = 0; cell < isle.length; cell++) {
            const one = a.far[cell];
            const two = b.far[cell];
            if (one + two >= least) continue;
            const [px, py] = middleOf(cell);
            const cost =
                one +
                two +
                1.6 * (Math.max(0, LEG - one) + Math.max(0, LEG - two)) +
                0.5 * Math.abs(one - two) +
                5 * Math.max(0, MARK - clear[cell]) +
                2 * Math.max(0, OPEN - clear[cell]) +
                12 * (near[cell] + outside([px, py], MARK)) +
                marks.reduce(
                    (sum, [mx, my]) =>
                        sum + Math.max(0, ASIDE - Math.hypot(px - mx, py - my)),
                    0,
                ) *
                    4;
            if (cost >= least) continue;
            least = cost;
            best = cell;
        }
        const there = trace(b, best).slice(1);
        const back = trace(a, best).reverse();
        const at = back.length - 1;
        const path = relax([...back, ...there], shoreAt, step);
        for (const [px, py] of path) {
            const cell = cellAt(px, py);
            around(cell, (next) => (toll[next] += TAKEN / 9));
            toll[cell] += TAKEN;
            keepOff(px, py, MARK);
        }
        marks.push(path[at]);
        const [here, across] = gap.isles.map(centreOf);
        const middle = path[at];
        const way = moor(path, coast, gap.isles[0].index, gap.isles[1].index);
        const legTo = ([ex, ey]: Point) =>
            Math.hypot(ex - middle[0], ey - middle[1]);
        return {
            gap,
            middle,
            leg: Math.max(legTo(way[0]), legTo(way.at(-1)!), 1e-3),
            toward:
                (Math.atan2(here[0] - across[0], across[1] - here[1]) * 180) /
                Math.PI,
            path: way,
        };
    });
}

/** 理顺沿格子走的折线要来回多少遍 */
const TURNS = 80;

/**
 * 理顺沿格子走的折线。像一根皮筋：两头不动，中间绷直，离岸太近的地方被推开。两岸挨得近时
 * 会被来回推，所以越往后推得越轻，最后只剩绷直。
 */
function relax(
    path: Point[],
    shoreAt: (x: number, y: number) => number,
    step: number,
): Point[] {
    let line = path;
    for (let turn = 0; turn < TURNS; turn++)
        line = line.map((at, i): Point => {
            if (!i || i === line.length - 1) return at;
            const [x, y] = at;
            const [ax, ay] = line[i - 1];
            const [bx, by] = line[i + 1];
            const near = Math.max(0, 1 - shoreAt(x, y) / TIGHT);
            const east = shoreAt(x + step, y) - shoreAt(x - step, y);
            const south = shoreAt(x, y + step) - shoreAt(x, y - step);
            const push =
                (near * step * 0.4 * (1 - turn / TURNS)) /
                (Math.hypot(east, south) || 1);
            return [
                (x * 2 + ax + bx) / 4 + east * push,
                (y * 2 + ay + by) / 4 + south * push,
            ];
        });
    return line;
}

/** 两端修到岸线上，只在纸上搭一小截 */
function moor(path: Point[], coast: Coast, from: number, to: number): Point[] {
    const trim = (line: Point[], isle: number): Point[] => {
        // 最后一次离岸之前的都不要
        let last = 0;
        line.forEach(([x, y], i) => {
            if (coast.at(x, y) === isle) last = i;
        });
        const a = line[last];
        const b = line[last + 1];
        if (!b) return line;
        let [low, high] = [0, 1];
        for (let i = 0; i < 8; i++) {
            const t = (low + high) / 2;
            const on = coast.at(
                a[0] + (b[0] - a[0]) * t,
                a[1] + (b[1] - a[1]) * t,
            );
            if (on === isle) low = t;
            else high = t;
        }
        const t = low - 0.4;
        return [
            [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
            ...line.slice(last + 1),
        ];
    };
    return trim(trim(path, from).reverse(), to).reverse();
}
