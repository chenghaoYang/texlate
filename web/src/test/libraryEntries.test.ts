// 同一篇的几个译本收成一项：打开它时用哪个，搜哪种写法都找得到。
import { expect, it } from "vitest";
import type { TaskSnapshot } from "../api/client";
import { entriesOf, leading } from "../library/entries";
import { hasWords, searchWords, taskText } from "../library";
import { snap } from "./_taskkit";

const at = (created_at: number, over: Partial<TaskSnapshot> = {}) =>
    snap(`t${created_at}`, {
        arxiv_id: "2612.41057",
        readable: true,
        created_at,
        ...over,
    });

const lead = (...editions: TaskSnapshot[]) => leading(editions).created_at;

it("读过的译本里用最近读的那个，哪怕没译全、版本也旧", () => {
    expect(
        lead(
            at(400, { arxiv_id: "2612.41057v10" }),
            at(50, {
                arxiv_id: "2612.41057v1",
                status: "partial",
                last_read_at: 100,
            }),
            at(10, { status: "partial", last_read_at: 200 }),
        ),
    ).toBe(10);
});

it("都没读过时，译全了的优先于只译成一部分的", () => {
    expect(
        lead(
            at(999, { arxiv_id: "2612.41057v99", status: "partial" }),
            at(100),
        ),
    ).toBe(100);
});

it("都译全了就用版本最高的，同一版取译得最晚的", () => {
    const v = (n: number, created_at: number) =>
        at(created_at, { arxiv_id: `2612.41057v${n}` });
    expect(lead(v(1, 300), v(2, 200))).toBe(200);
    expect(lead(v(2, 200), v(10, 150))).toBe(150);
    expect(lead(v(10, 150), v(10, 400), v(2, 500))).toBe(400);
});

it("没写版本的译本只比时间，先后顺序不影响结果", () => {
    const plain = at(300);
    const v1 = at(400, { arxiv_id: "2612.41057v1" });
    const v2 = at(200, { arxiv_id: "2612.41057v2" });
    expect(lead(at(100), at(300, { arxiv_id: "2612.41057v1" }))).toBe(300);
    expect(lead(plain, at(100, { arxiv_id: "2612.41057v9" }))).toBe(300);
    for (const order of [
        [plain, v1, v2],
        [v2, v1, plain],
        [v1, plain, v2],
    ])
        expect(lead(...order)).toBe(200);
});

it("能读的译本收成一项，正在译和没译成的各自留一项", () => {
    const entries = entriesOf(
        [
            at(1, { arxiv_id: "2612.41057v1" }),
            at(2, { arxiv_id: "arXiv:2612.41057v2" }),
            at(3, { status: "translating", readable: false }),
            at(4, { status: "fault", readable: false }),
            at(5, { arxiv_id: "2612.41058" }),
        ],
        () => undefined,
    );
    expect(entries.map(({ editions }) => editions.length)).toEqual([
        2, 1, 1, 1,
    ]);
    expect(entries[0]).toMatchObject({
        id: "t1",
        task: { task_id: "t2" },
    });
});

const finds = (query: string, arxiv_id: string) =>
    hasWords(taskText(snap("x", { arxiv_id })), searchWords(query));

it.each([
    ["https://arxiv.org/pdf/2612.41057v3.pdf#page=2", "2612.41057v2"],
    ["alphaxiv.org/overview/2612.41057", "2612.41057v2"],
    ["huggingface.co/papers/2612.41057", "2612.41057"],
    ["arXiv:2612.41057v1", "2612.41057"],
    ["2612.41057V2", "2612.41057v2"],
    ["math/0309136", "math.GT/0309136"],
    ["https://arxiv.org/abs/math.GT/0309136v2", "math/0309136"],
    // 还没打完
    ["2612.410", "2612.41057v2"],
    ["arxiv: 2612.4", "2612.41057v2"],
    ["https://arxiv.org/abs/2612.4", "2612.41057v2"],
])("搜 %s 找得到存成 %s 的那篇", (query, stored) => {
    expect(finds(query, stored)).toBe(true);
});

it("带着版本号样子的普通词照原样搜", () => {
    expect(searchWords("GPT-v4 report.pdf")).toEqual(["gpt-v4", "report"]);
    expect(searchWords("C#")).toEqual(["c#"]);
    expect(searchWords("推测解码 v2")).toEqual(["推测解码", "v2"]);
});
