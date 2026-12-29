// 精读面板与右栏共用的「更多」菜单。

import Icon from "../components/Icon";
import { showMenu } from "../ui/menu";
import { isLive, type Reading } from "./reading";
import { s } from "./strings";

export default function More(props: { reading: Reading }) {
    const open = (at: Element) => {
        const shown = props.reading.view()?.shown;
        showMenu(at, [
            {
                label: s.rewrite,
                icon: "retry",
                disabled: !shown || isLive(shown),
                run: () => void props.reading.rewrite(),
            },
        ]);
    };
    return (
        <button
            type="button"
            class="ui-icon"
            aria-label={s.more}
            title={s.more}
            aria-haspopup="menu"
            onClick={(e) => open(e.currentTarget)}
        >
            <Icon name="moreHorizontal" size={16} />
        </button>
    );
}
