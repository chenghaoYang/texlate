// General —— 设置的第一页：外观、语言、由谁来写，以及哪些事自动做。

import { Show } from "solid-js";
import { TARGET_LANGS } from "../api/client";
import { langChoice, setLang, type LangChoice } from "../i18n";
import { inMac, tell } from "../shell/native";
import { settingsStore } from "../stores/settings";
import Assistants from "./Assistants";
import { Group, Pick, Row, Toggle } from "./form";
import { settingName } from "./items";
import Looks from "./Looks";
import {
    followPermission,
    permission,
    refused,
    setNotify,
    willNotify,
} from "./notices";
import { change, locked, saved } from "./policy";
import { s } from "./strings";

const LANGUAGES: { value: LangChoice; label: string }[] = [
    { value: "auto", label: s.languageAuto },
    { value: "zh", label: "中文" },
    { value: "en", label: "English" },
];

const TARGETS = TARGET_LANGS.map((value) => ({
    value,
    label: s.targets[value],
}));

function Notify() {
    followPermission();
    const why = () =>
        permission() === "unsupported"
            ? s.notifyNever
            : inMac()
              ? s.notifyDenied
              : s.notifyBlocked;
    return (
        <>
            <Toggle
                item="notify"
                note={refused() ? why() : s.notifyNote}
                checked={willNotify()}
                disabled={refused()}
                onChange={(on) => void setNotify(on)}
            />
            <Show when={refused() && inMac()}>
                <p class="set-links">
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() => void tell("notificationSettings")}
                    >
                        {s.openSystem}
                    </button>
                </p>
            </Show>
        </>
    );
}

export default function General() {
    const daily = () => saved()?.explore_daily ?? false;
    return (
        <>
            <Looks />
            <Group title={s.languages}>
                <Row label={settingName("language")} item="language">
                    <Pick
                        label={settingName("language")}
                        value={langChoice()}
                        choices={LANGUAGES}
                        onChange={setLang}
                    />
                </Row>
                <Row
                    label={settingName("target")}
                    item="target"
                    note={s.targetNote}
                >
                    <Show when={saved()}>
                        {(now) => (
                            <Pick
                                label={settingName("target")}
                                value={now().target_lang ?? "zh-CN"}
                                choices={TARGETS}
                                disabled={locked()}
                                onChange={(target_lang) =>
                                    void change({ target_lang })
                                }
                            />
                        )}
                    </Show>
                </Row>
            </Group>
            <Assistants />
            <Group title={s.automation}>
                <Show when={settingsStore.agents()}>
                    {(agents) => (
                        <Toggle
                            item="daily"
                            note={s.dailyNote}
                            checked={daily()}
                            disabled={!agents().length && !daily()}
                            onChange={(explore_daily) =>
                                void change({ explore_daily })
                            }
                        />
                    )}
                </Show>
                <Notify />
            </Group>
        </>
    );
}
