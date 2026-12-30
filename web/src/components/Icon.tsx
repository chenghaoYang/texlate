// Icon —— 全站图标。一套图形三种字重：小尺寸用粗线保持清晰，选中态用实心。

import { GLYPHS } from "./glyphs";

export type IconName = keyof typeof GLYPHS;

export interface IconProps {
    name: IconName;
    size?: number;
    /** 缺省时 15px 及以下用粗线，更大用常规线 */
    weight?: "regular" | "bold" | "fill";
    class?: string;
}

const WEIGHTS = { regular: 0, bold: 1, fill: 2 };

export default function Icon(props: IconProps) {
    const size = () => props.size ?? 14;
    const weight = () => props.weight ?? (size() <= 15 ? "bold" : "regular");
    return (
        <svg
            class={props.class ? `tx-icon ${props.class}` : "tx-icon"}
            viewBox="0 0 256 256"
            width={size()}
            height={size()}
            fill="currentColor"
            aria-hidden="true"
        >
            <path d={GLYPHS[props.name][WEIGHTS[weight()]]} />
        </svg>
    );
}
