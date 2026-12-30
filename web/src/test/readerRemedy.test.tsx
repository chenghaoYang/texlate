// @vitest-environment jsdom
// 没有译成时的那个按钮：另起一次翻译以后，只有还停在这一篇的人才换过去。

import { Show } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, expect, it, vi } from "vitest";
import { api, type TaskSnapshot } from "../api/client";
import Remedy from "../reader/chrome/Remedy";
import type { ReaderStore } from "../reader/state/readerStore";
import { createTaskRetry } from "../reader/state/terminalActions";
import { navigate, resetRouterForTest, route } from "../router";
import { $$ } from "./_dom";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

let dispose = () => {};
afterEach(() => {
    dispose();
    vi.restoreAllMocks();
    resetRouterForTest();
});
const settle = async () => {
    for (let i = 0; i < 10; i++) await flush();
};

const noSource = {
    task_id: "old",
    kind: "arxiv",
    arxiv_id: "2612.00001",
    status: "fault",
    error: { code: "no_latex_source", message: "" },
} as unknown as TaskSnapshot;

const htmlButton = () =>
    $$<HTMLButtonElement>("button").find((b) =>
        b.textContent!.includes("改用网页版翻译"),
    );

/** 打开失败的那一篇，点“改用网页版翻译”，答复先压着不给 */
const askForHtml = async () => {
    vi.spyOn(api, "snapshot").mockResolvedValue(noSource);
    vi.spyOn(api, "tasks").mockResolvedValue([]);
    let answer = (_: unknown) => {};
    vi.spyOn(api, "translate").mockReturnValue(
        new Promise((done) => (answer = done)) as never,
    );
    navigate({ page: "reader", taskId: noSource.task_id });
    const store = {
        task: () => noSource,
        mocked: () => false,
        retry: createTaskRetry({
            taskId: () => noSource.task_id,
            onAccepted: () => {},
        }),
    } as unknown as ReaderStore;
    // 和 App 一样按地址显示：离开阅读页，这个按钮就卸下了
    dispose = render(
        () => (
            <Show when={route().page === "reader"}>
                <Remedy store={store} class="btn-primary" />
            </Show>
        ),
        document.body,
    );
    htmlButton()!.click();
    await settle();
    return async () => {
        answer({ task_id: "new", status: "queued" });
        await settle();
    };
};

it("留在这一页等着，答复回来就换成新的那一次", async () => {
    const answer = await askForHtml();
    await answer();
    expect(route()).toMatchObject({ page: "reader", taskId: "new" });
});

it("点了又离开，答复回来时不被拉进阅读器", async () => {
    const answer = await askForHtml();
    navigate({ page: "tasks" });
    await settle();
    expect(htmlButton()).toBeUndefined();
    await answer();
    expect(route().page).toBe("tasks");
});
