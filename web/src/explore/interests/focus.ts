/** 焦点环现在亮着没有：用键盘时亮，用鼠标时不亮 */
export const ringing = (): boolean =>
    !!document.activeElement?.matches(":focus-visible");

/** 把焦点放过去。鼠标点出来的不亮环，方向键一样能用 */
export function focusOn(el: HTMLElement | undefined, ring: boolean): void {
    // TypeScript 的 DOM 类型里还没有 focusVisible
    const options: FocusOptions & { focusVisible?: boolean } = {
        focusVisible: ring,
    };
    el?.focus(options);
}
