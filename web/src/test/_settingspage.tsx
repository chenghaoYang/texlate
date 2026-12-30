// 在 jsdom 里打开设置页的某一类。假接口由各测试文件自己替换，因为 vi.mock 必须写在
// 测试文件里；这里给出一份现成的设置与服务近况，以及用户会做的那些动作。
import { vi, type Mock } from "vitest";
import Settings from "../pages/Settings";
import { navigate, route } from "../router";
import type { Section } from "../settings/items";
import { toast } from "../stores/toastStore";
import { clearUndo } from "../stores/undo";
import { resetHomeMocks } from "./_homekit";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

export { flush };

// jsdom 不做布局，滚动只留下能调用的壳
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.scrollTo ??= () => {};

export const SAVED = {
    target_lang: "zh-CN",
    concurrency: 3,
    engine: "auto",
    context_guidance: true,
    explore_agent: "claude",
    explore_daily: false,
};
export const LOCAL = {
    ok: true,
    version: "1.0",
    commit: "abc",
    started_at: "2026-01-01T00:00:00Z",
    data_dir: "/Users/me/.texlate",
    compilers: { babeldoc: true, "hjfy-pdflatex": true, xelatex: false },
    agents: ["claude", "codex"],
};

/** 每条测试之前调用：服务就在本机，设置能读能存，别的都还空着 */
export function serveSettings(mocks: Record<string, Mock>): void {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    toast.clear();
    clearUndo();
    resetHomeMocks(mocks);
    mocks.health.mockResolvedValue(LOCAL);
    mocks.getSettings.mockImplementation(async () => ({ ...SAVED }));
    mocks.putSettings.mockImplementation(async (patch: object) => ({
        ...SAVED,
        ...patch,
    }));
    mocks.channelRuntime?.mockResolvedValue({ models: [] });
    mocks.agentTrials?.mockResolvedValue({ trials: {} });
    mocks.glossary?.mockResolvedValue({ terms: [] });
}

export const q = <T extends Element = HTMLElement>(css: string) =>
    document.querySelector<T>(css);
export const all = <T extends Element = HTMLElement>(css: string) => [
    ...document.querySelectorAll<T>(css),
];
/** 某一项设置所在的行或组 */
export const row = (id: string) => q(`[data-setting="${id}"]`)!;
export const toggle = (id: string) =>
    row(id).querySelector<HTMLInputElement>("input[role=switch]")!;
/** 按看得见的字或读屏听到的名字找按钮 */
export function button(name: string): HTMLButtonElement {
    const found = all<HTMLButtonElement>("button").find(
        (el) =>
            el.textContent === name || el.getAttribute("aria-label") === name,
    );
    if (!found) throw new Error(`没有叫「${name}」的按钮`);
    return found;
}
/** 正在做这个按钮的事：不能再点，但没有停用，焦点还停得住 */
export const waiting = (el: HTMLButtonElement): boolean =>
    !el.disabled && el.getAttribute("aria-disabled") === "true";
export const lastToast = () => toast.toasts().at(-1);

/** 翻到某一类，等那一类画出来 */
export async function turnTo(section: Section): Promise<void> {
    navigate({ page: "settings", section });
    await vi.waitFor(() => {
        if (JSON.stringify(route()).includes(section)) return;
        throw new Error(`还没有翻到 ${section}`);
    });
    await flush();
    await flush();
}
export async function open(section: Section): Promise<void> {
    await turnTo(section);
    mountToBody(() => <Settings />);
    await flush();
    await flush();
}

/** 打字；离开输入框才算改完 */
export const type = (input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
};
export const fill = (input: HTMLInputElement, text: string) => {
    type(input, text);
    input.dispatchEvent(new Event("change", { bubbles: true }));
};
export const choose = (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
};
export const press = (el: Element, key: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
