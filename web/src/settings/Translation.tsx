// Translation —— 新翻译怎么译：用户自己的术语表，以及要不要参考摘要。

import { Show } from "solid-js";
import { Group, Toggle } from "./form";
import Glossary from "./Glossary";
import { change, locked, saved } from "./policy";
import { s } from "./strings";

export default function Translation() {
    return (
        <Show when={saved()}>
            {(now) => (
                <>
                    <Show when={!locked()}>
                        <Glossary />
                    </Show>
                    <Group title={s.translating}>
                        <Toggle
                            item="guidance"
                            note={s.guidanceNote}
                            checked={now().context_guidance ?? true}
                            disabled={locked()}
                            onChange={(context_guidance) =>
                                void change({ context_guidance })
                            }
                        />
                    </Group>
                </>
            )}
        </Show>
    );
}
