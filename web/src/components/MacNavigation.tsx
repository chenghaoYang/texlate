import { Show } from "solid-js";
import { currentLang, t } from "../i18n";
import { immersive, route } from "../router";
import { taskStore } from "../stores/tasks";
import { interfaceScheme, uiTheme } from "../theme/preferences";
import Icon from "./Icon";
import Link from "./Link";

/** 线性图标路径，1 单位 = 1px。每枚只用一条 path，半透明文字色下笔画交叠处不会变深 */
const GLYPHS = {
    translate:
        "M1.75 4.25h8M5.75 2.25v2M8.25 4.25C7.5 7.3 5.2 9.9 2 11.5M4 6.6c1 1.9 2.5 3.35 4.4 4.4M9 15.75l3.5-8.25 3.5 8.25M10.17 13h4.66",
    library:
        "M2.75 2.75H4a1 1 0 0 1 1 1v10.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1ZM6 4.75h1.25a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8.5a1 1 0 0 1 1-1ZM11.36 4.55l1.21-.31a1 1 0 0 1 1.22.73l2.17 8.73a1 1 0 0 1-.73 1.21l-1.21.31a1 1 0 0 1-1.22-.73l-2.17-8.73a1 1 0 0 1 .73-1.21Z",
    discover: "M16 9A7 7 0 1 1 2 9a7 7 0 0 1 14 0ZM12 6l-1.6 4.4L6 12l1.6-4.4Z",
    sidebar:
        "M5 3.75h10a3 3 0 0 1 3 3v6.5a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-6.5a3 3 0 0 1 3-3ZM8 3.75v12.5M4.4 6.8h1.2M4.4 9.2h1.2M4.4 11.6h1.2",
};

/** 描边跟随 currentColor，18px 与 20px 图标保持同样粗细 */
function Glyph(props: { d: string; size: number }) {
    return (
        <svg
            width={props.size}
            height={props.size}
            viewBox={`0 0 ${props.size} ${props.size}`}
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
        >
            <path d={props.d} />
        </svg>
    );
}

export default function MacNavigation(props: {
    folded: boolean;
    toggle: () => void;
}) {
    const isCurrent = (page: ReturnType<typeof route>["page"]) =>
        route().page === page;

    /** 「论文库」徽标：进行中（非终态）任务计数（taskStore 单源） */
    const activeCount = () => taskStore.activeCount();
    /** aria-label 会覆盖链接内文本，徽标计数需一并读出 */
    const libraryLabel = () =>
        activeCount() > 0 ? `${t.nav.tasks} (${activeCount()})` : t.nav.tasks;

    const nextScheme = () => (interfaceScheme() === "light" ? "dark" : "light");
    const themeLabel = () => t.workspace[nextScheme()];
    const toggleLabel = () =>
        currentLang() === "zh"
            ? props.folded
                ? "显示边栏"
                : "隐藏边栏"
            : props.folded
              ? "Show sidebar"
              : "Hide sidebar";

    return (
        <>
            <nav class="topnav" classList={{ hidden: immersive() }}>
                <Link
                    to={{ page: "home" }}
                    class="brand"
                    aria-label={t.appName}
                >
                    <img src="/texlate.svg" width="33" height="33" alt="" />
                    <span>{t.appName}</span>
                </Link>
                <div class="primary-nav">
                    <Link
                        to={{ page: "home" }}
                        classList={{ on: isCurrent("home") }}
                        aria-current={isCurrent("home") ? "page" : undefined}
                        aria-label={t.nav.translate}
                    >
                        <Glyph size={18} d={GLYPHS.translate} />
                        <span>{t.nav.translate}</span>
                    </Link>
                    <Link
                        to={{ page: "tasks" }}
                        classList={{ on: isCurrent("tasks") }}
                        aria-current={isCurrent("tasks") ? "page" : undefined}
                        aria-label={libraryLabel()}
                    >
                        <Glyph size={18} d={GLYPHS.library} />
                        <span>{t.nav.tasks}</span>
                        <Show when={activeCount() > 0}>
                            <span class="nav-badge">{activeCount()}</span>
                        </Show>
                    </Link>
                    <Link
                        to={{ page: "discover" }}
                        classList={{ on: isCurrent("discover") }}
                        aria-current={
                            isCurrent("discover") ? "page" : undefined
                        }
                        aria-label={t.nav.discover}
                    >
                        <Glyph size={18} d={GLYPHS.discover} />
                        <span>{t.nav.discover}</span>
                    </Link>
                </div>
                {/* 必须保持为空 */}
                <div id="library-sidebar" />
                <div class="nav-preferences">
                    <button
                        type="button"
                        class="theme-toggle"
                        aria-label={themeLabel()}
                        title={themeLabel()}
                        onClick={() => uiTheme.set(nextScheme())}
                    >
                        <Icon
                            name={nextScheme() === "dark" ? "moon" : "sun"}
                            size={17}
                        />
                    </button>
                    <Link
                        to={{ page: "settings" }}
                        classList={{ on: isCurrent("settings") }}
                        aria-current={
                            isCurrent("settings") ? "page" : undefined
                        }
                        aria-label={t.nav.settings}
                    >
                        <Icon name="settings" size={16} />
                        <span>{t.nav.settings}</span>
                    </Link>
                </div>
            </nav>
            <button
                type="button"
                class="sidebar-toggle"
                aria-label={toggleLabel()}
                title={toggleLabel()}
                onClick={() => props.toggle()}
            >
                <Glyph size={20} d={GLYPHS.sidebar} />
            </button>
        </>
    );
}
