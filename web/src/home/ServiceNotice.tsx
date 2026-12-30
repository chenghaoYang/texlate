// 台面上方的一条说明：缺了排版工具、有的论文会译不成时，说清是哪类和怎么办。
// 一切正常时什么都不说，版本与各项状态在设置的「关于」里；连不上服务由外框统一提示。

import { createEffect, Show } from "solid-js";
import { isLocalHealth } from "../api/client";
import { reachable } from "../api/reach";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { askHealth, health } from "../stores/health";
import { s } from "./strings";

/** 缺了哪样会译不成；LaTeX 的两个引擎有一个就够用 */
function missing(): string {
    const now = health();
    if (!isLocalHealth(now)) return "";
    const { xelatex, babeldoc, "hjfy-pdflatex": pdflatex } = now.compilers;
    if (!xelatex && !pdflatex) return s.noLatex;
    return babeldoc ? "" : s.noPdf;
}

export default function ServiceNotice() {
    // 打开页面时问一次，断开后重新连上再问一次
    createEffect(() => {
        if (reachable()) void askHealth();
    });
    return (
        <Show when={missing()}>
            {(text) => (
                <div class="home-notice" role="status">
                    <Icon name="warning" size={18} />
                    <p>{text()}</p>
                    <Link
                        class="ui-link"
                        to={{ page: "settings", section: "about" }}
                    >
                        {s.showTools}
                    </Link>
                </div>
            )}
        </Show>
    );
}
