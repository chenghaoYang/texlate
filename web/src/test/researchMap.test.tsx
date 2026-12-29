// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { api, type LibraryPaper, type TaskSnapshot } from "../api/client";
import ResearchMap from "../library/ResearchMap";
import { createLibrary } from "../library/controller";
import { settingsStore } from "../stores/settings";
import { flush, snap } from "./_taskkit";
import { mountToBody } from "./helpers";

async function showMap(
    rows: TaskSnapshot[],
    words: Record<string, string[]> = {},
) {
    const papers: Record<string, LibraryPaper> = {};
    for (const row of rows) {
        papers[row.task_id] = {
            group_id: null,
            keywords: words[row.task_id] ?? [],
            summary: "",
            abstract: "",
            abstract_original: "",
            sections: [],
            enriched: false,
            suggestion: null,
        };
    }
    vi.spyOn(settingsStore, "loaded").mockReturnValue(true);
    vi.spyOn(api, "library").mockResolvedValue({ groups: [], papers });
    mountToBody(() => {
        const catalog = createLibrary(() => rows);
        return <ResearchMap catalog={catalog} tasks={rows} />;
    });
    await flush();
}
const buttons = (selector: string) => [
    ...document.querySelectorAll<HTMLButtonElement>(selector),
];
const nodes = () => buttons('.atlas-row[data-kind="paper"]');

afterEach(() => {
    vi.restoreAllMocks();
});

it("同义关键词只连一次，点选相关论文切换阅读目标，Esc 收起详情", async () => {
    await showMap(
        [
            snap("one", { title: "First" }),
            snap("two", { title: "Second" }),
            snap("third", { title: "Other" }),
        ],
        {
            one: ["投机解码", "推测解码"],
            two: ["推测解码"],
            third: ["视觉理解"],
        },
    );
    expect(buttons(".atlas-word button")).toHaveLength(1);
    expect(document.querySelectorAll(".atlas-link")).toHaveLength(2);
    nodes()[0].click();
    const href = () =>
        document.querySelector(".atlas-open")?.getAttribute("href");
    expect(href()).toBe("#/reader/one");
    const kin = buttons(".atlas-kin button");
    expect(kin).toHaveLength(1);
    kin[0].click();
    expect(href()).toBe("#/reader/two");
    nodes()[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(document.querySelector(".atlas-panel")).toBeNull();
});

it("单组超过一屏时可翻到最后一篇，没有关键词时不杜撰连线", async () => {
    await showMap(
        Array.from({ length: 31 }, (_, i) =>
            snap("p" + i, { title: "Paper " + i }),
        ),
    );
    expect(document.querySelectorAll(".atlas-link")).toHaveLength(0);
    expect(nodes()).toHaveLength(24);
    const more = () => buttons('.atlas-row[data-kind="more"]')[0].click();
    more();
    expect(nodes()).toHaveLength(7);
    expect(nodes().at(-1)?.textContent).toContain("Paper 30");
});
