import { describe, expect, it } from "vitest";
import { compose } from "../art/compose";
import { BLEED } from "../art/scene";
import { seam, seamReach } from "../explore/today/cuts";

/** 剪口的边在垂直于口子的方向上离中线最远多少 */
function farthest(upright: boolean, seed: number): number {
    const { w, h, sheets } = compose(
        { motif: "wave", hue: 255, seed },
        { width: 703, height: 534, plate: 0 },
        seam(45, upright),
    );
    const across = upright ? w : h;
    return Math.max(
        ...sheets
            .slice(1)
            .flatMap(({ solid }) => solid)
            .flatMap((path) => [...path.matchAll(/[MLQ]([-\d. ]+)/g)])
            .map(([, numbers]) =>
                Number(
                    numbers
                        .trim()
                        .split(" ")
                        .at(upright ? -2 : -1),
                ),
            )
            // 纸的外沿在画幅以外，不算剪口
            .filter((at) => at > -BLEED && at < across + BLEED)
            .map((at) => Math.abs(at - across / 2)),
    );
}

describe("两篇并排的那道口子", () => {
    it.each([true, false])(
        "怎么起伏都不越过文字让出的那一段（左右对开：%s）",
        (upright) => {
            const seeds = Array.from({ length: 200 }, (_, i) => i * 7919);
            const reach = Math.max(
                ...seeds.map((seed) => farthest(upright, seed)),
            );
            expect(reach).toBeLessThanOrEqual(seamReach(upright));
            // 也没有让得太多
            expect(reach).toBeGreaterThan(seamReach(upright) * 0.85);
        },
    );
});
