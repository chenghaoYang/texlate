// @vitest-environment jsdom
// 参考文献面板：密钥填错时留着输入框，说明原因，改对了接着往下走。

import { render } from "solid-js/web";
import { afterEach, expect, it, vi } from "vitest";
import { ApiError, type ByokHeaders } from "../api/client";
import RefsPanel from "../reader/cards/RefsPanel";
import { createCiteTranslate } from "../reader/cite/citeTranslate";
import { toast } from "../stores/toastStore";
import { $$, choose, text, type } from "./_dom";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

let dispose = () => {};
afterEach(() => {
    dispose();
    toast.clear();
});

const KEY = "input[type=password]";
const field = () => $$<HTMLInputElement>(KEY)[0];

it("密钥填错时，输入框和填的字都留着，并说明原因；改对了就收起", async () => {
    const tried: (string | undefined)[] = [];
    const ct = createCiteTranslate({
        postTranslate: async (_id: string, _body, byok?: ByokHeaders) => {
            tried.push(byok?.apiKey);
            if (byok?.apiKey !== "right")
                throw new ApiError(401, "密钥无效", "auth_required");
            return { task_id: "t_new", status: "queued" } as never;
        },
        listTasks: async () => [],
        track: () => {},
    });
    dispose = render(
        () => (
            <RefsPanel
                entries={[
                    {
                        key: "k",
                        order: 1,
                        label: "[1]",
                        text: "A paper",
                        arxivId: "2612.00001",
                    },
                ]}
                ct={ct}
                onClose={() => {}}
            />
        ),
        document.body,
    );
    await choose("翻译全部");
    await choose("翻译 1 篇");
    expect($$("[role=alert]")).toHaveLength(0);

    await type(KEY, "wrong");
    await choose("用此 Key 继续");
    await vi.waitFor(() =>
        expect(text($$("[role=alert]")[0])).toContain("没有通过"),
    );
    expect(field().value).toBe("wrong");

    await type(KEY, "right");
    expect($$("[role=alert]")).toHaveLength(0);
    await choose("用此 Key 继续");
    await vi.waitFor(() => expect(field()).toBeUndefined());
    expect(tried).toEqual([undefined, "wrong", "right"]);
});
