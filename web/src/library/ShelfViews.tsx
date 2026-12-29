// 论文库的显示方式：列表、封面和研究地图。选择保存在本机，进出阅读器不丢。
import { createSignal, For } from "solid-js";
import { currentLang } from "../i18n";
import type { LibraryController } from "./controller";

type ShelfView = "list" | "covers" | "map";

const KEY = "texlate-library-view";
const VIEWS: ShelfView[] = ["list", "covers", "map"];
const GLYPH: Record<ShelfView, string> = {
    list: "M2.6 3h2.9v3.9H2.6zM2.6 9.1h2.9V13H2.6zM8.2 5h5.3M8.2 11h5.3",
    covers: "M2.7 2.8h4.2v6.1H2.7zM9.1 2.8h4.2v6.1H9.1zM2.7 12.3h4.2M9.1 12.3h4.2",
    map: "M2.2 5.2a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0M10.6 3.8a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0M8.4 11.8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0M5.8 4.9l4.8-.8M5.3 6.5l3.6 4M11.7 5.2l-1 4.8",
};
const LABEL: Record<"zh" | "en", Record<ShelfView, [string, string]>> = {
    zh: {
        list: ["列表", "论文列表"],
        covers: ["封面", "论文封面"],
        map: ["地图", "研究地图"],
    },
    en: {
        list: ["List", "Paper list"],
        covers: ["Covers", "Paper covers"],
        map: ["Map", "Research map"],
    },
};

function savedView(): ShelfView {
    try {
        const saved = localStorage.getItem(KEY) as ShelfView;
        return VIEWS.includes(saved) ? saved : "list";
    } catch {
        return "list";
    }
}

const [view, setView] = createSignal<ShelfView>(savedView());
export { view };

/** 回到本机保存的偏好，没有保存过则为列表。 */
export function restoreView(): void {
    setView(savedView());
}

function choose(next: ShelfView): void {
    setView(next);
    try {
        localStorage.setItem(KEY, next);
    } catch {
        // 存储不可用时，选择只在本次会话生效。
    }
}

/** 研究组色号：论文、标题和侧栏共用，顺序与侧栏一致。 */
export function tintOf(
    catalog: LibraryController | undefined,
    groupId: string | null | undefined,
): number | undefined {
    if (!catalog || !groupId) return undefined;
    const at = catalog.groups().findIndex((group) => group.id === groupId);
    return at < 0 ? undefined : at % 6;
}

export function ViewSwitch() {
    const label = (id: ShelfView) =>
        LABEL[currentLang() === "zh" ? "zh" : "en"][id];
    return (
        <div
            class="view-switch"
            role="group"
            aria-label={currentLang() === "zh" ? "显示方式" : "View"}
            style={{ "--at": VIEWS.indexOf(view()) }}
        >
            <For each={VIEWS}>
                {(id) => (
                    <button
                        type="button"
                        title={label(id)[1]}
                        aria-pressed={view() === id}
                        onClick={() => choose(id)}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            width="16"
                            height="16"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.3"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                        >
                            <path d={GLYPH[id]} />
                        </svg>
                        <span>{label(id)[0]}</span>
                    </button>
                )}
            </For>
        </div>
    );
}
