// 台面上方的一条说明：连不上翻译服务，或缺了排版工具时，说清缘由和怎么办。
// 一切正常时什么都不说，版本与各项状态在设置的「关于」里。

import { createEffect, onCleanup, Show } from "solid-js";
import { isLocalHealth } from "../api/client";
import { reachable } from "../api/reach";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { askHealth, health } from "../stores/health";
import { s } from "./strings";

/** 服务答了话却没有报状况时，隔这么久再问一次 */
const AGAIN_MS = 5000;

const isDown = (): boolean => !reachable() || health() === null;

/** 缺了哪样会译不成；LaTeX 的两个引擎有一个就够用 */
function missing(): string {
    const now = health();
    if (!now || !isLocalHealth(now)) return "";
    const { xelatex, babeldoc, "hjfy-pdflatex": pdflatex } = now.compilers;
    if (!xelatex && !pdflatex) return s.noLatex;
    return babeldoc ? "" : s.noPdf;
}

export default function ServiceNotice() {
    // 打开页面时问一次，断开后重新连上再问一次
    createEffect(() => {
        if (reachable()) void askHealth();
    });
    createEffect(() => {
        if (!reachable() || health() !== null) return;
        const timer = window.setInterval(() => void askHealth(), AGAIN_MS);
        onCleanup(() => window.clearInterval(timer));
    });
    return (
        <Show when={isDown() ? s.down : missing()}>
            {(text) => (
                <div class="home-notice" role="status">
                    <Icon name="warning" size={18} />
                    <p>{text()}</p>
                    <Show
                        when={isDown()}
                        fallback={
                            <Link
                                class="ui-link"
                                to={{ page: "settings", section: "about" }}
                            >
                                {s.showTools}
                            </Link>
                        }
                    >
                        <button
                            type="button"
                            class="ui-link"
                            onClick={() => void askHealth()}
                        >
                            {s.retry}
                        </button>
                    </Show>
                </div>
            )}
        </Show>
    );
}
