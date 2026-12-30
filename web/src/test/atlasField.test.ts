// 地形：论文越密的地方纸叠得越高、颜色越深。图例这样写，画出来的就得是这样。
import { describe, expect, it } from "vitest";
import {
    createField,
    islandAt,
    layerAt,
    LEVELS,
    raise,
} from "../explore/atlas/field";
import { surveyOf } from "./_atlas";

/** 全图时一个单位大约多少像素 */
const SCALE = 450;

function reliefOf(count: number) {
    const { chart, home } = surveyOf(count);
    const { papers, isles } = chart;
    const field = createField();
    raise(
        field,
        {
            count: papers.length,
            x: home.x,
            y: home.y,
            mass: new Float32Array(papers.length).fill(1),
            island: Uint8Array.from(papers, ({ isle }) => isle),
        },
        isles.length,
        home.reach,
    );
    const { left, top, cell } = field;
    const tall = () => LEVELS.map(() => 0);
    /** 每座岛各层纸露出多大一片，平方像素 */
    const area = isles.map(tall);
    for (let y = top; y < -top; y += cell)
        for (let x = left; x < -left; x += cell) {
            const isle = islandAt(field, x, y);
            const layer = layerAt(field, x, y);
            if (isle >= 0 && layer >= 0)
                area[isle][layer] += (cell * SCALE) ** 2;
        }
    /** 每座岛各层纸上有几篇 */
    const held = isles.map(tall);
    for (const { index, isle } of papers)
        held[isle][layerAt(field, home.x[index], home.y[index])]++;
    return { isles, area, held };
}

describe.each([18, 57, 80, 300, 1500])("%i 篇", (count) => {
    const { isles, area, held } = reliefOf(count);
    const sum = (rows: number[][], k: number) =>
        rows.reduce((total, row) => total + row[k], 0);

    it("每座岛颜色最深的那层纸上有论文，不会空着一块", () => {
        for (const { index, name } of isles)
            for (const [k, size] of area[index].entries()) {
                const above = held[index].slice(k).some(Boolean);
                // 刚要冒出来的一小块不算，还没有一个点大
                if (!above) expect(size, `${name}第 ${k} 层`).toBeLessThan(400);
            }
    });

    it("海岸那一圈几乎没有论文，往里一层比一层密，直到大半论文所在的那层", () => {
        const density = LEVELS.map(
            (_, k) => sum(held, k) / (sum(area, k) || 1),
        );
        const most = LEVELS.map((_, k) => sum(held, k));
        const main = most.indexOf(Math.max(...most));
        expect(main).toBeGreaterThan(0);
        for (let k = 1; k <= main; k++)
            expect(density[k], `第 ${k} 层`).toBeGreaterThan(density[k - 1]);
    });
});
