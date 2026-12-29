// 时间说成「刚刚」「3 小时前」「昨天」或具体日期，每分钟更新一次。

import { createSignal, onCleanup, onMount } from "solid-js";
import { currentLang } from "../i18n";
import { s } from "./strings";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const [now, setNow] = createSignal(Date.now());

/** 须在组件内调用：页面开着的时候让相对时间跟着走 */
export function keepTime(): void {
    onMount(() => {
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), MINUTE);
        onCleanup(() => window.clearInterval(timer));
    });
}

const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/** 后端的时间以秒计，浏览器以毫秒计，两种都收 */
export function ago(at: number, today = now()): string {
    const lang = currentLang() === "zh" ? "zh-CN" : "en";
    const relative = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
    const ms = at < 1e12 ? at * 1000 : at;
    const past = Math.max(0, today - ms);
    const days = Math.round((midnight(today) - midnight(ms)) / DAY);
    if (past < MINUTE) return s.justNow;
    if (past < HOUR)
        return relative.format(-Math.floor(past / MINUTE), "minute");
    if (days < 1) return relative.format(-Math.floor(past / HOUR), "hour");
    if (days < 7) return relative.format(-days, "day");
    return new Date(ms).toLocaleDateString(lang, {
        year:
            new Date(ms).getFullYear() === new Date(today).getFullYear()
                ? undefined
                : "numeric",
        month: "long",
        day: "numeric",
    });
}
