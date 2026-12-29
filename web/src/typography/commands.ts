// commands —— 排版里有快捷键的，和想在 ⌘K、菜单栏里直接找到的几样。

import type { IconName } from "../components/Icon";
import { currentLang } from "../i18n";
import type { Command } from "../ui/commands";
import {
    bilingual,
    choosePreset,
    focusMode,
    laidOut,
    preset,
    resize,
    setFocusMode,
    setView,
    view,
} from "./settings";
import { ty } from "./strings";
import { PRESET_IDS, presetOf, VIEWS } from "./table";

/**
 * 字号的三条与 PDF 的缩放用同一组编号：菜单栏里只出现一份，写的总是此刻按下去会做的事。
 * `open` 打开「Aa」面板。
 */
export function typeCommands(open: () => void): Command[] {
    const choices = (
        id: string,
        label: string,
        icon: IconName,
        aliases: string[],
        children: () => Command[],
    ): Command => ({
        id,
        label,
        icon,
        aliases,
        rare: true,
        submenu: true,
        children,
        run: open,
    });
    return [
        {
            id: "reader-zoom-in",
            label: ty.bigger,
            icon: "zoomIn",
            keys: "⌘+",
            also: ["+"],
            aliases: ["larger text", "zoom in", "字号"],
            holds: true,
            rare: true,
            run: () => resize(1),
        },
        {
            id: "reader-zoom-out",
            label: ty.smaller,
            icon: "zoomOut",
            keys: "⌘-",
            also: ["-"],
            aliases: ["smaller text", "zoom out", "字号"],
            holds: true,
            rare: true,
            run: () => resize(-1),
        },
        {
            id: "reader-fit",
            label: ty.usualSize,
            icon: "textSize",
            keys: "⌘0",
            also: ["0"],
            aliases: ["reset", "字号"],
            rare: true,
            run: () => resize(),
        },
        choices(
            "type-preset",
            ty.presets,
            "textSize",
            ["theme", "font", "字体", "主题"],
            () =>
                PRESET_IDS.map((id) => ({
                    id: `type-preset:${id}`,
                    label: presetOf(id).name[currentLang()],
                    checked: preset() === id,
                    run: () => choosePreset(id),
                })),
        ),
        ...(bilingual()
            ? [
                  choices(
                      "type-view",
                      ty.view,
                      "translate",
                      ["bilingual", "side by side", "双语", "对照"],
                      () =>
                          VIEWS.map((id) => ({
                              id: `type-view:${id}`,
                              label: ty.views[id],
                              checked: view() === id,
                              run: () => setView(id),
                          })),
                  ),
              ]
            : []),
        ...(laidOut()
            ? [
                  {
                      id: "type-focus",
                      label: ty.focus,
                      icon: "focus" as const,
                      aliases: ["focus mode", "专注"],
                      rare: true,
                      checked: focusMode(),
                      run: () => setFocusMode(!focusMode()),
                  },
              ]
            : []),
        {
            id: "type-panel",
            label: `${ty.title}…`,
            icon: "textSize",
            aliases: ["font", "typography", "行距", "行宽", "纸色"],
            run: open,
        },
    ];
}
