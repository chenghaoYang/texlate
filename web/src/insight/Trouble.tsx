// 没写完的一次：一句话说明情况，一个按钮写明接下来会怎样；不想再写的可以收起。

import { Show } from "solid-js";
import Icon from "../components/Icon";
import Retry from "../ui/Retry";
import { s } from "./strings";

export default function Trouble(props: {
    text: string;
    /** 没写完的那一次 */
    of: { error: string; agent: string };
    /** 再来一次；不能重来时不给。换了助手来写时，按钮上的字取自 `by` */
    again?: { label: string; by(agent: string): string; run(): unknown };
    /** 不想再写了，收起这条说明 */
    onDismiss?: () => void;
}) {
    return (
        <div class="insight-notice insight-trouble">
            <p role="status">{props.text}</p>
            <Show when={props.again}>
                {(again) => (
                    <Retry
                        reason={props.of.error}
                        agent={props.of.agent}
                        label={again().label}
                        by={again().by}
                        onRetry={() => again().run()}
                    />
                )}
            </Show>
            <Show when={props.onDismiss}>
                {(dismiss) => (
                    <button
                        type="button"
                        class="ui-icon"
                        aria-label={s.dismiss}
                        title={s.dismiss}
                        onClick={() => dismiss()()}
                    >
                        <Icon name="close" size={13} />
                    </button>
                )}
            </Show>
        </div>
    );
}
