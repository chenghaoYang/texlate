// @vitest-environment jsdom
// 今日的日期：应用开着时换了时区，写出来的还是那一天。
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** 这台电脑现在在哪个时区。建格式化器时没写时区，就用当时的这一个 */
const here = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    const zone = { now: "Asia/Shanghai" };
    Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
        construct: (Real, [locale, options]: [string, object?]) =>
            new Real(locale, { timeZone: zone.now, ...options }),
    });
    return zone;
});

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ now: new Date("2026-12-30T02:00:00Z") });
});
afterEach(() => {
    vi.useRealTimers();
});

it("在哪里打开的都写成同一天", async () => {
    // 东西两头各取最远的，测试跑在哪个时区都至少有一头差得出一天
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
        vi.resetModules();
        here.now = zone;
        const { dayText, monthText } = await import("../explore/today/strings");
        expect(dayText("2026-12-01")).toBe("12月1日星期二");
        expect(monthText("2026-12-01")).toBe("2026年12月");
    }
});

it("今天是哪天，跟着这台电脑现在的时区走", async () => {
    here.now = "Asia/Shanghai";
    const { localDate } = await import("../explore/today/strings");
    expect(localDate()).toBe("2026-12-30");
    here.now = "America/Los_Angeles";
    expect(localDate()).toBe("2026-12-29");
});
