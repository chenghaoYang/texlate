// 工具栏上的“Aa”和它展开的面板。凡是读长文的地方都放一个：重排、精读、故事、提问的回答。
// 改字号的快捷键跟着它走，有它的页面才有。

import { createSignal } from "solid-js";
import Icon from "../components/Icon";
import { provideCommands } from "../ui/commands";
import Popover from "../ui/Popover";
import { typeCommands } from "./commands";
import { warmUp } from "./parts";
import { ty } from "./strings";
import TypePanel from "./TypePanel";

export default function TypeButton() {
    let button!: HTMLButtonElement;
    const [open, setOpen] = createSignal(false);
    provideCommands(() => ({ commands: typeCommands(() => setOpen(true)) }));
    return (
        <>
            <button
                ref={(el) => (button = el)}
                type="button"
                class="ui-icon"
                title={ty.title}
                aria-label={ty.title}
                aria-haspopup="dialog"
                aria-expanded={open()}
                onPointerEnter={warmUp}
                onFocus={warmUp}
                onClick={() => setOpen((on) => !on)}
            >
                <Icon name="textSize" size={17} />
            </button>
            <Popover
                open={open()}
                onClose={() => setOpen(false)}
                anchor={() => button}
                label={ty.title}
                class="type-panel"
            >
                <TypePanel />
            </Popover>
        </>
    );
}
