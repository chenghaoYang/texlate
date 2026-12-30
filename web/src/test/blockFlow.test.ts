// 流程图排版的不变量：连线不穿过节点，字不压着节点，该直的线是直的。
import { describe, expect, it } from "vitest";
import type { FlowBlock } from "../api/client";
import { settle } from "../blocks/flow/align";
import {
    layoutFlow,
    type Box,
    type FlowLayout,
    type FlowOptions,
} from "../blocks/flow/layout";
import { drawFlow, planFlow } from "../blocks/flow/plan";
import { backward, layersOf, usable, type Link } from "../blocks/flow/rank";
import { LABEL_HEIGHT, labelWidth } from "../blocks/flow/words";
import { textWidth } from "../blocks/plot";

const boxes = (ids: string): Box[] =>
    [...ids].map((id) => ({ id, width: 100, height: 40 }));
/** 「ab bc」写成 a→b、b→c */
const links = (pairs: string): Link[] =>
    pairs
        .split(" ")
        .filter(Boolean)
        .map(([source, target]) => ({ source, target }));

const DOWN: FlowOptions = { direction: "down", between: 40, beside: 18 };
const RIGHT: FlowOptions = { direction: "right", between: 60, beside: 16 };

/** 把路径里的直线、二次与三次曲线都取成密集的点 */
function trace(path: string): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    let from = { x: 0, y: 0 };
    for (const [, kind, body] of path.matchAll(/([MLCQ])([^MLCQ]*)/g)) {
        const n = body
            .trim()
            .split(/[\s,]+/)
            .map(Number);
        const stops = [from];
        for (let i = 0; i < n.length; i += 2)
            stops.push({ x: n[i], y: n[i + 1] });
        const end = stops[stops.length - 1];
        if (kind !== "M")
            for (let t = 0; t <= 1; t += 0.02) {
                // 德卡斯特里奥算法，几次曲线都一样算
                let level = stops;
                while (level.length > 1)
                    level = level.slice(1).map((b, i) => ({
                        x: level[i].x + (b.x - level[i].x) * t,
                        y: level[i].y + (b.y - level[i].y) * t,
                    }));
                out.push(level[0]);
            }
        from = end;
    }
    return out;
}

/** 穿过了无关节点内部的连线 */
function piercing(layout: FlowLayout, all: Link[]): string[] {
    return layout.routes.flatMap((route) => {
        const { source, target } = all[route.index];
        const points = trace(route.path);
        return layout.nodes
            .filter(({ id }) => id !== source && id !== target)
            .filter((node) =>
                points.some(
                    ({ x, y }) =>
                        x > node.x + 1 &&
                        x < node.x + node.width - 1 &&
                        y > node.y + 1 &&
                        y < node.y + node.height - 1,
                ),
            )
            .map((node) => `${source}${target} 穿过 ${node.id}`);
    });
}

/** 有固定种子的随机图，含回流和跨层的连线 */
function randomGraph(seed: number): { ids: string; all: Link[] } {
    let state = seed;
    const next = (below: number) => {
        state = (state * 48271) % 2147483647;
        return state % below;
    };
    const ids = "abcdefghi".slice(0, 3 + next(7));
    const all = Array.from({ length: ids.length + next(4) }, () => ({
        source: ids[next(ids.length)],
        target: ids[next(ids.length)],
    }));
    return { ids, all };
}

describe("分层", () => {
    it("每条连线都通向更后面的一层，回流除外", () => {
        const layer = layersOf([..."abcd"], links("ab bc ad dc ca"));
        expect(layer.get("a")).toBe(0);
        expect(layer.get("b")).toBeGreaterThan(layer.get("a")!);
        expect(layer.get("c")).toBeGreaterThan(layer.get("b")!);
        expect(layer.get("c")).toBeGreaterThan(layer.get("d")!);
    });

    it("步骤按先后列出时，回头的是指向前面的那几条", () => {
        // 选节点 → 起草或改进 → 执行 → 打分或总结；分数回到选节点，教训回到起草与改进
        const ids = [..."sdirvl"];
        const all = links("sd si dr ir rv rl vs ld li");
        const layer = layersOf(ids, all);
        expect(ids.map((id) => layer.get(id))).toEqual([0, 1, 1, 2, 3, 3]);
        const { routes } = layoutFlow(boxes("sdirvl"), all, DOWN);
        expect(
            routes.filter(({ back }) => back).map(({ index }) => index),
        ).toEqual([6, 7, 8]);
    });

    it("步骤乱着列时，也只把真正成环的那条当作回头", () => {
        const layer = layersOf([..."cba"], links("ab bc"));
        expect([..."abc"].map((id) => layer.get(id))).toEqual([0, 1, 2]);
        const { routes } = layoutFlow(boxes("cba"), links("ab bc ca"), DOWN);
        expect(routes.filter(({ back }) => back)).toHaveLength(1);
    });

    /** 层号有没有空着的，除回流外有没有连线不往后走，画出来的坐标有没有算坏 */
    const sound = (ids: string, all: Link[]): boolean => {
        const layer = layersOf([...ids], all);
        const real = usable([...ids], all);
        const back = backward([...ids], real);
        const depth = Math.max(...layer.values()) + 1;
        return (
            new Set(layer.values()).size === depth &&
            real.every(
                ({ source, target }, i) =>
                    back.has(i) || layer.get(source)! < layer.get(target)!,
            ) &&
            !/NaN|null/.test(JSON.stringify(layoutFlow(boxes(ids), all, DOWN)))
        );
    };

    it("环断开以后，其余连线都往后走；同两步之间可以连几条", () => {
        // 策略 → 奖励模型 → 更新 → 策略，奖励模型到更新有两条
        expect(sound("pur", links("pr ru up ru"))).toBe(true);
        expect(sound("abcde", links("ac ed ae ec ad ca dc"))).toBe(true);
        const pairs = ["ab", "ac", "bc", "ba", "ca", "cb"];
        let graphs = [""];
        for (let size = 0; size < 4; size++) {
            graphs = graphs.flatMap((all) =>
                pairs.map((pair) => `${all} ${pair}`),
            );
            expect(graphs.filter((all) => !sound("abc", links(all)))).toEqual(
                [],
            );
        }
    });

    it("半路加入的输入排在它去处的前一层，不从头拖一条长线", () => {
        const layer = layersOf([..."abcx"], links("ab bc xc"));
        expect(layer.get("x")).toBe(1);
    });
});

describe("对齐", () => {
    it("一条链上的步骤在同一条直线上", () => {
        const { nodes, routes } = layoutFlow(
            boxes("abcd"),
            links("ab bc cd"),
            RIGHT,
        );
        expect(new Set(nodes.map((node) => node.y)).size).toBe(1);
        for (const { path } of routes) expect(path).not.toMatch(/[CQ]/);
    });

    it("两支汇合时，汇合点在正中间", () => {
        const { nodes } = layoutFlow(boxes("abc"), links("ac bc"), DOWN);
        const x = (id: string) => nodes.find((node) => node.id === id)!.x;
        expect(x("c")).toBeCloseTo((x("a") + x("b")) / 2, 0);
    });

    it("平行的两支各走直线，只有交叉的那两条拐弯", () => {
        const all = links("qd ds dr ms mr sv rv vo");
        const { routes } = layoutFlow(boxes("qdmsrvo"), all, RIGHT);
        const straight = routes
            .filter(({ path }) => !/[CQ]/.test(path))
            .map(({ index }) => all[index].source + all[index].target);
        expect(straight).toEqual(["qd", "ds", "mr", "vo"]);
    });

    it("位置在间距允许时等于期望，挤不下时让出最小间距", () => {
        expect(settle([0, 100], [0, 40], [1, 1])).toEqual([0, 100]);
        expect(settle([50, 50], [0, 40], [1, 1])).toEqual([30, 70]);
    });
});

describe("连线与文字", () => {
    it.each([DOWN, RIGHT])(
        "跨层的线与回流的线都绕开无关的节点（$direction）",
        (options) => {
            const all = links("ab bc cd ad db ca");
            const layout = layoutFlow(boxes("abcd"), all, options);
            expect(layout.routes).toHaveLength(all.length);
            expect(piercing(layout, all)).toEqual([]);
        },
    );

    it("两百张随机图里没有一条线穿过节点，也没有节点重叠", () => {
        for (let seed = 1; seed <= 200; seed++) {
            const { ids, all } = randomGraph(seed);
            for (const options of [DOWN, RIGHT]) {
                const layout = layoutFlow(boxes(ids), all, options);
                expect(piercing(layout, all), `种子 ${seed}`).toEqual([]);
                const clash = layout.nodes.some((a, i) =>
                    layout.nodes
                        .slice(i + 1)
                        .some(
                            (b) =>
                                a.x < b.x + b.width &&
                                b.x < a.x + a.width &&
                                a.y < b.y + b.height &&
                                b.y < a.y + a.height,
                        ),
                );
                expect(clash, `种子 ${seed}`).toBe(false);
            }
        }
    });

    it("连线上的字避开节点和交叉点", () => {
        const all = links("ds dr ms mr").map((link) =>
            link.source === "d" ? { ...link, label: "较难" } : link,
        );
        const { nodes, routes } = layoutFlow(boxes("dmsr"), all, {
            direction: "right",
            between: 84,
            beside: 28,
        });
        const half = labelWidth("较难") / 2;
        for (const { label, index } of routes.filter(
            ({ index }) => all[index].label,
        )) {
            const covers = ({ x, y }: { x: number; y: number }) =>
                Math.abs(x - label.x) < half &&
                Math.abs(y - label.y) < LABEL_HEIGHT / 2;
            const others = routes.filter((route) => route.index !== index);
            expect(others.flatMap(({ path }) => trace(path)).some(covers)).toBe(
                false,
            );
            expect(
                nodes.some(
                    ({ x, width }) =>
                        label.x + half > x && label.x - half < x + width,
                ),
            ).toBe(false);
        }
    });
});

describe("往回走的线", () => {
    /** 两条横平竖直的折线有没有叠在同一段上 */
    const shared = (a: string, b: string) => {
        const near = (p: { x: number; y: number }, q: typeof p) =>
            Math.hypot(p.x - q.x, p.y - q.y) < 2;
        const other = trace(b);
        return trace(a).filter((p) => other.some((q) => near(p, q))).length;
    };

    it.each([DOWN, RIGHT])(
        "几条回路各走各的，不叠在一起（$direction）",
        (options) => {
            const all = links("sd si dr ir rv rl vs ld li");
            const layout = layoutFlow(boxes("sdirvl"), all, options);
            const back = layout.routes.filter((route) => route.back);
            for (const [i, a] of back.entries())
                for (const b of back.slice(i + 1))
                    // 交叉处会有几个点挨得很近，叠在一段上则是几十个
                    expect(shared(a.path, b.path)).toBeLessThan(8);
            expect(piercing(layout, all)).toEqual([]);
        },
    );

    it("靠左的一步从左边绕，靠右的一步从右边绕", () => {
        const all = links("sa sb ax bx xl xr ls rs");
        const { nodes, routes } = layoutFlow(boxes("sabxlr"), all, DOWN);
        const left = Math.min(...nodes.map(({ x }) => x));
        const right = Math.max(...nodes.map(({ x, width }) => x + width));
        const xs = (index: number) =>
            trace(routes.find((route) => route.index === index)!.path).map(
                ({ x }) => x,
            );
        expect(Math.min(...xs(6))).toBeLessThan(left);
        expect(Math.max(...xs(7))).toBeGreaterThan(right);
    });

    it("图的尺寸算上绕行的线和线上的字", () => {
        const all = links("ab bc ca");
        all[2].label = "不合格就退回重做";
        for (const options of [DOWN, RIGHT]) {
            const { routes, width, height } = layoutFlow(
                boxes("abc"),
                all,
                options,
            );
            const { label } = routes.find(({ back }) => back)!;
            expect(label.x + labelWidth(all[2].label) / 2).toBeLessThanOrEqual(
                width,
            );
            expect(label.y + LABEL_HEIGHT / 2).toBeLessThanOrEqual(height);
        }
    });

    it("两侧都被挡住的一步，线从层与层之间绕进来，图里给它留出空", () => {
        const all = links("ad bd cd db");
        const layout = layoutFlow(boxes("abcd"), all, DOWN);
        const { path } = layout.routes.find(({ back }) => back)!;
        for (const { x, y } of trace(path)) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(layout.width);
            expect(y).toBeLessThanOrEqual(layout.height);
        }
        expect(layout.lead).toBeGreaterThan(0);
        expect(piercing(layout, all)).toEqual([]);
    });
});

describe("挑排法", () => {
    const flow = (pairs: string, detail = "", label = ""): FlowBlock => ({
        type: "flow",
        title: "",
        note: "",
        nodes: [...new Set(pairs.replace(/ /g, ""))].map((id) => ({
            id,
            label: `第 ${id} 步要做的事`,
            detail,
            kind: "step",
            cite: null,
        })),
        edges: links(pairs).map((link) => ({ ...link, label })),
    });

    it("放得下就横排，放不下竖排，又窄又有分支时说明列在图下", () => {
        const block = flow("ab bc cd", "一句话的说明。");
        expect(planFlow(block, 1000).mode).toBe("row");
        expect(planFlow(block, 340).mode).toBe("beside");
        expect(planFlow(flow("ab ac bd cd", "说明。"), 340).mode).toBe("below");
    });

    it("节点放不下名字里的长词时就不横排，不把一个词断成两截", () => {
        const block = flow("ab bc cd de", "说明。", "阶段 1–2");
        block.nodes[2].label = "双向 Transformer";
        const need = textWidth("Transformer", 13) + 24;
        for (let width = 400; width <= 1100; width += 10)
            expect(planFlow(block, width).node).toBeGreaterThanOrEqual(need);
        expect(planFlow(block, 1100).mode).toBe("row");
    });

    it("回路和字占掉的宽度由节点匀出来，图不会比容器宽", () => {
        const block = flow("sd si dr ir rv rl vs ld li", "说明。", "再来一轮");
        for (const width of [340, 480, 640]) {
            const plan = planFlow(block, width);
            expect(drawFlow(block, plan).width).toBeLessThanOrEqual(plan.room);
        }
    });
});

describe("不合常理的输入", () => {
    it("指向自己、指向不存在的步骤和重复的连线都不会弄坏排版", () => {
        const layout = layoutFlow(boxes("ab"), links("aa ab ab ax xb"), DOWN);
        expect(layout.nodes).toHaveLength(2);
        expect(layout.routes.map(({ index }) => index)).toEqual([1, 2]);
    });

    it("首尾相接的环仍能排出先后", () => {
        const layout = layoutFlow(boxes("abc"), links("ab bc ca"), DOWN);
        expect(layout.order).toEqual(["a", "b", "c"]);
        expect(layout.routes.filter(({ back }) => back)).toHaveLength(1);
    });

    it("只有一步、没有连线时也给得出尺寸", () => {
        const { width, height } = layoutFlow(boxes("a"), [], RIGHT);
        expect([width, height]).toEqual([100, 40]);
    });
});
