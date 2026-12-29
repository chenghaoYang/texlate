// 小模型的表达式：与后端 explore/expression.evaluate 同一语法、同一结果。
// 四则、^ 与 **、括号、参数名，以及七个函数；不用 eval。

type Env = Readonly<Record<string, number>>;
type Node = (env: Env) => number;

/** 任一步算不出来就是 NaN，并一路传到结果 */
const FAIL = NaN;

/** 幂与 exp 溢出时后端会报错；加减乘溢出成无穷，留到最后一步再判 */
const exact = (value: number) => (Number.isFinite(value) ? value : FAIL);

const power = (base: number, exponent: number) =>
    Number.isNaN(base) || Number.isNaN(exponent)
        ? FAIL
        : exact(base ** exponent);

const one = (run: (x: number) => number) => (args: number[]) =>
    args.length === 1 ? exact(run(args[0])) : FAIL;

const many =
    (run: (...xs: number[]) => number) =>
    (args: number[]): number =>
        args.length > 1 ? run(...args) : FAIL;

const CALLS: Record<string, (args: number[]) => number> = {
    exp: one(Math.exp),
    log: (args) =>
        args.length === 2
            ? exact(Math.log(args[0]) / Math.log(args[1]))
            : one(Math.log)(args),
    log2: one(Math.log2),
    sqrt: one(Math.sqrt),
    min: many(Math.min),
    max: many(Math.max),
    abs: (args) => (args.length === 1 ? Math.abs(args[0]) : FAIL),
};

/** 数字写法照 Python：5. 与 .5 都行，1_000 可以，01 不行 */
const TOKEN =
    /\s*(?:((?:(?!0[\d_]*[1-9][\d_]*(?![\d_.e]))\d+(?:_\d+)*(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:e[+-]?\d+)?)|([A-Za-z_]\w*)|(\*\*|[-+*/^(),]))/iy;

function tokens(source: string): string[] | undefined {
    const list: string[] = [];
    const text = source.trim();
    let at = 0;
    while (at < text.length) {
        TOKEN.lastIndex = at;
        const found = TOKEN.exec(text);
        if (!found) return undefined;
        list.push(found[1] ?? found[2] ?? found[3]);
        at = TOKEN.lastIndex;
        // 「2x」这类省略乘号的写法后端不认
        if (found[1] && /\w/.test(text[at] ?? "")) return undefined;
    }
    return list;
}

/** 编译一次、反复求值。写法不对时返回空；求值算不出来时结果为空。 */
export function compile(
    source: string,
    names: readonly string[],
): ((env: Env) => number | undefined) | undefined {
    const list = tokens(source);
    if (!list?.length) return undefined;
    let at = 0;
    let broken = false;
    const known = new Set(names);
    const eat = (token: string) => list[at] === token && ++at > 0;
    const bad = (): Node => {
        broken = true;
        return () => FAIL;
    };

    const sum = (): Node => {
        let left = product();
        while (list[at] === "+" || list[at] === "-") {
            const sign = list[at++] === "+" ? 1 : -1;
            const [a, b] = [left, product()];
            left = (env) => a(env) + sign * b(env);
        }
        return left;
    };
    const product = (): Node => {
        let left = signed();
        while (list[at] === "*" || list[at] === "/") {
            const divide = list[at++] === "/";
            const [a, b] = [left, signed()];
            left = divide
                ? (env) => {
                      const under = b(env);
                      return under === 0 ? FAIL : a(env) / under;
                  }
                : (env) => a(env) * b(env);
        }
        return left;
    };
    // 负号比乘方松：-2^2 是 -4；指数上可以直接带负号：2^-1
    const signed = (): Node => {
        if (eat("-")) {
            const value = signed();
            return (env) => -value(env);
        }
        return eat("+") ? signed() : raised();
    };
    const raised = (): Node => {
        const base = atom();
        if (!eat("^") && !eat("**")) return base;
        const exponent = signed();
        return (env) => power(base(env), exponent(env));
    };
    const atom = (): Node => {
        const token = list[at++];
        if (token === undefined) return bad();
        if (token === "(") {
            const inner = sum();
            return eat(")") ? inner : bad();
        }
        if (/^[\d.]/.test(token)) {
            const value = Number(token.replaceAll("_", ""));
            return () => value;
        }
        if (!/^[A-Za-z_]/.test(token)) return bad();
        if (!eat("("))
            return known.has(token) ? (env) => env[token] ?? FAIL : bad();
        const args: Node[] = [];
        while (list[at] !== ")" && at < list.length) {
            args.push(sum());
            if (!eat(",")) break;
        }
        const call = Object.hasOwn(CALLS, token) ? CALLS[token] : undefined;
        if (!eat(")") || !args.length || !call) return bad();
        return (env) => call(args.map((arg) => arg(env)));
    };

    const root = sum();
    if (broken || at !== list.length) return undefined;
    return (env) => {
        const value = root(env);
        return Number.isFinite(value) ? value : undefined;
    };
}
