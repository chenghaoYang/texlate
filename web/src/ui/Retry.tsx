// Retry —— 没写成之后的主按钮，字上写明按下去会由谁来写：额度用完了就直接换另一个能用的，
// 已经改由别人写的写上那个名字，其余的照原样再来一次，要换人另外选。

import { Show } from "solid-js";
import { assistantName } from "../stores/assistants";
import { AssistantMenu, createSwitch, type Failed } from "./SwitchAssistant";

/** 原因总以助手的名字开头；让人自己去查的那句话里也提到额度，那不算 */
const spent = (reason: string): boolean => /^[A-Za-z ]+额度用完了/.test(reason);

export default function Retry(
    props: Failed & {
        /** 照原样再来一次时按钮上的字 */
        label: string;
        /** 换了人写时按钮上的字，如“用 Claude 重写” */
        by(name: string): string;
        onRetry(): unknown;
        /** 按钮的样式 */
        class?: string;
    },
) {
    const choice = createSwitch(props, () => props.onRetry());
    /** 还没换、但该直接换成谁 */
    const instead = () => (spent(props.reason) ? choice.best() : undefined);
    const writer = () => choice.now() ?? instead();
    return (
        <>
            <button
                type="button"
                class={`ui-pill ${props.class ?? ""}`}
                style={{ visibility: choice.ready() ? undefined : "hidden" }}
                disabled={choice.busy()}
                onClick={() => {
                    const id = instead();
                    void (id ? choice.go(id) : props.onRetry());
                }}
            >
                {writer() ? props.by(assistantName(writer()!)) : props.label}
            </button>
            <Show when={!writer()}>
                <AssistantMenu choice={choice} of={choice.others()} />
            </Show>
        </>
    );
}
