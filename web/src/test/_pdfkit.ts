// 假的 PDF.js：几页文字，加上批注的登记处和每页的批注层，够标一处高亮、删掉、再打开。
// 只在 jsdom 里用。vi.mock 的工厂里用 `await import("./_pdfkit")` 取用，因此不引应用里的模块。

type Handler = (event?: unknown) => void;

export class EventBus {
    private handlers = new Map<string, Set<Handler>>();
    on(name: string, fn: Handler) {
        const all = this.handlers.get(name) ?? new Set();
        this.handlers.set(name, all.add(fn));
    }
    off(name: string, fn: Handler) {
        this.handlers.get(name)?.delete(fn);
    }
    dispatch(name: string, event?: unknown) {
        for (const fn of [...(this.handlers.get(name) ?? [])]) fn(event);
    }
}

/** 一行字，从左边 72 起笔，字号 10；没有画布可量，一个汉字按一个字号宽，其余按半个 */
export const line = (str: string, y: number, over: object = {}) => ({
    str,
    transform: [10, 0, 0, 10, 72, y],
    width: [...str].reduce((sum, c) => sum + (c > "\u2e7f" ? 10 : 5), 0),
    fontName: "body",
    ...over,
});
export type Line = ReturnType<typeof line>;

/** PDF.js 写下来的一处高亮 */
export interface Drawn {
    pageIndex: number;
    rect: number[];
    [more: string]: unknown;
}

export class Editor {
    readonly editorType = "highlight";
    readonly div = document.createElement("div");
    constructor(
        readonly id: string,
        private data: Drawn,
    ) {
        // 有这个记号的，PDF.js 随后会用自带的英文说明盖掉 aria-label
        this.div.dataset.l10nId = "pdfjs-editor-highlight-editor";
    }
    serialize = () => this.data;
    /** 刚加上时，PDF.js 会让它得到焦点，并记一步可以撤销的操作 */
    onceAdded(focus: boolean) {
        this.div.dataset.fresh = String(focus);
    }
    /** 没在批注时，PDF.js 对每一处这两样都做：Tab 不停留，点击穿过去 */
    disable() {
        this.div.tabIndex = -1;
    }
    disableEditing() {
        this.div.classList.add("disabled");
    }
}

let editors = 0;

export class Layer {
    readonly div = document.createElement("div");
    /** 这一页上现在画着的 */
    readonly drawn = new Set<Editor>();
    constructor(
        readonly pageIndex: number,
        private pdf: FakePdf,
    ) {
        this.div.className = "annotationEditorLayer nonEditing";
    }
    deserialize = async (data: Drawn) => new Editor(`ed_${++editors}`, data);
    add(editor: Editor) {
        this.drawn.add(editor);
        this.div.append(editor.div);
        editor.onceAdded(true);
        this.pdf.annotationStorage.setValue(editor.id, editor);
        this.pdf.manager.highlightColorNames!.get("#fff066");
    }
    remove(editor: Editor) {
        this.drawn.delete(editor);
        editor.div.remove();
        this.pdf.annotationStorage.remove(editor.id);
    }
    /** 像用户那样拖过一段字；`over` 可以改成手画的 */
    mark(text: string, rect: number[], over: object = {}): Editor {
        const [left, bottom, right, top] = rect;
        const editor = new Editor(`ed_${++editors}`, {
            annotationType: 9,
            pageIndex: this.pageIndex,
            rect,
            rotation: 0,
            color: new Uint8ClampedArray([255, 240, 102]),
            opacity: 1,
            thickness: 12,
            quadPoints: [left, top, right, top, left, bottom, right, bottom],
            outlines: [[left, bottom, left, top, right, top, right, bottom]],
            ...over,
        });
        if (text) editor.div.setAttribute("aria-label", text);
        this.add(editor);
        return editor;
    }
}

/** 一份几页的 PDF；`notes` 是文件里本来就有的批注 */
export class FakePdf {
    readonly numPages: number;
    /** 登记处里现在有的，下载带批注的 PDF 时写进去的就是这些 */
    readonly stored = new Map<string, unknown>();
    readonly annotationStorage = {
        setValue: (key: string, value: unknown) =>
            void this.stored.set(key, value),
        remove: (key: string) => void this.stored.delete(key),
    };
    /** 阅读器没有给颜色表时，这里是空值，加一处高亮就会报错 */
    readonly manager = {
        highlightColorNames: new Map() as Map<string, string> | null,
    };
    readonly pages: { annotationEditorLayer?: unknown }[];
    private opened = new Map<number, object>();
    constructor(
        lines: Line[][],
        private notes: object[] = [],
    ) {
        this.numPages = lines.length;
        this.pages = lines.map(() => ({}));
        this.getPage = async (n) => {
            const page = this.opened.get(n) ?? {
                view: [0, 0, 600, 800],
                getViewport: () => ({ width: 600, height: 800 }),
                getAnnotations: async () => this.notes,
                getTextContent: async () => ({
                    items: lines[n - 1],
                    styles: { body: { fontFamily: "serif" } },
                }),
                render: () => undefined,
            };
            this.opened.set(n, page);
            return page;
        };
    }
    getPage: (n: number) => Promise<object>;
    getOutline = async () => null;
    getAttachments = async () => null;
    getMetadata = async () => ({ info: {} });
    getDownloadInfo = async () => ({ length: 100 });
    saveDocument = async () => new Uint8Array(4);

    /** 滚到第 `n` 页，那一页的批注层画出来；再画一次是换了缩放 */
    show(n: number, bus: EventBus): Layer {
        const layer = new Layer(n - 1, this);
        const source = this.pages[n - 1];
        source.annotationEditorLayer = {
            annotationEditorLayer: layer,
            show: () => undefined,
        };
        bus.dispatch("annotationeditorlayerrendered", { source });
        return layer;
    }
}

/** 放在 `vi.mock("pdfjs-dist", …)` 里；打开哪一份由 `open` 按地址给出 */
export const pdfjsModule = (open: (url: string) => unknown) => ({
    AnnotationEditorType: { NONE: 0, HIGHLIGHT: 9 },
    AnnotationEditorParamsType: {},
    GlobalWorkerOptions: { workerSrc: "" },
    PDFDateString: { toDateObject: () => null },
    PDFWorker: class {
        destroy() {}
    },
    getDocument: ({ url }: { url: string }) => ({
        promise: Promise.resolve(open(url)),
        destroy: async () => undefined,
    }),
});

/** 下载过的文件名 */
export const downloads: string[] = [];

/** 放在 `vi.mock("pdfjs-dist/web/pdf_viewer.mjs", …)` 里；`opened` 收到每个阅读窗格的总线 */
export const viewerModule = (
    opened: (doc: FakePdf, bus: EventBus) => void,
) => ({
    EventBus,
    DownloadManager: class {
        downloadData(_: Uint8Array, filename: string) {
            downloads.push(filename);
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
            private on: { container: HTMLElement; eventBus: EventBus },
        ) {
            this.container = on.container;
        }
        setDocument(doc: FakePdf | null) {
            this._pages = doc?.pages ?? [];
            if (!doc) return;
            opened(doc, this.on.eventBus);
            doc.manager.highlightColorNames = null;
            this.on.eventBus.dispatch("annotationeditoruimanager", {
                uiManager: doc.manager,
            });
            queueMicrotask(() => this.on.eventBus.dispatch("pagesinit"));
        }
        update() {}
    },
});
