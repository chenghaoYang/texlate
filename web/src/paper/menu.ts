// 论文的右键菜单与命令，两处同名同键。今日、故事、榜单与回答里的论文共用；
// 论文库管理自己的论文，另有一份。

import { createSignal } from "solid-js";
import type { PaperCard } from "../api/client";
import { copyText } from "../blocks/capture";
import { showTopic } from "../explore/charts/chart";
import { topicsOf } from "../explore/charts/topicLabels";
import {
    alphaxivOf,
    isSaved,
    linkOf,
    onlyOnAlphaxiv,
    openPaper,
    peekPaper,
    react,
    readableTask,
    runningTask,
    titleOf,
    toggleSaved,
    translatePaper,
} from "../explore/papers";
import { currentLang } from "../i18n";
import { inParts, provideCommands, type Command } from "../ui/commands";
import type { MenuEntry } from "../ui/menu";
import { copyCitations } from "./cite";
import { frame, paperAt, stepFrom } from "./roam";
import { s } from "./strings";

/** 对一篇论文能做的事，分成三组。entry 是它所在的条目，速览从那里展开 */
function actions(paper: PaperCard, entry: Element): Command[][] {
    const readable = !!readableTask(paper);
    const elsewhere = onlyOnAlphaxiv(paper);
    return [
        [
            {
                // 库外的点开就是速览，不另外列出来
                id: "paper-open",
                label: s.open,
                icon: "bookOpen",
                keys: "↩",
                disabled: !readable,
                run: () => openPaper(paper, entry, stepFrom(entry)),
            },
            {
                id: "paper-peek",
                label: s.peek,
                icon: "eye",
                keys: "␣",
                run: () => peekPaper(paper, entry, stepFrom(entry)),
            },
            {
                id: "paper-translate",
                label: runningTask(paper) ? s.progress : s.translate,
                icon: "translate",
                disabled: readable || elsewhere,
                run: () => translatePaper(paper),
            },
            {
                id: "paper-save",
                label: isSaved(paper) ? s.unsave : s.save,
                icon: "bookmark",
                keys: "S",
                disabled: elsewhere,
                run: () => void toggleSaved(paper),
            },
        ],
        [
            {
                id: "paper-more",
                label: s.more,
                icon: "thumbUp",
                disabled: elsewhere,
                run: () => void react(paper, "more"),
            },
            {
                id: "paper-less",
                label: s.less,
                icon: "thumbDown",
                disabled: elsewhere,
                run: () => void react(paper, "less"),
            },
            {
                id: "paper-hide",
                label: s.hide,
                icon: "eyeOff",
                disabled: elsewhere,
                run: () => void react(paper, "hide"),
            },
        ],
        [
            {
                id: "paper-site",
                label: s.site,
                icon: "external",
                disabled: !alphaxivOf(paper),
                run: () =>
                    void window.open(alphaxivOf(paper), "_blank", "noopener"),
            },
            {
                id: "paper-copy-link",
                label: s.copy,
                icon: "link",
                disabled: !linkOf(paper),
                run: () => void copyText(linkOf(paper)),
            },
            {
                id: "paper-cite",
                label: s.cite,
                icon: "quote",
                disabled: !paper.arxiv_id,
                run: () => void copyCitations([paper.arxiv_id]),
            },
        ],
    ];
}

export const paperMenu = (paper: PaperCard, entry: Element): MenuEntry[] =>
    actions(paper, entry).flatMap((group, i) =>
        i ? ["-" as const, ...group] : group,
    );

/** 从一篇论文去看同一方向的榜单 */
function charts(paper: PaperCard): Command[] {
    const topics = topicsOf(paper);
    return topics.length
        ? [
              {
                  id: "paper-topics",
                  label: s.sameTopic,
                  icon: "charts",
                  submenu: true,
                  children: () =>
                      topics.map(({ value, name }) => ({
                          id: `paper-topic-${value}`,
                          label: name,
                          run: () => showTopic(value),
                      })),
                  run: () => {},
              },
          ]
        : [];
}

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
                  papers: [paper.key],
                  commands: inParts([
                      ...actions(paper, frame(at)),
                      charts(paper),
                  ]),
              }
            : { commands: [] };
    });
    return {
        onFocusIn: (e) =>
            setStop((e.target as Element).closest("[data-roam]") ?? undefined),
        onFocusOut: () => setStop(undefined),
    };
}
