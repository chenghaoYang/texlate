// 直接拼 DOM 的小工具。一篇论文有几万个节点，都是排好就不再变的，不走响应式。

type Child = Node | string | null | undefined;

/** 建一个元素；空的子节点略过，类名为空就不写 */
export function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    name = "",
    ...children: Child[]
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (name) node.className = name;
    for (const child of children) if (child) node.append(child);
    return node;
}

/** 选择器里引号与反斜杠要转义；标签与文献键里什么字符都可能有 */
export const quoted = (text: string): string =>
    `"${text.replace(/["\\]/g, "\\$&")}"`;

/** 版面自己写的名称，两种语言各一份：「摘要」「参考文献」 */
export function bothNames<T extends keyof HTMLElementTagNameMap>(
    tag: T,
    name: string,
    text: Record<"zh" | "en", string>,
): HTMLElementTagNameMap[T] {
    const box = el(tag, `${name} read-pair`.trim());
    for (const lang of ["zh", "en"] as const) {
        const span = el("span", "", text[lang]);
        span.lang = lang;
        box.append(span);
    }
    return box;
}
