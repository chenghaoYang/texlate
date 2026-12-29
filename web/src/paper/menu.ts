// 论文的右键菜单与命令，两处同名同键。今日、故事、榜单与回答里的论文共用；
// 论文库管理自己的论文，另有一份。

import { createSignal } from "solid-js";
import type { PaperCard } from "../api/client";
import {
    isSaved,
    openPaper,
    peekPaper,
    react,
    titleOf,
    toggleSaved,
} from "../explore/papers";
import { currentLang } from "../i18n";
import { pick } from "../i18n/pick";
import { toast } from "../stores/toastStore";
import { provideCommands, type Command } from "../ui/commands";
import type { MenuEntry } from "../ui/menu";
import { frame, paperAt, stepFrom } from "./roam";

const s = pick(
    {
        open: "打开",
        peek: "速览",
        space: "空格",
        save: "稍后读",
        unsave: "移出稍后读",
        more: "多推荐这类",
        less: "少推荐这类",
        hide: "不再显示",
        copy: "复制链接",
        copied: "已复制链接",
        failed: "没能写入剪贴板，请再试一次",
    },
    {
        open: "Open",
        peek: "Peek",
        space: "Space",
        save: "Save for Later",
        unsave: "Remove from Saved",
        more: "Suggest More Like This",
        less: "Suggest Less Like This",
        hide: "Don’t Show Again",
        copy: "Copy Link",
        copied: "Link copied",
        failed: "Couldn’t write to the clipboard. Try again.",
    },
);

export const linkOf = (paper: PaperCard): string =>
    paper.arxiv_id ? `https://arxiv.org/abs/${paper.arxiv_id}` : "";

async function copyLink(paper: PaperCard): Promise<void> {
    try {
        await navigator.clipboard.writeText(linkOf(paper));
        toast.ok(s.copied, { key: "copy-link" });
    } catch {
        toast.err(s.failed, { key: "copy-link" });
    }
}

/** 对一篇论文能做的事，分成三组。entry 是它所在的条目，速览从那里展开 */
function actions(paper: PaperCard, entry: Element): Command[][] {
    return [
        [
            {
                id: "paper-open",
                label: s.open,
                icon: "bookOpen",
                keys: "↩",
                run: () => openPaper(paper, entry, stepFrom(entry)),
            },
            {
                id: "paper-peek",
                label: s.peek,
                icon: "eye",
                keys: s.space,
                run: () => peekPaper(paper, entry, stepFrom(entry)),
            },
            {
                id: "paper-save",
                label: isSaved(paper) ? s.unsave : s.save,
                icon: "bookmark",
                keys: "S",
                run: () => void toggleSaved(paper),
            },
        ],
        [
            {
                id: "paper-more",
                label: s.more,
                icon: "thumbUp",
                run: () => void react(paper, "more"),
            },
            {
                id: "paper-less",
                label: s.less,
                icon: "thumbDown",
                run: () => void react(paper, "less"),
            },
            {
                id: "paper-hide",
                label: s.hide,
                icon: "eyeOff",
                run: () => void react(paper, "hide"),
            },
        ],
        [
            {
                id: "paper-copy-link",
                label: s.copy,
                icon: "link",
                disabled: !linkOf(paper),
                run: () => void copyLink(paper),
            },
        ],
    ];
}

export const paperMenu = (paper: PaperCard, entry: Element): MenuEntry[] =>
    actions(paper, entry).flatMap((group, i) =>
        i ? ["-" as const, ...group] : group,
    );

/** 焦点停在哪篇论文上，快捷键与命令面板就作用于哪篇。返回值挂在页面上 */
export function paperFocus(): {
    onFocusIn(e: FocusEvent): void;
    onFocusOut(): void;
} {
    const [stop, setStop] = createSignal<Element>();
    provideCommands(() => {
        const at = stop();
        const paper = at && paperAt(at);
        return at && paper
            ? {
                  subject: titleOf(paper, currentLang() === "zh"),
                  commands: actions(paper, frame(at)).flat(),
              }
            : { commands: [] };
    });
    return {
        onFocusIn: (e) =>
            setStop((e.target as Element).closest("[data-roam]") ?? undefined),
        onFocusOut: () => setStop(undefined),
    };
}
