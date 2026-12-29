// 没写完的一次：说明情况，再给出能做的——再来一次，换个助手来写，或者算了。

import { Show } from "solid-js";
import SwitchAssistant from "../ui/SwitchAssistant";
import { s } from "./strings";

export default function Trouble(props: {
    text: string;
    /** 没写完的那一次 */
    of: { error: string; agent: string };
    /** 再来一次；不能重来时不给 */
    again?: { label: string; run(): unknown };
    /** 不想再写了，收起这条说明 */
    onDismiss?: () => void;
}) {
    return (
        <div class="insight-aside insight-trouble">
            <span role="status">{props.text}</span>
            <Show when={props.again}>
                {(again) => (
                    <>
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => void again().run()}
                        >
                            {again().label}
                        </button>
                        <SwitchAssistant
                            reason={props.of.error}
                            agent={props.of.agent}
                            onRetry={() => again().run()}
                        />
                    </>
                )}
            </Show>
            <Show when={props.onDismiss}>
                {(dismiss) => (
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => dismiss()()}
                    >
                        {s.dismiss}
                    </button>
                )}
            </Show>
        </div>
    );
}
