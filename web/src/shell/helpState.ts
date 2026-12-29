// helpState —— 快捷键帮助的开关。内容见 KeyHelp.tsx。

import { createSignal } from "solid-js";

const [shown, setShown] = createSignal(false);

export const keyHelpShown = shown;
export const openKeyHelp = (): void => void setShown(true);
export const closeKeyHelp = (): void => void setShown(false);
export const toggleKeyHelp = (): void => void setShown((on) => !on);
