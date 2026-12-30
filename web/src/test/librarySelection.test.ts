// 选中状态机与网格方向键：用户在封面墙上会做的组合动作。
import { describe, expect, it } from "vitest";
import { rowsOf, walk, type Walk } from "../library/gridNav";
import {
    extendTo,
    leave,
    NOTHING,
    pickAll,
    pickBoxed,
    pickOne,
    release,
    settle,
    toggle,
    toggleCursor,
    type Selection,
} from "../library/selection";

const order = ["a", "b", "c", "d", "e", "f", "g"];
const picked = (now: Selection) => [...now.picked].sort().join("");

describe("选中", () => {
    it("⇧ 单击从起点选到那一项，改主意时按新的终点重新算", () => {
        let now = extendTo(pickOne("c"), "e", order);
        expect(picked(now)).toBe("cde");
        now = extendTo(now, "a", order);
        expect(picked(now)).toBe("abc");
        expect(now.anchor).toBe("c");
    });

    it("⌘ 单击另起一段后再 ⇧ 扩选，先前那一段还在", () => {
        let now = extendTo(pickOne("a"), "b", order);
        now = extendTo(toggle(now, "e"), "g", order);
        expect(picked(now)).toBe("abefg");
        // 收短第二段不影响第一段
        expect(picked(extendTo(now, "f", order))).toBe("abef");
    });

    it("X 逐项勾选时光标不动，取消勾选也一样", () => {
        let now = toggleCursor(release(pickOne("b")));
        expect([picked(now), now.cursor]).toEqual(["b", "b"]);
        now = toggleCursor(now);
        expect([picked(now), now.cursor]).toEqual(["", "b"]);
    });

    it("Esc 取消选中后当前项还在；点空白处连当前项也没有，只记着位置", () => {
        const three = extendTo(pickOne("b"), "d", order);
        let now = release(three);
        expect([picked(now), now.cursor]).toEqual(["", "d"]);
        now = leave(three);
        expect([picked(now), now.cursor, now.anchor]).toEqual([
            "",
            undefined,
            "d",
        ]);
    });

    it("按住 ⇧ 框选是在原有选中上追加", () => {
        const now = pickBoxed(["d", "e"], new Set(["a"]));
        expect(picked(now)).toBe("ade");
        expect(picked(pickBoxed(["d"], new Set()))).toBe("d");
    });

    it("筛选变化后，看不见的不再算选中", () => {
        const now = pickAll(NOTHING, order);
        expect(picked(settle(now, order, ["b", "f"]))).toBe("bf");
    });

    it("删掉选中的几篇后，光标落到后面一篇，后面没有再取前一篇", () => {
        const now = extendTo(pickOne("c"), "d", order);
        const next = settle(now, order, ["a", "b", "e", "f", "g"]);
        expect([picked(next), next.cursor]).toEqual(["", "e"]);
        const last = settle(pickOne("g"), order, order.slice(0, 6));
        expect(last.cursor).toBe("f");
    });
});

describe("网格里的方向键", () => {
    // 三列七项：末行只有一项
    const rows = rowsOf([7], 3);
    const go = (from: Walk, ...keys: string[]) =>
        keys.reduce((at, key) => walk(at, `Arrow${key}`, rows), from);
    const at = (index: number): Walk => ({ index, column: index % 3 });

    it("左右按阅读顺序跨行，到头就停住", () => {
        expect(go(at(2), "Right").index).toBe(3);
        expect(go(at(3), "Left").index).toBe(2);
        expect(go(at(0), "Left").index).toBe(0);
        expect(go(at(6), "Right").index).toBe(6);
    });

    it("往下走进短的末行再回来，仍在原来的列", () => {
        expect(go(at(5), "Down").index).toBe(6);
        expect(go(at(5), "Down", "Up").index).toBe(5);
        expect(go(at(6), "Down").index).toBe(6);
    });

    it("还没有光标时，任何方向键都从第一项开始", () => {
        expect(go({ index: -1, column: 0 }, "Down").index).toBe(0);
        expect(walk(at(1), "End", rows).index).toBe(6);
    });

    it("分段显示时每段另起一行，上下键照样按列走到下一段", () => {
        // 甲组四篇、乙组三篇：第二行只有一项，第三行从乙组开始
        const grouped = rowsOf([4, 3], 3);
        expect(grouped).toEqual([3, 1, 3]);
        const down = (from: Walk) => walk(from, "ArrowDown", grouped);
        expect(down(at(2)).index).toBe(3);
        expect(down(down(at(2))).index).toBe(6);
        expect(walk(at(3), "ArrowRight", grouped)).toEqual({
            index: 4,
            column: 0,
        });
    });
});
