// @vitest-environment jsdom
// Batch 1 — Track 2A: PDF 运行时性能与内存生命周期回归测试
//   5. pdfSession: getDownloadInfo 延后至 ensureDownloadInfo 按需获取并缓存
//   6. pdfCards: 使用 PDF.js annotationlayerrendered 事件而非全局 MutationObserver
//   7. pdfDestIndex: pageObjCache LRU 上限 12 页；needSeq: false 跳过 getTextContent，后续 needSeq: true 不重复拉 annots

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { render } from "solid-js/web";

const mockEventBusState = vi.hoisted(() => {
    const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    const makeBus = () => ({
        handlers,
        on(name: string, fn: (...args: unknown[]) => void) {
            let s = handlers.get(name);
            if (!s) {
                s = new Set();
                handlers.set(name, s);
            }
            s.add(fn);
        },
        off(name: string, fn: (...args: unknown[]) => void) {
            handlers.get(name)?.delete(fn);
        },
        dispatch(name: string, payload?: unknown) {
            for (const fn of [...(handlers.get(name) ?? [])]) fn(payload);
        },
    });
    return {
        handlers,
        makeBus,
        fakeDoc: null as Record<string, unknown> | null,
    };
});

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({
    default: "/mock-worker.js",
}));

vi.mock("pdfjs-dist", () => ({
    AnnotationEditorType: { NONE: 0 },
    GlobalWorkerOptions: { workerSrc: "" },
    PDFDateString: { toDateObject: () => null },
    RenderingCancelledException: Error,
    getDocument: () => ({
        promise: Promise.resolve(mockEventBusState.fakeDoc),
        destroy: () => Promise.resolve(),
    }),
}));

vi.mock("pdfjs-dist/web/pdf_viewer.mjs", () => ({
    DownloadManager: class {
        openOrDownloadData() {}
        downloadData() {}
    },
    EventBus: class {
        private b = mockEventBusState.makeBus();
        on(name: string, fn: (...args: unknown[]) => void) {
            this.b.on(name, fn);
        }
        off(name: string, fn: (...args: unknown[]) => void) {
            this.b.off(name, fn);
        }
        dispatch(name: string, payload?: unknown) {
            this.b.dispatch(name, payload);
        }
    },
    PDFFindController: class {
        setDocument() {}
    },
    PDFLinkService: class {
        setViewer() {}
        setDocument() {}
        goToDestination() {}
    },
    PDFViewer: class {
        container: HTMLElement;
        _pages: unknown[] = [];
        currentScale = 1;
        currentScaleValue = "page-width";
        currentPageNumber = 1;
        constructor(
            private opts: {
                container: HTMLElement;
                eventBus: { dispatch(name: string): void };
            },
        ) {
            this.container = opts.container;
        }
        setDocument(doc: unknown) {
            if (doc)
                queueMicrotask(() => this.opts.eventBus.dispatch("pagesinit"));
        }
        update() {}
    },
}));

import { createPdfSession } from "../reader/pdf/pdfSession";
import { createPdfDestIndex } from "../reader/pdf/pdfDestIndex";
import { usePdfCards } from "../reader/pdf/pdfCards";
import { MCID_BASE } from "../reader/pdf/pdfSeq";
import type { PdfDocLike } from "../reader/cite/citations";
import PdfPane from "../reader/panes/PdfPane";

afterEach(() => {
    document.body.innerHTML = "";
    mockEventBusState.handlers.clear();
    mockEventBusState.fakeDoc = null;
    vi.restoreAllMocks();
});

describe("Track 2A: pdfSession 懒加载 downloadInfo", () => {
    it("getDownloadInfo 仅在 ensureDownloadInfo 时触发并缓存", async () => {
        const getDownloadInfo = vi.fn().mockResolvedValue({ length: 4242 });
        mockEventBusState.fakeDoc = {
            numPages: 3,
            annotationStorage: null,
            getOutline: () => Promise.resolve(null),
            getAttachments: () => Promise.resolve(null),
            getMetadata: () => Promise.resolve({ info: { Title: "Test" } }),
            getDownloadInfo,
            getPage: () =>
                Promise.resolve({
                    getViewport: () => ({ width: 595, height: 842 }),
                    render: () => undefined,
                }),
            saveDocument: () => Promise.resolve(new Uint8Array()),
        };

        const container = document.createElement("div");
        const viewerEl = document.createElement("div");
        document.body.appendChild(container);
        container.appendChild(viewerEl);

        const ready = vi.fn();
        const session = createPdfSession({
            url: "/api/test.pdf",
            container,
            viewerEl,
            onReady: ready,
            scaleValue: "125%",
        });
        await Promise.resolve();
        expect(ready).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(session.loaded()).toBe(true));
        expect(session.viewer.currentScale).toBe(1.25);
        session.eventBus.dispatch("pagesinit", {});
        expect(ready).toHaveBeenCalledTimes(1);

        // 打开 PDF 时绝不急切拉取 getDownloadInfo
        await Promise.resolve();
        await Promise.resolve();
        expect(getDownloadInfo).not.toHaveBeenCalled();
        expect(session.meta().filesize).toBeUndefined();

        // 按需获取并缓存
        const size1 = await session.ensureDownloadInfo();
        const size2 = await session.ensureDownloadInfo();
        expect(size1).toBe(4242);
        expect(size2).toBe(4242);
        expect(session.meta().filesize).toBe(4242);
        expect(getDownloadInfo).toHaveBeenCalledTimes(1);

        session.dispose();
    });
});

describe("pdfSession: 跳转之后停在目标处", () => {
    it("PDF.js 让目标页的文字层得到焦点时，页面不跟着滚", () => {
        const session = createRoot(() =>
            createPdfSession({
                url: "/api/x.pdf",
                container: document.createElement("div"),
                viewerEl: document.createElement("div"),
            }),
        );
        const layer = document.body.appendChild(document.createElement("div"));
        layer.tabIndex = 0;
        const focus = vi.spyOn(HTMLElement.prototype, "focus");
        session.eventBus.dispatch("pagerender", {
            source: { textLayer: { div: layer } },
            pageNumber: 2,
        });
        layer.focus();
        expect(document.activeElement).toBe(layer);
        expect(focus).toHaveBeenCalledWith({ preventScroll: true });
        session.dispose();
    });
});

describe("Track 2A: pdfCards 使用 annotationlayerrendered 替代全局 MutationObserver", () => {
    it("挂载时扫描既有链接注解，后续按事件标注并在清理时解绑", () => {
        const container = document.createElement("div");
        const existingPage = document.createElement("div");
        existingPage.innerHTML = `<section class="linkAnnotation"><a href="#cite.alpha">1</a></section>`;
        container.appendChild(existingPage);
        document.body.appendChild(container);

        const bus = mockEventBusState.makeBus();
        const destNames = new Set<string>();
        let dispose!: () => void;
        createRoot((d) => {
            dispose = d;
            usePdfCards({
                session: () =>
                    ({
                        loaded: () => true,
                        eventBus: bus,
                        viewer: { container },
                    }) as unknown as ReturnType<typeof createPdfSession>,
                paneEl: () => container,
                pdfDoc: () => null,
                destIndex: {
                    destNames,
                    destSites: new Map(),
                    destPos: new Map(),
                    destPoint: new Map(),
                    seqPageMap: new Map(),
                    scanWindow: () => {},
                    scanPage: async () => {},
                    resolveDest: async () => null,
                    ensureAllPages: async () => {},
                    ensureAllDestPoints: async () => {},
                    hitTlxsAt: () => null,
                    tlxsRectsOf: () => [],
                    hasTlxsOnPage: () => false,
                    tlxsIdsOnPage: () => [],
                    ensureTlxsPage: async () => {},
                    abort: () => {},
                },
                pageDiv: () => undefined,
                citeIndex: () => undefined,
                citeMeta: () => undefined,
                destAtPoint: () => null,
            });
        });

        // 挂载前已存在的链接被立即标注
        expect(destNames.has("cite.alpha")).toBe(true);
        expect(
            existingPage.querySelector("a")?.hasAttribute("aria-label"),
        ).toBe(true);

        // 仅插入 textLayer span（不派发 annotationlayerrendered）不应触发任何扫描
        const page2 = document.createElement("div");
        page2.innerHTML = `<section class="linkAnnotation"><a href="#cite.beta">2</a></section>`;
        container.appendChild(page2);
        expect(destNames.has("cite.beta")).toBe(false);

        // 派发 PDF.js 原生 annotationlayerrendered → 立即标注
        bus.dispatch("annotationlayerrendered", {
            pageNumber: 2,
            source: { div: page2 },
        });
        expect(destNames.has("cite.beta")).toBe(true);
        expect(page2.querySelector("a")?.hasAttribute("aria-label")).toBe(true);

        // cleanup 注销事件监听
        dispose();
        const page3 = document.createElement("div");
        page3.innerHTML = `<section class="linkAnnotation"><a href="#cite.gamma">3</a></section>`;
        container.appendChild(page3);
        bus.dispatch("annotationlayerrendered", {
            pageNumber: 3,
            source: { div: page3 },
        });
        expect(destNames.has("cite.gamma")).toBe(false);
    });
});

describe("Track 2A: pdfDestIndex LRU(12) 与 needSeq 懒扫", () => {
    it("pageObjCache 上限 12 且按 LRU 淘汰（命中页保活，最久未用页淘汰）", async () => {
        const getPageCalls: number[] = [];
        const doc = {
            getPage: async (n: number) => {
                getPageCalls.push(n);
                return {
                    view: [0, 0, 600, 800],
                    getViewport: () => ({ width: 600, height: 800 }),
                    getAnnotations: async () => [],
                    getTextContent: async () => ({ items: [] }),
                };
            },
            getDestination: async (name: string) => [
                { num: Number(name), gen: 0 },
                { name: "FitH" },
                400,
            ],
            getPageIndex: async (ref: { num: number }) => ref.num - 1,
        } as unknown as PdfDocLike;

        const idx = createPdfDestIndex({
            pdfDoc: () => doc,
            numPages: () => 20,
            currentPage: () => 1,
        });

        // 填满 1..12
        for (let p = 1; p <= 12; p++) await idx.resolveDest(String(p));
        expect(getPageCalls).toHaveLength(12);

        // 命中第 1 页（经由 scanPage 走 getCachedPage）将其提升为 MRU
        await idx.scanPage(1, { needSeq: false });
        expect(getPageCalls).toHaveLength(12);

        // 载入第 13 页 → 淘汰最久未用的第 2 页（第 1 页保留）
        await idx.resolveDest("13");
        expect(getPageCalls).toHaveLength(13);

        // 访问第 1 页仍命中缓存；访问第 2 页重新调用 doc.getPage(2)
        await idx.scanPage(1, { needSeq: true });
        expect(getPageCalls).toHaveLength(13);

        await idx.scanPage(2, { needSeq: false });
        expect(getPageCalls).toHaveLength(14);
        expect(getPageCalls.at(-1)).toBe(2);
    });

    it("ensureAllPages({ needSeq: false }) 跳过 getTextContent，后续 needSeq: true 补扫 seq 且不重复写 destSites", async () => {
        const annotCalls = new Map<number, number>();
        const textCalls = new Map<number, number>();
        const id = `p0_mc${MCID_BASE + 9}`;
        const doc = {
            getPage: async (n: number) => ({
                view: [0, 0, 600, 800],
                getViewport: () => ({ width: 600, height: 800 }),
                getAnnotations: async () => {
                    annotCalls.set(n, (annotCalls.get(n) ?? 0) + 1);
                    return [{ dest: "cite.x", rect: [10, 700, 40, 720] }];
                },
                getTextContent: async () => {
                    textCalls.set(n, (textCalls.get(n) ?? 0) + 1);
                    return {
                        items:
                            n === 2
                                ? [
                                      {
                                          type: "beginMarkedContentProps",
                                          tag: "TLXC",
                                          id,
                                      },
                                      { type: "endMarkedContent" },
                                  ]
                                : [],
                    };
                },
            }),
            getDestination: async () => null,
            getPageIndex: async () => 0,
        } as unknown as PdfDocLike;

        const idx = createPdfDestIndex({
            pdfDoc: () => doc,
            numPages: () => 2,
            currentPage: () => 1,
        });

        await idx.ensureAllPages({ needSeq: false });
        expect(idx.destSites.get("cite.x")?.length).toBe(2);
        expect(textCalls.size).toBe(0);
        expect(idx.seqPageMap.get(9)).toBeUndefined();

        await idx.ensureAllPages({ needSeq: true });
        expect(textCalls.get(1)).toBe(1);
        expect(textCalls.get(2)).toBe(1);
        expect(idx.seqPageMap.get(9)?.page).toBe(2);
        // 绝不重复拉取 annotations 或重复写入 destSites
        expect(annotCalls.get(1)).toBe(1);
        expect(annotCalls.get(2)).toBe(1);
        expect(idx.destSites.get("cite.x")?.length).toBe(2);
    });
});

describe("PdfPane: ResizeObserver 相对缩放宽度重算", () => {
    it("宽度变化时防抖重算 page-width；0→>0 立即重算；忽略 width===0；不覆盖固定数值缩放", async () => {
        const origRO = globalThis.ResizeObserver;
        const roCallbacks: Array<() => void> = [];
        class MockRO {
            private cb: () => void;
            constructor(cb: ResizeObserverCallback) {
                this.cb = () => cb([], this as unknown as ResizeObserver);
                roCallbacks.push(this.cb);
            }
            observe() {}
            unobserve() {}
            disconnect() {
                const i = roCallbacks.indexOf(this.cb);
                if (i >= 0) roCallbacks.splice(i, 1);
            }
        }
        vi.stubGlobal("ResizeObserver", MockRO);

        mockEventBusState.fakeDoc = {
            numPages: 3,
            annotationStorage: null,
            getOutline: () => Promise.resolve(null),
            getAttachments: () => Promise.resolve(null),
            getMetadata: () => Promise.resolve({ info: {} }),
            getDownloadInfo: () => Promise.resolve({ length: 100 }),
            getPage: () =>
                Promise.resolve({
                    view: [0, 0, 600, 800],
                    getViewport: () => ({ width: 600, height: 800 }),
                    getAnnotations: async () => [],
                    getTextContent: async () => ({ items: [] }),
                    render: () => undefined,
                }),
            saveDocument: () => Promise.resolve(new Uint8Array()),
        };

        let width = 800;
        const origClientWidth = Object.getOwnPropertyDescriptor(
            HTMLElement.prototype,
            "clientWidth",
        );
        Object.defineProperty(HTMLElement.prototype, "clientWidth", {
            configurable: true,
            get() {
                return width;
            },
        });

        const [scaleVal, setScaleVal] = createSignal<string>("page-width");
        let dispose: (() => void) | undefined;
        try {
            let readyHandle:
                | { session: ReturnType<typeof createPdfSession> | null }
                | undefined;
            dispose = render(
                () =>
                    PdfPane({
                        side: "original",
                        url: "/api/resize.pdf",
                        get scaleValue() {
                            return scaleVal();
                        },
                        onReady: (h) => {
                            readyHandle = h;
                        },
                    }),
                document.body,
            );
            await vi.waitFor(() =>
                expect(readyHandle?.session?.loaded()).toBe(true),
            );
            vi.useFakeTimers();
            const viewer = readyHandle!.session!.viewer as unknown as {
                currentScaleValue: string;
            };
            const scaleWrites: string[] = [];
            let cur = viewer.currentScaleValue;
            Object.defineProperty(viewer, "currentScaleValue", {
                configurable: true,
                get: () => cur,
                set: (v: string) => {
                    cur = v;
                    scaleWrites.push(v);
                },
            });

            const fireResize = (w: number) => {
                width = w;
                for (const cb of [...roCallbacks]) cb();
            };

            // 1. 宽度变化 800 → 640：防抖 80ms 后重算 page-width
            fireResize(640);
            expect(scaleWrites).toEqual([]);
            vi.advanceTimersByTime(80);
            expect(scaleWrites).toEqual(["page-width"]);

            // 2. 隐藏 width===0：忽略，不触发重算
            fireResize(0);
            vi.advanceTimersByTime(100);
            expect(scaleWrites).toEqual(["page-width"]);

            // 3. 0 → 720 从隐藏切可见：立即重算，无需等 80ms
            fireResize(720);
            expect(scaleWrites).toEqual(["page-width", "page-width"]);

            // 4. 固定数值缩放 "1.25"：宽度变化不覆盖
            setScaleVal("1.25");
            fireResize(900);
            vi.advanceTimersByTime(100);
            expect(scaleWrites).toEqual(["page-width", "page-width"]);

            // 5. 切回 "page-fit"：恢复自适应重算
            setScaleVal("page-fit");
            fireResize(1024);
            vi.advanceTimersByTime(80);
            expect(scaleWrites).toEqual([
                "page-width",
                "page-width",
                "page-fit",
            ]);

            // 6. wasHidden 切可见时立即失效几何缓存，后续读取不拿旧 offsetTop
            const handle = readyHandle as unknown as {
                pages(): { page: number; top: number; height: number }[];
            };
            const p1Div = document.createElement("div");
            let p1Top = 10;
            Object.defineProperty(p1Div, "offsetTop", {
                configurable: true,
                get: () => p1Top,
            });
            Object.defineProperty(p1Div, "offsetHeight", {
                configurable: true,
                get: () => 800,
            });
            (
                readyHandle!.session!.viewer as unknown as {
                    _pages: { div: HTMLElement }[];
                }
            )._pages = [{ div: p1Div }];
            expect(handle.pages()[0]?.top).toBe(10);
            fireResize(0);
            p1Top = 42;
            fireResize(720);
            expect(handle.pages()[0]?.top).toBe(42);
        } finally {
            dispose?.();
            vi.useRealTimers();
            if (origClientWidth) {
                Object.defineProperty(
                    HTMLElement.prototype,
                    "clientWidth",
                    origClientWidth,
                );
            }
            globalThis.ResizeObserver = origRO;
        }
    });
});

describe("Track 1: pdfSession 隐藏态缩放守卫", () => {
    it("容器 clientWidth <= 0 时跳过相对适配缩放，但不拦截数值缩放", async () => {
        mockEventBusState.fakeDoc = {
            numPages: 2,
            annotationStorage: null,
            getOutline: () => Promise.resolve(null),
            getAttachments: () => Promise.resolve(null),
            getMetadata: () => Promise.resolve({ info: {} }),
            getDownloadInfo: () => Promise.resolve({ length: 100 }),
            getPage: () =>
                Promise.resolve({
                    getViewport: () => ({ width: 595, height: 842 }),
                    render: () => undefined,
                }),
            saveDocument: () => Promise.resolve(new Uint8Array()),
        };

        const container = document.createElement("div");
        const viewerEl = document.createElement("div");
        let w = 0;
        Object.defineProperty(container, "clientWidth", {
            configurable: true,
            get: () => w,
        });
        document.body.appendChild(container);
        container.appendChild(viewerEl);

        const session = createPdfSession({
            url: "/api/hidden.pdf",
            container,
            viewerEl,
            scaleValue: "page-width",
        });
        await vi.waitFor(() => expect(session.loaded()).toBe(true));

        const viewer = session.viewer as unknown as {
            currentScaleValue: string;
            currentScale: number;
        };
        const writes: string[] = [];
        let sv = viewer.currentScaleValue;
        Object.defineProperty(viewer, "currentScaleValue", {
            configurable: true,
            get: () => sv,
            set: (v: string) => {
                sv = v;
                writes.push(v);
            },
        });

        // 隐藏态：pagesinit 与相对缩放均被守卫跳过
        session.eventBus.dispatch("pagesinit", {});
        session.setScaleValue("page-width");
        session.setScaleValue("page-fit");
        session.setScaleValue("auto");
        expect(writes).toEqual([]);

        // 数值缩放不受隐藏态拦截
        session.setScaleValue("1.25");
        session.setScale(1.5);
        expect(writes).toEqual(["1.25"]);
        expect(viewer.currentScale).toBe(1.5);

        // 容器可见后相对缩放恢复生效
        w = 720;
        session.setScaleValue("page-width");
        expect(writes).toEqual(["1.25", "page-width"]);

        session.dispose();
    });
});
