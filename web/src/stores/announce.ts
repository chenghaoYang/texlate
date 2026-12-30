// announce —— 翻译结束时告诉用户。人在别处发系统通知，人在应用里用提示条；
// 正看着这一篇的不打扰，页面自己会换成译文。

import { isFailed, type TaskSnapshot } from "../api/client";
import { fmt, t } from "../i18n";
import { pick } from "../i18n/pick";
import { paperLabel } from "../library";
import { hrefOf, navigate, readerTaskIdOfHash } from "../router";
import { inMac, tell } from "../shell/native";
import { spaced } from "../text/typeset";
import { preference } from "../theme/preferences";
import { toast } from "./toastStore";

const s = pick(
    {
        done: "翻译完成",
        partial: "翻译部分完成",
        failed: "翻译没有完成",
    },
    {
        done: "Translation Finished",
        partial: "Translation Partly Finished",
        failed: "Translation Did Not Finish",
    },
);

/** 人不在应用里时，要不要发系统通知 */
export const notices = preference("texlate-notices", ["on", "off"]);

interface Notice {
    id: string;
    title: string;
    body: string;
    href: string;
}

/** 眼前的页面已经写着结果的任务，译完不用再提示一遍 */
const inView = new Set<string>();

/** 登记一个，返回撤下它的函数 */
export function showing(taskId: string): () => void {
    inView.add(taskId);
    return () => void inView.delete(taskId);
}

/** 发一条浏览器通知；没有授权或被拒绝时返回 false */
function browserNotice({ id, title, body, href }: Notice): boolean {
    if (
        typeof Notification === "undefined" ||
        Notification.permission !== "granted"
    )
        return false;
    try {
        const notice = new Notification(title, { body, tag: id });
        notice.onclick = () => {
            window.focus();
            navigate(href);
        };
        return true;
    } catch {
        return false;
    }
}

export async function announceDone(task: TaskSnapshot): Promise<void> {
    if (typeof window === "undefined" || typeof document === "undefined")
        return;
    // 自己取消的不用再说一遍
    if (task.status === "cancelled") return;
    // Mac 应用的窗口即使看得见，人也可能在用别的应用
    const away = document.hidden || (inMac() && !document.hasFocus());
    if (
        !away &&
        (inView.has(task.task_id) ||
            readerTaskIdOfHash(window.location.hash) === task.task_id)
    )
        return;
    const failed = isFailed(task.status);
    const notice: Notice = {
        id: `texlate-${task.task_id}`,
        title:
            task.status === "done"
                ? s.done
                : task.status === "partial"
                  ? s.partial
                  : s.failed,
        body: spaced(paperLabel(task)),
        href: hrefOf({ page: "reader", taskId: task.task_id }),
    };
    if (away && notices.get() === "on") {
        const told = inMac()
            ? await tell("notify", notice)
            : browserNotice(notice);
        if (told) return;
    }
    const text = fmt(failed ? t.taskNotify.failed : t.taskNotify.done, {
        title: notice.body,
        status: t.status[task.status] ?? task.status,
    });
    const options = {
        key: notice.id,
        action: { label: t.taskNotify.view, href: notice.href },
    };
    if (failed) toast.err(text, options);
    else toast.ok(text, options);
}
