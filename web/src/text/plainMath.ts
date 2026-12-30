// 题目里的简单公式写成普通字符：$\pi_0$ → π₀，$\mathcal{O}(n)$ → O(n)。封面、清单和菜单里
// 排不下公式，也不该露出命令。

const GREEK =
    "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho  sigma tau upsilon phi chi psi omega".split(
        " ",
    );
const SIGNS: Record<string, string> = {
    varepsilon: "ε",
    varphi: "φ",
    ell: "ℓ",
    infty: "∞",
    times: "×",
    cdot: "·",
    pm: "±",
    to: "→",
    rightarrow: "→",
    sim: "∼",
    approx: "≈",
    le: "≤",
    leq: "≤",
    ge: "≥",
    geq: "≥",
    star: "⋆",
};
const LOW = "₀₁₂₃₄₅₆₇₈₉";
const HIGH = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function sign(name: string): string {
    const at = GREEK.indexOf(name.toLowerCase());
    if (at < 0) return SIGNS[name] ?? "";
    return String.fromCodePoint((name < "a" ? 0x391 : 0x3b1) + at);
}

const digits = (text: string, row: string): string =>
    text.replace(/\d/g, (digit) => row[Number(digit)]!);

const plain = (tex: string): string =>
    tex
        .replace(/\\(?:math|text|bold|operatorname)[a-z]*\s*(?=\{)/g, "")
        .replace(/\\([a-zA-Z]+)\s*/g, (_, name: string) => sign(name))
        .replace(/_(\d|\{\d+\})/g, (_, low: string) => digits(low, LOW))
        .replace(/\^(\d|\{\d+\})/g, (_, high: string) => digits(high, HIGH))
        .replace(/[\\{}]/g, "");

export const plainMath = (text: string): string =>
    text.replace(/\$(?!\s)([^$]+)(?<!\s)\$/g, (_, tex: string) => plain(tex));
