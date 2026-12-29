// 怎么译：安静的一行，写着现在会用什么。语言和模型点开就选，其余的收在「选项」里。

import { createSignal, Show } from "solid-js";
import type { TargetLang } from "../api/client";
import Icon from "../components/Icon";
import { s as lib } from "../library/strings";
import { TARGET_LANGS } from "../options";
import { navigate } from "../router";
import { settingsStore } from "../stores/settings";
import { showMenu, type MenuEntry } from "../ui/menu";
import Popover from "../ui/Popover";
import { changedCount, choices, choose, langOf } from "./choices";
import { chosenModel, defaultModel, modelGroups } from "./models";
import Options from "./Options";
import { stage } from "./stage";
import { s } from "./strings";

const nameOf = (lang: string): string =>
    (s.langs as Record<string, string>)[lang] ?? lang;

function Choice(props: {
    /** 选的是什么，读屏和悬停时说；文字自己说得清时不用给 */
    label?: string;
    /** 现在选的 */
    text: string;
    ref?: (el: HTMLButtonElement) => void;
    expanded?: boolean;
    onPress(at: HTMLElement): void;
}) {
    return (
        <button
            ref={(el) => props.ref?.(el)}
            type="button"
            title={props.label}
            aria-label={[props.label, props.text].filter(Boolean).join(lib.of)}
            aria-haspopup={props.expanded === undefined ? "menu" : "dialog"}
            aria-expanded={props.expanded}
            disabled={!!stage.sending}
            onClick={(e) => props.onPress(e.currentTarget)}
        >
            <span>{props.text}</span>
            <Icon name="chevronDown" size={11} weight="bold" />
        </button>
    );
}

export default function ChoiceRow() {
    let more!: HTMLButtonElement;
    const [open, setOpen] = createSignal(false);

    const languages = (): MenuEntry[] =>
        TARGET_LANGS.map((lang) => ({
            label: nameOf(lang),
            checked: lang === langOf(),
            run: () => choose({ lang: lang as TargetLang }),
        }));
    const typeModel = () => {
        choose({ typed: true, channel: "", model: "" });
        setOpen(true);
    };
    const models = (): MenuEntry[] => [
        {
            label: s.byDefault(defaultModel()),
            checked: !choices.channel && !choices.typed,
            run: () => choose({ channel: "", model: "", typed: false }),
        },
        ...modelGroups().map(({ name, models }) => ({
            group: name,
            items: models.map(({ channel, model, label }) => ({
                label,
                checked: choices.channel === channel && choices.model === model,
                run: () => choose({ channel, model, typed: false }),
            })),
        })),
        "-",
        { label: s.typeModel, checked: choices.typed, run: typeModel },
        ...(settingsStore.serverMode()
            ? []
            : [
                  {
                      label: s.manage,
                      run: () => navigate({ page: "settings" }),
                  },
              ]),
    ];
    return (
        <div class="home-choices">
            <Choice
                label={s.language}
                text={s.into(nameOf(langOf()))}
                onPress={(at) => showMenu(at, languages())}
            />
            <Choice
                label={s.model}
                text={
                    chosenModel() ||
                    (choices.typed
                        ? s.modelName
                        : defaultModel() || s.byDefault(""))
                }
                onPress={(at) => showMenu(at, models())}
            />
            <Choice
                ref={(el) => (more = el)}
                text={changedCount() ? s.changed(changedCount()) : s.options}
                expanded={open()}
                onPress={() => setOpen(true)}
            />
            <Show when={open()}>
                <Popover
                    open
                    onClose={() => setOpen(false)}
                    anchor={() => more}
                    label={s.options}
                    class="home-options"
                >
                    <Options />
                </Popover>
            </Show>
        </div>
    );
}
