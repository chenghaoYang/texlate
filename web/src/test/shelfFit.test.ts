import { describe, expect, it } from "vitest";
import { fitShelf } from "../ui/shelfFit";

const fit = (count: number, width = 1128, rows = 3) =>
    fitShelf({ count, least: 340 }, width, rows, 20);

describe("书架的行与列", () => {
    it("放得下时行数刚好够，条目铺满一行宽", () => {
        expect(fit(3)).toEqual({ rows: 1, columns: 3 });
        expect(fit(5)).toEqual({ rows: 2, columns: 3 });
        expect(fit(7)).toEqual({ rows: 3, columns: 3 });
    });

    it("不留空着的列", () => {
        expect(fit(4)).toEqual({ rows: 2, columns: 2 });
        expect(fit(2)).toEqual({ rows: 1, columns: 2 });
    });

    it("只有一条时不拉成横贯整页", () => {
        expect(fit(1)).toEqual({ rows: 1, columns: 2 });
    });

    it("放不下时叠满行数，其余横滑", () => {
        expect(fit(12)).toEqual({ rows: 3, columns: 3 });
        expect(fit(5, 700, 2)).toEqual({ rows: 2, columns: 2 });
    });

    it("比一条还窄时单列", () => {
        expect(fit(4, 300)).toEqual({ rows: 3, columns: 1 });
    });
});
