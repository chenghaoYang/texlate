// 小模型的表达式：与后端共用一张表，两边认同样的写法、算出同样的数。
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../blocks/expr";

const table = JSON.parse(
    readFileSync(
        new URL(
            "../../../tests/fixtures/block_expressions.json",
            import.meta.url,
        ),
        "utf8",
    ),
) as {
    names: Record<string, number>;
    cases: [string, number | null][];
};

const evaluate = (expr: string) =>
    compile(expr, Object.keys(table.names))?.(table.names);

describe("块内表达式", () => {
    it.each(table.cases)("%s 与后端算得一样", (expr, value) => {
        const got = evaluate(expr);
        if (value === null) expect(got).toBeUndefined();
        else expect(got).toBeCloseTo(value, 9);
    });

    it("写法不对时编译就失败，不必等到求值", () => {
        expect(compile("1 +", [])).toBeUndefined();
        expect(compile("k * 2", ["n"])).toBeUndefined();
    });

    it("同一个公式换参数反复求值", () => {
        const run = compile("n^2", ["n"])!;
        expect([1, 2, 3].map((n) => run({ n }))).toEqual([1, 4, 9]);
    });
});
