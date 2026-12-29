// @vitest-environment jsdom
// 正在翻译的那一页：跟着进度走，翻到别处就停住；PDF 直译没有逐段译文时画灰条。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { api, type Proof } from "../api/client";
import { taskStore } from "../stores/tasks";
import {
    $$,
    choose,
    openTranslate,
    press,
    settle,
    snap,
    text,
} from "./_translatepage";

const ID = "t_00000000000000d1";
const RUNNING = snap(ID, {
    arxiv_id: "2501.15001",
    title: "Known",
    status: "translating",
    counters: { done: 1, total: 9 },
});
const track = () => $$(".home-strip-track")[0];
const strip = () => text($$(".home-strip p")[0]);
const lines = () =>
    [...track().querySelectorAll<HTMLElement>("i > i")].map(
        (el) => el.style.transform,
    );

const proof = (pages: number[], page: number): Proof => ({
    title: "已知的论文",
    fill: 1,
    page,
    pages,
    parts: [
        {
            kind: "para",
            number: "",
            text: { seq: page, en: [`Page ${page}`], zh: [`第 ${page} 页`] },
        },
    ],
    sections: [
        { page: 1, title: "引言" },
        { page: 3, title: "实验" },
    ],
});

async function watching(pages: number[], at: number) {
    const server = await openTranslate({ tasks: [RUNNING] });
    const asked = vi
        .spyOn(api, "proof")
        .mockImplementation((_id, page) =>
            Promise.resolve(proof(pages, page ?? at)),
        );
    $$(".home-row-open")[0].click();
    await vi.waitFor(() => expect($$(".home-strip")).toHaveLength(1));
    return { server, asked };
}

describe("正在翻译的那一页", () => {
    it("写着第几页、属于哪一章，每页的线填到译好的比例", async () => {
        await watching([1, 0.5, 0, 0], 1);
        expect(strip()).toContain("引言2 / 4");
        expect(lines()).toEqual([
            "scaleY(1)",
            "scaleY(0.5)",
            "scaleY(0)",
            "scaleY(0)",
        ]);
        expect(
            track().ariaValueNow ?? track().getAttribute("aria-valuenow"),
        ).toBe("2");
    });

    it("译到下一页时自己跟过去；翻到别处就停住，直到说跟回去", async () => {
        const { server, asked } = await watching([1, 0.5, 0, 0], 1);
        const move = async (done: number, at: number) => {
            asked.mockImplementation((_id, page) =>
                Promise.resolve(proof([1, 1, 0.3, 0], page ?? at)),
            );
            await server.tell(ID, { counters: { done, total: 9 } });
        };
        await move(4, 2);
        await vi.waitFor(() => expect(strip()).toContain("3 / 4"), 3000);

        track().focus();
        press("Home");
        await settle();
        // 第一页在各章之前
        expect(strip()).toContain("题目与摘要1 / 4");
        await move(5, 2);
        await new Promise((next) => setTimeout(next, 1100));
        await settle();
        expect(strip()).toContain("1 / 4");
        await choose("跟着进度");
        expect(strip()).toContain("3 / 4");
    });

    it("左右键逐页翻，到头就停", async () => {
        const { asked } = await watching([1, 1, 0], 2);
        track().focus();
        press("ArrowRight");
        press("ArrowLeft");
        await settle();
        expect(strip()).toContain("2 / 3");
        press("End");
        press("ArrowRight");
        await settle();
        expect(strip()).toContain("3 / 3");
        expect(asked.mock.lastCall).toEqual([ID, 2]);
    });

    it("完成的消息先到、首页图后到，中间这一页先留着", async () => {
        const { server } = await watching([1, 1, 0.9], 2);
        const done = { ...RUNNING, status: "done" as const };
        Object.assign(server.row(ID), done, { published_rev: 1 });
        taskStore.upsert(done);
        expect($$(".home-strip")).toHaveLength(1);
        await settle();
        expect($$(".home-strip")).toHaveLength(0);
        expect($$(".home-leaf img")[0].getAttribute("src")).toContain(
            `/api/task/${ID}/cover?rev=1&side=en`,
        );
    });

    it("没有逐段译文可看时，右边按进度一行行印出来", async () => {
        await openTranslate({
            tasks: [{ ...RUNNING, kind: "upload_pdf", progress: 50 }],
        });
        $$(".home-row-open")[0].click();
        await settle();
        expect($$(".home-strip")).toHaveLength(0);
        const inked = $$(".home-leaf")
            .at(-1)!
            .querySelectorAll<HTMLElement>(".home-lines i > i");
        const widths = [...inked].map((el) => el.style.transform);
        expect(widths[0]).toBe("scaleX(1)");
        expect(widths.at(-1)).toBe("scaleX(0)");
    });
});
