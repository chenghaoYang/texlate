// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { api, type DiscoverCategory } from "../api/client";
import TopicPicker, { setSelectedTopics } from "../discover/TopicPicker";
import { t } from "../i18n";

const catalog: DiscoverCategory[] = [
    {
        label: "computer-science",
        value: "Computer Science",
        subcategories: [
            {
                label: "computer-vision-and-pattern-recognition",
                value: "cs.CV",
            },
            { label: "computation-and-language", value: "cs.CL" },
        ],
        custom_categories: [
            {
                label: "vision-language-models",
                value: "vision-language-models",
            },
        ],
    },
];

afterEach(() => {
    vi.restoreAllMocks();
    setSelectedTopics([]);
    localStorage.clear();
});

it("按缩写搜索，选中多个方向并固定常用方向，取消不覆盖上次选择", () => {
    const onPick = vi.fn((keys: string[]) => {
        setSelectedTopics(keys);
    });
    const dispose = render(
        () => (
            <TopicPicker
                categories={catalog}
                onPick={onPick}
                personalized={false}
                canPersonalize={false}
                failed={false}
                onPersonal={vi.fn()}
                retry={vi.fn()}
            />
        ),
        document.body,
    );
    const btn = (q: string) => document.querySelector<HTMLButtonElement>(q)!;
    const find = (term: string) => {
        const input = document.querySelector<HTMLInputElement>(
            ".topic-search input",
        )!;
        input.value = term;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    try {
        btn(".topics-open").click();
        find("llm");
        expect(document.querySelectorAll(".topic-option")).toHaveLength(1);
        btn(".topic-option input").click();
        find("cs.CV");
        btn(".topic-option input").click();
        btn(".topic-option .icon-action").click();
        btn(".topics-modal .btn-primary").click();
        expect(onPick).toHaveBeenCalledWith(["cs.CL", "cs.CV"]);
        expect(
            JSON.parse(localStorage.getItem("texlate.followed-topics")!),
        ).toEqual(["cs.CV"]);
        btn(".topics-open").click();
        btn(".topics-modal .btn-ghost").click();
        btn(`.topics-modal button[aria-label="${t.workspace.cancel}"]`).click();
        expect(onPick).toHaveBeenCalledTimes(1);
    } finally {
        dispose();
    }
});

it("榜单向上游请求所选主题的并集，不附带本地分组或阅读历史", async () => {
    const fake = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response('{"papers":[]}', {
            headers: { "Content-Type": "application/json" },
        }),
    );
    await api.discoverFeed({
        page: 2,
        topics: ["cs.AI", "agent-based-systems"],
    });
    const url = new URL(String(fake.mock.calls[0][0]), "http://localhost");
    expect(url.searchParams.getAll("topic")).toEqual([
        "cs.AI",
        "agent-based-systems",
    ]);
    expect(url.searchParams.get("page")).toBe("2");
    expect([...url.searchParams.keys()]).toEqual([
        "compact",
        "topic",
        "topic",
        "page",
    ]);
});
