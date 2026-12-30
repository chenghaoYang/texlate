// Raised —— 把提示条、菜单和小面板画在点得到的最上面一层：有对话框开着就画进那个对话框，
// 它关掉以后回到页面上。里面的元素自己用 popover 属性弹出，才不受对话框的裁切与变形影响。

import type { JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { topLayer } from "./modal";

export default function Raised(props: { children: JSX.Element }) {
    return (
        // 外面包的这一层不占位置，对话框的排版不会多出一格
        <Portal
            mount={topLayer()}
            ref={(el) => (el.style.display = "contents")}
        >
            {props.children}
        </Portal>
    );
}
