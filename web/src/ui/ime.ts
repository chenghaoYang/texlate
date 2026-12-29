/** 输入法正在组字。WebKit 用 Esc、回车结束组字时 isComposing 已经是 false，只剩 229 能认 */
export const composing = (e: KeyboardEvent): boolean =>
    e.isComposing || e.keyCode === 229;
