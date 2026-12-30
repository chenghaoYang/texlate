// Looks —— 外观与配色。小样用各套配色自己的颜色画，看到的就是选中之后的样子。

import { createUniqueId, Show } from "solid-js";
import Tiles from "../components/Tiles";
import { sh } from "../shell/strings";
import { PALETTE_IDS, UI_PALETTES } from "../theme/catalog";
import {
    interfaceScheme,
    UI_THEME_IDS,
    uiPalette,
    uiTheme,
} from "../theme/preferences";
import { Group } from "./form";
import { settingName } from "./items";

/** 一小张应用画面：侧栏、标题、一张剪纸封面和两行字 */
function Page(props: { scheme: "light" | "dark" }) {
    const card = createUniqueId();
    return (
        <svg
            class="palette-sample set-page"
            data-palette={uiPalette.get()}
            data-theme={props.scheme}
            viewBox="0 0 132 86"
        >
            <path class="side" d="M0 0h34v86H0z" />
            <rect class="here" x="4" y="13" width="26" height="9" rx="2.5" />
            <rect class="tint" x="8" y="16" width="15" height="3" rx="1.5" />
            <path
                class="line"
                d="M9.5 29.5h15M9.5 39.5h11M9.5 49.5h17M9.5 59.5h12"
            />
            <path class="title" d="M46 15.5h27" />
            <clipPath id={card}>
                <rect x="43" y="25" width="80" height="35" rx="4.5" />
            </clipPath>
            <g clip-path={`url(#${card})`}>
                <path class="cut-1" d="M43 25h80v35H43z" />
                <path
                    class="cut-2"
                    d="M43 45c14-10 25-3 38-6s24-14 42-7v28H43z"
                />
                <path
                    class="cut-3"
                    d="M43 55c12-8 21 1 35-3s27-10 45-3v11H43z"
                />
            </g>
            <path class="text" d="M44.5 68.5h50" />
            <path class="line" d="M44.5 76.5h71" />
        </svg>
    );
}

export default function Looks() {
    return (
        <>
            <Group title={settingName("scheme")} item="scheme">
                <Tiles
                    name="scheme"
                    label={settingName("scheme")}
                    choices={UI_THEME_IDS}
                    preference={uiTheme}
                    caption={(id) => sh.schemes[id]}
                >
                    {(id) => (
                        <Show
                            when={id === "auto"}
                            fallback={<Page scheme={id as "light" | "dark"} />}
                        >
                            <Page scheme="light" />
                            <Page scheme="dark" />
                        </Show>
                    )}
                </Tiles>
            </Group>
            <Group title={settingName("palette")} item="palette">
                <Tiles
                    name="palette"
                    label={settingName("palette")}
                    choices={PALETTE_IDS}
                    preference={uiPalette}
                    caption={(id) => UI_PALETTES[id]}
                >
                    {(id) => (
                        <span
                            class="palette-sample set-palette"
                            data-palette={id}
                            data-theme={interfaceScheme()}
                        >
                            Aa
                        </span>
                    )}
                </Tiles>
            </Group>
        </>
    );
}
