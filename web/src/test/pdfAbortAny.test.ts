// PDF.js 撤监听用的合成信号。WebKit 会提前收走它自带的那种，只能在真的 WebKit 里看到；
// 这里管的是换上的写法和标准一致。

import { expect, it } from "vitest";
import "../reader/pdf/abortAny";

it("任何一个来源中止就中止，原因照搬，之后不再理会别的来源", () => {
    const [one, two] = [new AbortController(), new AbortController()];
    const both = AbortSignal.any([one.signal, two.signal]);
    expect(both.aborted).toBe(false);
    two.abort("关掉了");
    one.abort("晚了一步");
    expect([both.aborted, both.reason]).toEqual([true, "关掉了"]);
});

it("来源已经中止的，合出来就是中止的", () => {
    const both = AbortSignal.any([
        new AbortController().signal,
        AbortSignal.abort("早就关了"),
    ]);
    expect([both.aborted, both.reason]).toEqual([true, "早就关了"]);
});

it("用它挂的监听，中止之后撤得下来", () => {
    const from = new AbortController();
    const page = new EventTarget();
    let heard = 0;
    page.addEventListener("paste", () => (heard += 1), {
        signal: AbortSignal.any([from.signal, new AbortController().signal]),
    });
    page.dispatchEvent(new Event("paste"));
    from.abort();
    page.dispatchEvent(new Event("paste"));
    expect(heard).toBe(1);
});
