// Sidebar —— 去处、论文分组与底部的进度和设置。
// 论文分组由论文库页的代码放进 #library-sidebar；这个节点在任何页面都在。

import { For } from "solid-js";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { t } from "../i18n";
import { route, type Route } from "../router";
import { openPalette } from "../ui/commands";
import ActiveTask from "./ActiveTask";
import { EXPLORE, SHELVES, type Place } from "./places";
import { sh } from "./strings";

const PLACES = [...EXPLORE, ...SHELVES];

function Row(props: { place: Place }) {
    const here = () => route().page === props.place.page;
    /** 整张表只占一个 Tab 位，进来之后用上下键走 */
    const entry = () =>
        PLACES.find((place) => place.page === route().page) ?? PLACES[0];
    return (
        <Link
            class="shell-row"
            to={{ page: props.place.page } as Route}
            tabindex={entry() === props.place ? 0 : -1}
            aria-current={here() ? "page" : undefined}
            aria-keyshortcuts={props.place.keys.replace("⌘", "Meta+")}
        >
            <Icon
                name={props.place.icon}
                size={18}
                weight={here() ? "fill" : "regular"}
            />
            <span>{props.place.label}</span>
        </Link>
    );
}

/** 上下键在侧栏各行之间移动，包括论文分组 */
function walk(e: KeyboardEvent & { currentTarget: HTMLElement }): void {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step || e.defaultPrevented || e.target instanceof HTMLInputElement)
        return;
    const rows = [
        ...e.currentTarget.querySelectorAll<HTMLElement>("a[href], button"),
    ].filter((row) => row.checkVisibility?.() ?? true);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = rows[at + step];
    if (at < 0 || !next) return;
    e.preventDefault();
    next.focus();
}

export default function Sidebar(props: { ref(el: HTMLElement): void }) {
    return (
        <nav
            class="shell-side"
            id="shell-side"
            aria-label={sh.nav}
            ref={(el) => props.ref(el)}
        >
            <div class="shell-head" data-window-drag>
                <Link
                    class="shell-brand"
                    to={{ page: "discover" }}
                    aria-label={t.appName}
                >
                    <img src="/texlate.svg" width="26" height="26" alt="" />
                    <span>{t.appName}</span>
                </Link>
                <button
                    type="button"
                    class="shell-search"
                    aria-haspopup="dialog"
                    aria-keyshortcuts="Meta+K"
                    onClick={() => openPalette()}
                >
                    <Icon name="search" size={14} />
                    <span>{sh.search}</span>
                    <kbd>⌘K</kbd>
                </button>
            </div>
            <div class="shell-scroll" onKeyDown={walk}>
                <h2>{sh.explore}</h2>
                <For each={EXPLORE}>{(place) => <Row place={place} />}</For>
                <h2>{sh.library}</h2>
                <For each={SHELVES}>{(place) => <Row place={place} />}</For>
                <div id="library-sidebar" />
                <i class="shell-edge-line" aria-hidden="true" />
            </div>
            <div class="shell-foot">
                <ActiveTask />
                <Link
                    class="shell-row"
                    to={{ page: "settings" }}
                    aria-current={
                        route().page === "settings" ? "page" : undefined
                    }
                    aria-keyshortcuts="Meta+,"
                >
                    <Icon
                        name="settings"
                        size={18}
                        weight={
                            route().page === "settings" ? "fill" : "regular"
                        }
                    />
                    <span>{sh.settings}</span>
                </Link>
            </div>
        </nav>
    );
}
