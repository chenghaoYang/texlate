// Keyboard —— 单字母快捷键的开关，和全部快捷键一览。

import { createMemo, createSignal, Show } from "solid-js";
import KeyList from "../shell/KeyList";
import { findKeys } from "../shell/keyTable";
import { allKeys } from "../shell/pageKeys";
import { sh } from "../shell/strings";
import { singleKeys } from "../ui/keys";
import { Find, Group, Toggle } from "./form";
import { settingName } from "./items";
import { s } from "./strings";

export default function Keyboard() {
    const [typed, setTyped] = createSignal("");
    const groups = createMemo(() => findKeys(allKeys(), typed()));
    return (
        <>
            <Group title={s.keys}>
                <Toggle
                    item="singleKeys"
                    note={s.singleKeysNote}
                    checked={singleKeys.get() === "on"}
                    onChange={(on) => singleKeys.set(on ? "on" : "off")}
                />
            </Group>
            <Group
                title={settingName("shortcuts")}
                item="shortcuts"
                note={s.shortcutsNote}
                aside={
                    <Find
                        label={sh.keys.search}
                        value={typed()}
                        onInput={setTyped}
                    />
                }
            >
                <Show
                    when={groups().length}
                    fallback={<p class="set-none">{sh.keys.none}</p>}
                >
                    <KeyList groups={groups()} />
                </Show>
            </Group>
        </>
    );
}
