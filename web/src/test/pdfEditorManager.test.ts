// @vitest-environment jsdom
// 对照时两份 PDF 各有一个批注管理者，都听着整个窗口：各管各的，也不妨碍别处。
// 选中一处批注时，出来的是我们自己的小条。

import { afterEach, expect, it, vi } from "vitest";
import { tameEditor } from "../reader/pdf/editorManager";

/** 照 PDF.js 的样子：按键、选中文字、粘贴都从整个窗口听来 */
function open(name: string, active: () => boolean) {
    const container = document.createElement("div");
    container.textContent = name;
    document.body.append(container);
    const marked = vi.fn();
    const undone = vi.fn();
    const manager = {
        isEditorHandlingKeyboard: false,
        types: [] as string[],
        highlightSelection(how: string) {
            marked(how);
            document.getSelection()!.empty();
        },
        registerEditorTypes(types: { _type: string }[]) {
            this.types = types.map((each) => each._type);
        },
        paste: (e: Event) => e.preventDefault(),
        added: [] as object[],
        addEditor(editor: object) {
            this.added.push(editor);
        },
        keydown() {
            if (!this.isEditorHandlingKeyboard) undone();
        },
    };
    const bar = vi.fn((mark: object) => ({
        mark,
        show: vi.fn(),
        hide: vi.fn(),
        remove: vi.fn(),
    }));
    tameEditor(manager, { container, active, bar });
    return { container, manager, marked, undone, bar };
}
const choose = (el: Element) => document.getSelection()!.selectAllChildren(el);

afterEach(() => {
    document.body.innerHTML = "";
});

it("选中的字在哪一份里，就由哪一份标，另一份不去取消选中", () => {
    const [en, zh] = [open("原文", () => false), open("译文", () => true)];
    for (const [on, off] of [
        [en, zh],
        [zh, en],
    ]) {
        choose(on.container);
        off.manager.highlightSelection("drag");
        on.manager.highlightSelection("drag");
        expect(on.marked).toHaveBeenLastCalledWith("drag");
        expect(on.marked).toHaveBeenCalledTimes(1);
    }
});

it("按一次 ⌘Z，只有正在用的那一份撤一步", () => {
    let side = "zh";
    const en = open("原文", () => side === "en");
    const zh = open("译文", () => side === "zh");
    const press = () => [en, zh].forEach(({ manager }) => manager.keydown());
    press();
    expect([en.undone, zh.undone].map((f) => f.mock.calls.length)).toEqual([
        0, 1,
    ]);
    side = "en";
    press();
    expect([en.undone, zh.undone].map((f) => f.mock.calls.length)).toEqual([
        1, 1,
    ]);
});

it("批注开着时，别处照样能粘贴；拖进来的图片不贴到 PDF 上", () => {
    const { manager } = open("译文", () => true);
    const paste = new Event("paste", { cancelable: true });
    manager.paste(paste);
    expect(paste.defaultPrevented).toBe(false);
    manager.registerEditorTypes([
        { _type: "stamp" },
        { _type: "highlight" },
        { _type: "ink" },
    ]);
    expect(manager.types).toEqual(["highlight"]);
});

it("加进来的批注，选中时用我们的小条，同一处只做一个", async () => {
    const { manager, bar } = open("译文", () => true);
    const own = vi.fn();
    const editor = {
        pageIndex: 3,
        serialize: () => null,
        _editToolbar: null as object | null,
        addEditToolbar: own as () => Promise<object>,
    };
    manager.addEditor(editor);
    expect(manager.added).toEqual([editor]);
    expect(bar).not.toHaveBeenCalled();
    const first = await editor.addEditToolbar();
    // PDF.js 之后从这里取它，来收起、拿掉
    expect(editor._editToolbar).toBe(first);
    expect(await editor.addEditToolbar()).toBe(first);
    expect(bar).toHaveBeenCalledTimes(1);
    expect(bar).toHaveBeenCalledWith(editor);
    expect(own).not.toHaveBeenCalled();
});
