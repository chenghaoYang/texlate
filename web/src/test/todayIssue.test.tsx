// @vitest-environment jsdom
// 今日页看的是哪一期：往期与网址、跨过零点、断了连接、没存上，以及写坏的一则。
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type MockInstance,
} from "vitest";
import { api } from "../api/client";
import { hrefOf, navigate, parseHash } from "../router";
import { settingsStore } from "../stores/settings";
import { canUndo, undo } from "../stores/undo";
import {
    $,
    button,
    edition,
    idle,
    mountToday,
    Press,
    running,
    story,
    texts,
    toasts,
} from "./_todaykit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const TODAY = "2026-12-30";
const PAST = "2026-12-28";
/** 那一天的一期，三则故事的名字里带着日子 */
const dated = (date: string, built_at: number) =>
    edition(built_at, `${date}的一期`, {
        date,
        stories: ["甲", "乙", "丙"].map((name) =>
            story(`${date.slice(-2)}${name}`),
        ),
    });

let press: Press;
let today: MockInstance<typeof api.today>;
const tick = (ms = 20) => vi.advanceTimersByTimeAsync(ms);
const open = async (hash?: string) => {
    mountToday(hash);
    await tick();
};
const click = async (name: string) => {
    button(name)!.click();
    await tick();
};
/** 从「往期」菜单里选一天 */
const visit = async (day: string) => {
    await click("往期");
    await click(day);
};
const title = () => texts("h1.ui-page-title, .ui-page-title")[0];
const first = () => texts(".story h2")[0];

beforeEach(() => {
    press = new Press();
    press.file(dated(TODAY, 30));
    press.file(dated(PAST, 28));
    today = vi
        .spyOn(api, "today")
        .mockImplementation((date) => Promise.resolve(press.state(date)));
    vi.spyOn(api, "buildToday").mockImplementation(() =>
        Promise.resolve(press.state()),
    );
    vi.useFakeTimers({ now: new Date(`${TODAY}T10:00:00`) });
});

describe("往期", () => {
    it("读到了才换上，网址里写着日期，回到今天就没有了", async () => {
        await open();
        await visit("12月28日星期一");
        expect(title()).toContain("往期");
        expect(first()).toBe("问题28甲");
        expect(location.hash).toBe(`#/discover?date=${PAST}`);
        await click("回到今天");
        expect(title()).toContain("今日");
        expect(first()).toBe("问题30甲");
        expect(location.hash).toBe("#/discover");
    });

    it("打开其中的论文再返回，还在那一期那一则", async () => {
        await open();
        await visit("12月28日星期一");
        await click("打开故事：问题28乙");
        const hash = location.hash;
        navigate({ page: "reader", taskId: "x" });
        await tick();
        expect($(".today")).toBeUndefined();
        navigate(hash);
        await tick();
        expect(title()).toContain("往期");
        expect($("#story-title")?.textContent).toContain("问题28乙");
        expect(toasts()).toEqual([]);
    });

    it("今天的故事过了零点再回来，也还找得到", async () => {
        await open();
        await click("打开故事：问题30丙");
        const hash = location.hash;
        navigate({ page: "reader", taskId: "x" });
        press.file(dated("2026-12-31", 31));
        navigate(hash);
        await tick();
        expect($("#story-title")?.textContent).toContain("问题30丙");
        expect(toasts()).toEqual([]);
    });

    it("没读到就留在今天这一期，说明原因，网址也改回来", async () => {
        await open();
        today.mockRejectedValueOnce(new Error("连接断了"));
        await visit("12月28日星期一");
        expect(title()).toContain("今日");
        expect(first()).toBe("问题30甲");
        expect(toasts()).toEqual(["连接断了"]);
        expect(location.hash).toBe("#/discover");
        // 接口好了再点一次就能看
        await visit("12月28日星期一");
        expect(first()).toBe("问题28甲");
    });

    it("那天的一期已经不在了，照实说，也能再点别的", async () => {
        await open("#/discover?date=2026-01-01");
        expect(toasts()).toEqual(["那天的一期已经不在了"]);
        expect(first()).toBe("问题30甲");
        expect(location.hash).toBe("#/discover");
        await visit("12月28日星期一");
        expect(first()).toBe("问题28甲");
    });

    it("点了一期又点回正在看的，晚到的那一期不换掉页面", async () => {
        await open();
        let arrive!: () => void;
        today.mockImplementationOnce(
            (date) =>
                new Promise((resolve) => {
                    arrive = () => resolve(press.state(date));
                }),
        );
        await visit("12月28日星期一");
        await visit("12月30日星期三");
        arrive();
        await tick();
        expect(first()).toBe("问题30甲");
        expect(title()).toContain("今日");
    });

    it("点了正在看的那一期，之后写好的新一期仍然等人点", async () => {
        await open();
        await visit("12月30日星期三");
        press.file({ ...dated(TODAY, 31), stories: [story("后来的")] });
        await tick(11 * 60_000);
        window.dispatchEvent(new Event("focus"));
        await tick();
        expect(first()).toBe("问题30甲");
        await click("新一期写好了");
        expect(first()).toBe("问题后来的");
    });

    it("看着往期重新编排，换上的是今天的一期", async () => {
        await open();
        await visit("12月28日星期一");
        press.file(dated(TODAY, 31));
        await click("重新编排");
        await click("按论文库重新编排");
        expect(title()).toContain("今日");
        expect(first()).toBe("问题30甲");
        expect(location.hash).toBe("#/discover");
    });

    it("今天这一期没写成、或还在写，看往期时都不提", async () => {
        press.job = { ...idle, status: "error", error: "额度用完了" };
        await open();
        expect($(".today-notice")?.textContent).toContain("额度用完了");
        await visit("12月28日星期一");
        expect($(".today-notice")).toBeUndefined();
        press.job = running;
        await click("回到今天");
        expect($(".today-job")).toBeDefined();
        await visit("12月28日星期一");
        expect($(".today-job")).toBeUndefined();
    });

    it("看过往期，今天看过的还算看过", async () => {
        const left = () => texts(".today-end h2")[0];
        await open();
        await click("打开故事：问题30甲");
        await click("返回今日");
        await tick(1000);
        expect(left()).toBe("还有2则没看");
        await visit("12月28日星期一");
        expect(left()).toBe("还有3则没看");
        await click("打开故事：问题28甲");
        await click("返回这一期");
        await tick(1000);
        await click("回到今天");
        expect(left()).toBe("还有2则没看");
    });

    it("在往期里点“请本机助手撰写”，先回到今天", async () => {
        await open();
        await click("先不用");
        await visit("12月28日星期一");
        await click("重新编排");
        await click("请本机助手撰写…");
        expect(title()).toContain("今日");
        expect($(".story-invite")).toBeDefined();
    });
});

describe("新的一天", () => {
    it("窗口一直开着，过了零点自己去要新的一期，写好了等人点", async () => {
        await open();
        press.file(dated("2026-12-31", 31));
        await tick(15 * 3600_000);
        expect(title()).toContain("12月30日星期三");
        await click("新一期写好了");
        expect(title()).toContain("12月31日星期四");
    });

    it("窗口藏着时不要，露出来再要", async () => {
        const hidden = vi
            .spyOn(document, "hidden", "get")
            .mockReturnValue(true);
        await open();
        const before = today.mock.calls.length;
        await tick(22 * 3600_000);
        expect(today.mock.calls).toHaveLength(before);
        hidden.mockReturnValue(false);
        window.dispatchEvent(new Event("focus"));
        await tick();
        expect(today.mock.calls.length).toBeGreaterThan(before);
    });
});

describe("连接", () => {
    it("编排途中断了一次，自己接上，写好后进度收起", async () => {
        press.job = running;
        await open();
        expect($(".today-job")).toBeDefined();
        today.mockRejectedValueOnce(new Error("断了"));
        await tick(1100);
        press.job = idle;
        await tick(5000);
        expect($(".today-job")).toBeUndefined();
        await click("重新编排");
        expect(button("按论文库重新编排")!.disabled).toBe(false);
    });

    it("断网时只说现在没有联网，不说这一期只用了论文库", async () => {
        await open();
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        window.dispatchEvent(new Event("offline"));
        expect(texts(".today-notice")).toEqual([
            "现在没有联网，暂时查不到新论文。",
        ]);
    });
});

describe("每天撰写没存上时", () => {
    it("停不下来就不说已经停了", async () => {
        press.consent = true;
        vi.spyOn(settingsStore, "save").mockRejectedValue(
            new Error("设置没存上"),
        );
        await open();
        await click("重新编排");
        await click("每天由Claude Code撰写");
        expect(toasts()).toEqual(["设置没存上"]);
    });

    it("停下以后撤销，只恢复约定，不当场再写一期", async () => {
        press.consent = true;
        const save = vi.spyOn(settingsStore, "save").mockResolvedValue({});
        await open();
        await click("重新编排");
        await click("每天由Claude Code撰写");
        expect(toasts()).toEqual(["已停止每天撰写"]);
        undo();
        await tick();
        expect(save.mock.calls).toEqual([
            [{ explore_daily: false }],
            [{ explore_daily: true }],
        ]);
        expect(api.buildToday).not.toHaveBeenCalled();
    });

    it("还没存完就按撤销，撤的就是它", async () => {
        const save = vi.spyOn(settingsStore, "save").mockResolvedValue({});
        let stored!: () => void;
        vi.mocked(api.buildToday).mockReturnValue(
            new Promise((done) => (stored = () => done(press.state()))),
        );
        await open();
        await click("每天写一期");
        undo();
        expect(save).not.toHaveBeenCalled();
        stored();
        await tick();
        expect(save).toHaveBeenCalledWith({ explore_daily: false });
        expect(canUndo()).toBe(false);
    });

    it("没答应下来就不说会每天写", async () => {
        vi.mocked(api.buildToday).mockRejectedValue(new Error("尚未就绪"));
        await open();
        await click("每天写一期");
        expect(toasts()).toEqual(["尚未就绪"]);
        expect($(".story-invite")).toBeDefined();
    });

    it("答应了才说，撤销时停下", async () => {
        const save = vi.spyOn(settingsStore, "save").mockResolvedValue({});
        await open();
        press.consent = true;
        await click("每天写一期");
        expect(toasts()).toEqual(["Claude Code会每天写一期"]);
        expect($(".story-invite")).toBeUndefined();
        undo();
        await tick();
        expect(save).toHaveBeenCalledWith({ explore_daily: false });
    });
});

describe("有一则写坏了", () => {
    /** 连正文都没有，画不出来 */
    const broken = story("坏", { format: "thread", blocks: null as never });

    it("只少那一则，其余照常，也不算在没看的里面", async () => {
        const complain = vi.spyOn(console, "error").mockReturnValue();
        press.file(edition(31, "", { stories: [story("一"), broken] }));
        await open();
        expect(texts(".story:not(.story-invite) h2")).toEqual(["问题一"]);
        expect(texts(".today-end h2")).toEqual(["还有1则没看"]);
        expect(complain).toHaveBeenCalled();
    });

    it("网址指着它时回到今日", async () => {
        vi.spyOn(console, "error").mockReturnValue();
        press.file(edition(31, "", { stories: [story("一"), broken] }));
        await open(`#/discover?date=${TODAY}&story=坏`);
        expect($("#story-title")).toBeUndefined();
        expect($("main.today")?.inert).toBe(false);
        expect(location.hash).toBe("#/discover");
    });
});

it("网址里的日期与故事来回一致，不像日期的不认", () => {
    const at = { page: "discover", date: PAST, story: "封面 & 一" } as const;
    expect(parseHash(hrefOf(at))).toEqual(at);
    expect(parseHash("#/discover?date=昨天")).toEqual({ page: "discover" });
});
