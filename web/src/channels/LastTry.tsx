// LastTry —— 上一次试一个模型的结果：能用时写多快，不能用时写没有通过，下面是什么时候试的。
// 停着的时候那次的快慢已经不作数，改写暂停中。

import { Match, Show, Switch } from "solid-js";
import Icon from "../components/Icon";
import { ago } from "../library/when";
import { pace, type Outcome } from "./outcome";
import { s } from "./strings";

export default function LastTry(props: {
    outcome?: Outcome;
    busy: boolean;
    paused?: boolean;
}) {
    return (
        <span class="mod-last" role="status">
            <Switch fallback={s.untried}>
                <Match when={props.busy}>{s.trying}</Match>
                <Match when={props.paused}>
                    <b>{s.onHold}</b>
                    <Show when={props.outcome}>
                        {(last) => <small>{s.triedAt(ago(last().at))}</small>}
                    </Show>
                </Match>
                <Match when={props.outcome}>
                    {(last) => (
                        <>
                            <b>
                                <Show
                                    when={last().ok}
                                    fallback={
                                        <>
                                            <Icon
                                                name="warning"
                                                size={12}
                                                class="set-bad"
                                            />
                                            {s.failed}
                                        </>
                                    }
                                >
                                    {pace(last().seconds)}
                                </Show>
                            </b>
                            <small>{ago(last().at)}</small>
                        </>
                    )}
                </Match>
            </Switch>
        </span>
    );
}
