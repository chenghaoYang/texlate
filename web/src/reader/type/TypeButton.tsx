// 工具栏上的「Aa」和它展开的面板。重排与精读两个视图用得上，PDF 里的字改不了。

import { createSignal } from "solid-js";
import Icon from "../../components/Icon";
import TypePanel from "../../typography/TypePanel";
import { ty } from "../../typography/strings";
import Popover from "../../ui/Popover";

export default function TypeButton() {
    let button!: HTMLButtonElement;
    const [open, setOpen] = createSignal(false);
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
