import { expect, it } from "vitest";
import { plainMath } from "../text/plainMath";

it.each([
    [
        "$\\pi_0$: A Vision-Language-Action Flow Model",
        "π₀: A Vision-Language-Action Flow Model",
    ],
    [
        "Gamma-Zero ($γ_0$): A World-Action Model",
        "Gamma-Zero (γ₀): A World-Action Model",
    ],
    ["$\\Delta$-Attention in $\\mathcal{O}(n^2)$", "Δ-Attention in O(n²)"],
    ["$\\text{H}_{20}$ and $\\mathbf{K}^{12}$", "H₂₀ and K¹²"],
    ["$\\sigma$, $\\omega$ and $\\varepsilon$", "σ, ω and ε"],
    ["$f_\\theta(x)$", "f_θ(x)"],
])("题目里的 %s 写成 %s", (raw, plain) => {
    expect(plainMath(raw)).toBe(plain);
});

it("没有公式的题目原样返回，价钱不当成公式", () => {
    for (const title of [
        "Attention Is All You Need",
        "From $5 to $10 per GPU Hour",
    ])
        expect(plainMath(title)).toBe(title);
});
