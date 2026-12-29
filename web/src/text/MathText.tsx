// 可能带公式的一段文字，公式写作 $…$。

import { lazy, Show, Suspense } from "solid-js";

/** 公式的排版体积大，文字里真有公式才取 */
const Typeset = lazy(() =>
    import("../blocks/Rich").then(({ Inline }) => ({ default: Inline })),
);

export const hasMath = (text: string): boolean => /\$[^$]+\$/.test(text);

export default function MathText(props: { text: string }) {
    return (
        <Show when={hasMath(props.text)} fallback={props.text}>
            <Suspense fallback={props.text}>
                <Typeset text={props.text} />
            </Suspense>
        </Show>
    );
}
