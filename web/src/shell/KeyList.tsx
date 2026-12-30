// KeyList —— 快捷键一览的画法，? 那张表和设置的键盘页共用。窄的地方自动少排几栏。

import { For } from "solid-js";
import { isSingle, keysText, singleKeys } from "../ui/keys";
import type { KeyGroup } from "./keyTable";
import "../styles/key-list.css";

/** 单字母的开关关掉以后，这种按法就按不出来了 */
const off = (keys: string): boolean =>
    singleKeys.get() === "off" && isSingle(keys);

export default function KeyList(props: { groups: KeyGroup[] }) {
    return (
        <div class="key-list">
            <For each={props.groups}>
                {(group) => (
                    <section>
                        <h3>{group.title}</h3>
                        <dl>
                            <For each={group.rows}>
                                {(row) => (
                                    <div
                                        classList={{ off: row.keys.every(off) }}
                                    >
                                        <dt>{row.label}</dt>
                                        <dd>
                                            <For each={row.keys}>
                                                {(keys) => (
                                                    <kbd
                                                        classList={{
                                                            off: off(keys),
                                                        }}
                                                    >
                                                        {keysText(keys)}
                                                    </kbd>
                                                )}
                                            </For>
                                        </dd>
                                    </div>
                                )}
                            </For>
                        </dl>
                    </section>
                )}
            </For>
        </div>
    );
}
