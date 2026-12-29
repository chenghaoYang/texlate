// PageHeader —— 大标题页头。滚动后标题收进顶部工具栏，动作键始终留在栏里。
// 作为 <main class="page headed"> 的第一个子元素使用；工具栏空白处可拖动窗口。

import { Show, type JSX } from "solid-js";
import { tidySpaces } from "../text/typeset";
import Title from "./Title";

export default function PageHeader(props: {
    title: string;
    /** 标题上方的一行，如日期 */
    over?: JSX.Element;
    /** 标题下方的说明 */
    note?: JSX.Element;
    /** 工具栏左侧，如返回键 */
    leading?: JSX.Element;
    /** 工具栏右侧动作键，用 .ui-tools 成组 */
    tools?: JSX.Element;
    /** 与大标题同一行的靠右内容 */
    aside?: JSX.Element;
}) {
    return (
        <>
            <div class="ui-bar" data-window-drag>
                {props.leading}
                <span class="ui-bar-title" aria-hidden="true">
                    {tidySpaces(props.title)}
                </span>
                <div class="ui-bar-tools">{props.tools}</div>
            </div>
            <header class="ui-page-title">
                <div>
                    <Show when={props.over}>
                        <p>{props.over}</p>
                    </Show>
                    <h1>
                        <Title text={props.title} clauses />
                    </h1>
                    <Show when={props.note}>
                        <p>{props.note}</p>
                    </Show>
                </div>
                {props.aside}
            </header>
        </>
    );
}
