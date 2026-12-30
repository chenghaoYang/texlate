// 读样式表：一条规则声明了什么，变量怎样一层层传下去。不实现层叠，谁盖过谁由调用处给出。

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { split } from "./_color";

export type Declared = Readonly<Record<string, string>>;

const plain = (text: string) => text.trim().replace(/\s+/g, " ");

/** 去掉 @media 这类只在某种条件下才算数的 */
function unconditional(css: string): string {
    let kept = "";
    let depth = 0;
    let skipping = false;
    for (const char of css) {
        if (!depth && char === "@") skipping = true;
        if (!skipping) kept += char;
        depth += char === "{" ? 1 : char === "}" ? -1 : 0;
        if (!depth && /[;}]/.test(char)) skipping = false;
    }
    return kept;
}

/** 打开一个样式表，照选择器取它声明的内容；样式表里没有的选择器会报错 */
export function sheet(path: string): (selector: string) => Declared {
    const css = unconditional(
        readFileSync(resolve(process.cwd(), "src", path), "utf8").replace(
            /\/\*[\s\S]*?\*\//g,
            "",
        ),
    );
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
        ([, selectors, body]) => ({
            selectors: split(plain(selectors), ","),
            body: Object.fromEntries(
                split(body, ";").map((line) => {
                    const at = line.indexOf(":");
                    return [line.slice(0, at), plain(line.slice(at + 1))];
                }),
            ),
        }),
    );
    return (selector) => {
        const found = rules.filter((rule) => rule.selectors.includes(selector));
        if (!found.length) throw new Error(`${path} 里没有 ${selector}`);
        return Object.assign({}, ...found.map((rule) => rule.body));
    };
}

/** 把 var() 换成值；有一个取不到又没有后备，整个值就作废 */
export function fill(value: string, scope: Declared): string | undefined {
    const at = value.search(/\bvar\(/);
    if (at < 0) return value === "initial" ? undefined : value;
    let end = at + 4;
    for (let depth = 1; depth; end++)
        depth += value[end] === "(" ? 1 : value[end] === ")" ? -1 : 0;
    const inner = value.slice(at + 4, end - 1);
    const comma = inner.indexOf(",");
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const used =
        scope[name] ??
        (comma < 0 ? undefined : fill(inner.slice(comma + 1).trim(), scope));
    return used === undefined
        ? undefined
        : fill(value.slice(0, at) + used + value.slice(end), scope);
}

/** 一个元素上各变量的值：自己写的盖过继承来的，里面引用的就地换成值 */
export function inherit(own: Declared, from: Declared = {}): Declared {
    const scope = { ...from, ...own };
    const values: Record<string, string> = { ...from };
    for (const name of Object.keys(own).filter((key) => key.startsWith("--"))) {
        const value = fill(own[name], scope);
        if (value === undefined) delete values[name];
        else values[name] = value;
    }
    return values;
}
