// 压在纸面上的东西按纸取色，不看界面外观：浅色外观也能配深色的纸，反过来也一样。

import { currentPdfTheme, readerPalette } from "../../theme/palette";
import { interfaceScheme } from "../../theme/preferences";

/**
 * 这一块压在纸上时写什么属性。墨色与底色由 .on-paper 取自纸；纸与界面一深一浅时，
 * 填充、描边、强调色也换到纸那一边。
 */
export function onPaper(on: boolean) {
    const { scheme } = readerPalette(currentPdfTheme());
    return {
        classList: { "on-paper": on },
        "data-theme": on && scheme !== interfaceScheme() ? scheme : undefined,
    };
}
