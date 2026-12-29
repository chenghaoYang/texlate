// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { morph } from "../motion/transition";

type Update = () => Promise<void>;

afterEach(() => {
    Reflect.deleteProperty(document, "startViewTransition");
});

describe("视图过渡", () => {
    it("被打断时不报错，界面已更新，名字都还回去", async () => {
        const stray = vi.fn();
        process.on("unhandledRejection", stray);
        const abort = new DOMException("Skipped", "AbortError");
        Object.assign(document, {
            startViewTransition: (update: Update) => ({
                ready: Promise.reject(abort),
                finished: update().then(() => Promise.reject(abort)),
            }),
        });
        const cover = document.createElement("div");
        const update = vi.fn();
        await morph(update, { cover }, () => ({ cover }));
        await new Promise((done) => setTimeout(done));
        expect(update).toHaveBeenCalledOnce();
        expect(cover.style.getPropertyValue("view-transition-name")).toBe("");
        expect(stray).not.toHaveBeenCalled();
        process.off("unhandledRejection", stray);
    });
});
