// Advanced —— 用哪个模型翻译、从哪里接入，以及怎样排版。多数人不用打开这一页。

import { Show } from "solid-js";
import { ENGINE_NAMES } from "../api/client";
import Models from "../channels/Models";
import { CONCURRENCY } from "../options";
import { Group, Pick, Row, Stepper } from "./form";
import { settingName } from "./items";
import { change, locked, saved } from "./policy";
import { s } from "./strings";
import Tools from "./Tools";

const ENGINES = ENGINE_NAMES.map((value) => ({
    value,
    label: value === "auto" ? s.engineAuto : value,
}));

export default function Advanced() {
    return (
        <Show when={saved()}>
            {(now) => (
                <>
                    <Show when={!locked()}>
                        <Models />
                    </Show>
                    <Group title={s.typesetting}>
                        <Row
                            label={settingName("engine")}
                            item="engine"
                            note={s.engineNote}
                        >
                            <Pick
                                label={settingName("engine")}
                                value={now().engine ?? "auto"}
                                choices={ENGINES}
                                disabled={locked()}
                                onChange={(engine) => void change({ engine })}
                            />
                        </Row>
                        <Row
                            label={settingName("concurrency")}
                            item="concurrency"
                            note={s.concurrencyNote}
                        >
                            <Stepper
                                label={settingName("concurrency")}
                                value={now().concurrency ?? CONCURRENCY.min}
                                min={CONCURRENCY.min}
                                max={CONCURRENCY.max}
                                disabled={locked()}
                                onChange={(concurrency) =>
                                    void change({ concurrency })
                                }
                            />
                        </Row>
                    </Group>
                    <Tools />
                </>
            )}
        </Show>
    );
}
