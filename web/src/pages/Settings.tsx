// Settings —— 设置：左边选一类，右边是这一类的全部选项，改了立即生效。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    on,
    onMount,
    Show,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { navigate } from "../router";
import About from "../settings/About";
import Advanced from "../settings/Advanced";
import { revealWanted } from "../settings/find";
import General from "../settings/General";
import {
    currentSection,
    SECTION_ICONS,
    SECTIONS,
    settingName,
    type Section,
} from "../settings/items";
import Keyboard from "../settings/Keyboard";
import { locked, saved } from "../settings/policy";
import Reading from "../settings/Reading";
import Storage from "../settings/Storage";
import { s } from "../settings/strings";
import Translation from "../settings/Translation";
import { settingsStore } from "../stores/settings";
import PageHeader from "../ui/PageHeader";
import "../styles/settings-page.css";

const PANES = {
    general: General,
    reading: Reading,
    translation: Translation,
    keyboard: Keyboard,
    storage: Storage,
    advanced: Advanced,
    about: About,
};

function Categories(props: { section: Section }) {
    let list!: HTMLElement;
    /** 整张表只占一个 Tab 位，上下键直接换类 */
    const walk = (e: KeyboardEvent) => {
        const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        const next = SECTIONS[SECTIONS.indexOf(props.section) + step];
        if (!step || !next) return;
        e.preventDefault();
        navigate({ page: "settings", section: next }, { replace: true });
        list.querySelector<HTMLElement>("[aria-current]")?.focus();
    };
    return (
        <nav
            class="set-nav"
            aria-label={s.nav}
            ref={(el) => (list = el)}
            onKeyDown={walk}
        >
            <For each={SECTIONS}>
                {(id) => (
                    <Link
                        to={{ page: "settings", section: id }}
                        replace
                        tabindex={props.section === id ? 0 : -1}
                        aria-current={props.section === id ? "page" : undefined}
                    >
                        <Icon name={SECTION_ICONS[id]} size={16} />
                        {settingName(id)}
                    </Link>
                )}
            </For>
        </nav>
    );
}

/** 有的设置现在看不到或改不了，说明为什么 */
function Notice() {
    const [busy, setBusy] = createSignal(false);
    const retry = async () => {
        if (busy()) return;
        setBusy(true);
        await settingsStore.refresh();
        setBusy(false);
    };
    return (
        <>
            <Show when={locked()}>
                <p class="set-notice" role="status">
                    {s.remote}
                </p>
            </Show>
            <Show when={settingsStore.loaded() && !saved()}>
                <p class="set-notice" role="alert">
                    <span>{s.loadFailed}</span>
                    <button
                        type="button"
                        class="ui-pill"
                        aria-disabled={busy()}
                        onClick={() => void retry()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
        </>
    );
}

export default function Settings() {
    let page!: HTMLElement;
    const section = createMemo(currentSection);
    onMount(() => void settingsStore.refresh());
    revealWanted(() => page);
    createEffect(on(section, () => (page.scrollTop = 0), { defer: true }));
    return (
        <main class="page headed set" ref={(el) => (page = el)}>
            <PageHeader title={s.title} />
            <div class="set-body">
                <Categories section={section()} />
                <div
                    class="set-pane"
                    role="region"
                    aria-label={settingName(section())}
                >
                    <Notice />
                    <Dynamic component={PANES[section()]} />
                </div>
            </div>
        </main>
    );
}
