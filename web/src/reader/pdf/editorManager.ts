// PDF.js 的批注管理者，一份 PDF 一个，照「整个窗口就是一份 PDF」写成。放进阅读器有几处不合适：
// 对照时两份都听着整个窗口，会抢同一处选中的字，按一次 ⌘Z 两边各撤一步；批注开着时，查找框和
// 追问框里也粘贴不了。这里让每个管理者只管自己那一份，也只管高亮。

import type { Marked, MarkBar } from "./MarkBar";

interface Manager {
    highlightSelection(...how: unknown[]): void;
    registerEditorTypes(types: { _type: string }[]): void;
    addEditor(editor: Editor): void;
}

/** 一处批注第一次选中时，PDF.js 向它要一个小条，之后只管叫它出来、收起 */
interface Editor extends Marked {
    _editToolbar: MarkBar | null;
    addEditToolbar(): Promise<MarkBar>;
}

export function tameEditor(
    manager: object,
    on: {
        container: HTMLElement;
        /** 按键归不归这一份：对照时是最后点过的那一份 */
        active(): boolean;
        bar(mark: Marked): MarkBar;
    },
): void {
    const { highlightSelection, registerEditorTypes, addEditor } =
        manager as Manager;
    const nothing = { value: () => undefined };
    Object.defineProperties(manager, {
        highlightSelection: {
            value: (...how: unknown[]) => {
                const from = document.getSelection()?.anchorNode ?? null;
                if (on.container.contains(from))
                    highlightSelection.apply(manager, how);
            },
        },
        isEditorHandlingKeyboard: { get: () => !on.active() },
        // 高亮没有可复制、可粘贴的，它却一概拦下，整个窗口里都粘贴不了
        copy: nothing,
        cut: nothing,
        paste: nothing,
        // 不收拖进来的图片：贴上去的没有地方存
        registerEditorTypes: {
            value: (types: { _type: string }[]) =>
                registerEditorTypes.call(
                    manager,
                    types.filter(({ _type }) => _type === "highlight"),
                ),
        },
        // 自带的小条图标会跑到别处，说明是英文，到了页底也不翻上去，换成自己的
        addEditor: {
            value: (editor: Editor) => {
                addEditor.call(manager, editor);
                editor.addEditToolbar = async () =>
                    (editor._editToolbar ??= on.bar(editor));
            },
        },
        // 每加一处高亮，最后都要查颜色的名字；没有颜色表时查的是空值，会报错，撤销从此卡住
        highlightColorNames: { value: new Map() },
    });
}
