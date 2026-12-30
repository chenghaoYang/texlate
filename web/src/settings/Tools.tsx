// Tools —— 排版要用的几样工具装了没有。都装好时只是一张清单，缺了才说怎么补。

import { For, Show } from "solid-js";
import Icon from "../components/Icon";
import { Group, Row } from "./form";
import { settingName } from "./items";
import { askService, service } from "./service";
import { s } from "./strings";

export default function Tools() {
    askService();
    const tools = () => Object.entries(service()?.compilers ?? {});
    const whole = () => tools().every(([, ready]) => ready);
    return (
        <Show when={tools().length}>
            <Group
                title={settingName("compilers")}
                item="compilers"
                note={whole() ? undefined : s.toolsMissing}
            >
                <For each={tools()}>
                    {([name, ready]) => (
                        <Row label={name} note={s.tools[name]}>
                            <span class="set-state">
                                <Icon
                                    name={ready ? "check" : "warning"}
                                    class={ready ? "set-good" : "set-bad"}
                                    size={13}
                                />
                                {ready ? s.ready : s.missing}
                            </span>
                        </Row>
                    )}
                </For>
            </Group>
        </Show>
    );
}
