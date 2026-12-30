// sources —— 面板能搜到的一切：命令、论文、分组、章节、对话、稍后读与设置项。
// 都是响应式的，数据到了列表随之更新。论文和分组的名字里手打的空格先去掉：与别的页面
// 写得一样，照着屏幕上看到的打也搜得到。

import { unwrap } from "solid-js/store";
import { api, errText, type AskList, type PaperCard } from "../../api/client";
import { canonArxivKey } from "../../arxivId";
import type { IconName } from "../../components/Icon";
import {
    byline,
    openPaper,
    peekPaper,
    savedPapers,
    titleOf as cardTitle,
} from "../../explore/papers";
import { currentLang } from "../../i18n";
import { cardOf } from "../../library/card";
import {
    entriesOf,
    originalOf,
    titleOf,
    type Entry,
} from "../../library/entries";
import { groupOf, paperOf, shelf } from "../../library/shelf";
import { navigate } from "../../router";
import {
    SECTION_ICONS,
    SETTING_ITEMS,
    settingName,
    settingRoute,
} from "../../settings/items";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { did } from "../../stores/undo";
import { toast } from "../../stores/toastStore";
import { tidySpaces } from "../../text/typeset";
import type { Command, CommandSet } from "../../ui/commands";
import { liveKeys } from "../../ui/keys";
import { EXPLORE, SHELVES } from "../places";
import { subjectFor } from "../reading";
import type { Kind, Result } from "./results";
import { pt } from "./strings";

/** 命令变成一条结果；path 是它上一层的名字 */
export function fromCommand(
    command: Command,
    kind: Kind,
    path?: string,
): Result {
    return {
        id: `command:${command.id}`,
        kind,
        label: tidySpaces(command.label),
        path,
        names: command.aliases,
        rare: command.rare,
        icon: command.icon,
        hue: command.hue,
        keys: liveKeys(command.keys),
        checked: command.checked,
        danger: command.danger,
        within: command.children ? command : undefined,
        run: command.run,
    };
}

/** 面板自己不必出现在面板里；点不了的也不列 */
export const usable = (command: Command): boolean =>
    !command.disabled && command.id !== "palette";

const PLACES = new Set(
    [...EXPLORE, ...SHELVES].map((place) => `go-${place.page}`),
);

/** 不针对对象的命令，页面自己的在前；places 是侧栏里那几处 */
export function plainCommands(sets: readonly CommandSet[]): {
    places: Result[];
    others: Result[];
} {
    const places: Result[] = [];
    const others: Result[] = [];
    for (const set of sets) {
        if (set.subject) continue;
        for (const command of set.commands.filter(usable))
            (PLACES.has(command.id) ? places : others).push(
                fromCommand(command, "command"),
            );
    }
    return { places, others };
}

/** 现成的短名单连同里面的每一项都能直接搜到，如「配色 › GitHub Primer」 */
export const nested = (sets: readonly CommandSet[], kind: Kind): Result[] =>
    sets.flatMap((set) =>
        set.commands.filter(usable).flatMap((command) => {
            const inside = command.submenu ? command.children?.() : undefined;
            return Array.isArray(inside)
                ? inside
                      .filter(usable)
                      .map((child) =>
                          fromCommand(
                              child,
                              kind,
                              command.label.replace(/…$/, ""),
                          ),
                      )
                : [];
        }),
    );

// ---------------------------------------------------------------- 论文

export const entries = (): Entry[] =>
    entriesOf(taskStore.state.tasks, paperOf).sort(
        (a, b) =>
            (b.task.last_read_at ?? 0) - (a.task.last_read_at ?? 0) ||
            b.task.created_at - a.task.created_at,
    );

export function fromEntry(entry: Entry): Result {
    const { task, paper, editions } = entry;
    const group = groupOf(paper?.group_id);
    const title = tidySpaces(titleOf(entry));
    return {
        id: `paper:${entry.id}`,
        kind: "paper",
        label: title,
        alt: originalOf(entry) || undefined,
        note: tidySpaces(
            paper?.takeaway || (paper?.keywords ?? []).join(" · "),
        ),
        side: group && tidySpaces(group.name),
        hue: group?.hue,
        words: [
            ...editions.map((edition) => edition.arxiv_id ?? ""),
            task.source_name ?? "",
            ...(paper?.keywords ?? []),
            group?.name ?? "",
        ],
        paper: cardOf(entry),
        // 回车是打开它，按 → 才进到能对它做的事
        within: {
            id: `paper:${entry.id}`,
            label: title,
            children: () => subjectFor(entry).commands,
            run: () => {},
        },
        run: () => navigate({ page: "reader", taskId: task.task_id }),
    };
}

/** 写在段首的小标题常带着句号 */
const heading = (title: string): string =>
    tidySpaces(title.replace(/[.。:：]\s*$/, ""));

/** 能直接跳过去的章节；没有对照正文的论文没有。open 是正在读的那篇 */
export const chapters = (list: Entry[], open?: string): Result[] => {
    const zh = currentLang() === "zh";
    // 章节动辄上万条，拆掉响应式的外壳再读；整组换掉时照常更新
    return list.flatMap((entry) => {
        const note = tidySpaces(titleOf(entry));
        return unwrap(entry.paper?.sections ?? []).flatMap(
            (section): Result[] => {
                const { seq } = section;
                if (seq === null || seq === undefined) return [];
                const [label, name] = zh
                    ? [section.title, section.original]
                    : [section.original, section.title];
                return [
                    {
                        id: `chapter:${entry.task.task_id}:${seq}`,
                        kind: "chapter",
                        label: heading(label || name),
                        names: [heading(name)],
                        note,
                        near: entry.id === open,
                        icon: "bookOpen",
                        run: () =>
                            navigate({
                                page: "reader",
                                taskId: entry.task.task_id,
                                seq,
                            }),
                    },
                ];
            },
        );
    });
};

export const groups = (): Result[] =>
    shelf.groups.map((group) => {
        const count = Object.values(shelf.papers).filter(
            (paper) => paper.group_id === group.id,
        ).length;
        return {
            id: `group:${group.id}`,
            kind: "group",
            label: tidySpaces(group.name),
            icon: "folder",
            hue: group.hue,
            side: pt.papers(count),
            run: () => navigate({ page: "tasks", group: group.id }),
        };
    });

// ---------------------------------------------------------------- 其他

export const threads = (list: AskList | undefined): Result[] =>
    (list?.threads ?? []).map((thread) => ({
        id: `thread:${thread.id}`,
        kind: "thread",
        label: tidySpaces(thread.title),
        icon: "ask",
        side: pt.turns(thread.turns),
        run: () => navigate({ page: "ask", thread: thread.id }),
    }));

/** 稍后读里还没收入论文库的 */
export const saved = (): Result[] =>
    savedPapers()
        .filter((paper) => !paper.task_id)
        .map((paper) => {
            const zh = currentLang() === "zh";
            return {
                id: `saved:${paper.key}`,
                kind: "saved",
                label: tidySpaces(cardTitle(paper, zh)),
                alt: zh && paper.title_zh ? paper.title : undefined,
                note: byline(paper),
                words: [paper.arxiv_id, ...paper.topics],
                paper,
                run: () => openPaper(paper),
            };
        });

/** 外观的两项本来就是命令，不再列一遍 */
const BY_COMMAND = new Set(["scheme", "palette"]);

export const settings = (): Result[] =>
    SETTING_ITEMS.filter((item) => !BY_COMMAND.has(item.id)).map((item) => ({
        id: `setting:${item.id}`,
        kind: "setting",
        label: settingName(item.id),
        path: settingName(item.section),
        names: item.aliases,
        icon: SECTION_ICONS[item.section],
        run: () => navigate(settingRoute(item.id)),
    }));

// ---------------------------------------------------------------- 库外

/** 从 arXiv 搜到的一篇；库里已经有的不再列 */
export function fromArxiv(hit: {
    paperId?: string;
    title?: string;
    snippet?: string;
}): Result | undefined {
    const id = hit.paperId ?? "";
    // 搜索结果里混有不是 arXiv 编号的条目，打不开也译不了
    if (!/^\d{4}\.\d{4,5}|^[a-z-]+\/\d{7}/.test(id) || !hit.title)
        return undefined;
    if (taskStore.taskByArxiv(id)) return undefined;
    const paper: PaperCard = {
        key: `arxiv:${canonArxivKey(id)}`,
        arxiv_id: id,
        title: hit.title.replace(/\s+/g, " ").trim(),
        abstract: "",
        art: { motif: "field", hue: 255, seed: 0 },
        authors: [],
        citations: null,
        image: "",
        likes: null,
        match: 0,
        org: "",
        published: "",
        reasons: [],
        saved: false,
        seen: false,
        stars: null,
        summary: "",
        task_id: "",
        title_zh: "",
        topics: [],
        views: null,
    };
    return {
        id: paper.key,
        kind: "arxiv",
        label: paper.title,
        note: (hit.snippet ?? "").replace(/\s+/g, " ").trim(),
        side: id,
        icon: "file",
        run: () => peekPaper(paper),
    };
}

async function follow(name: string): Promise<void> {
    try {
        const before = new Set(
            (await api.profile()).themes.map((theme) => theme.id),
        );
        const { themes } = await api.editProfile({ action: "add", name });
        const added = themes.find((theme) => !before.has(theme.id));
        did({
            label: pt.followed(name),
            undo: async () => {
                if (added)
                    await api.editProfile({
                        action: "remove",
                        theme_id: added.id,
                    });
            },
            redo: async () => {
                await api.editProfile({ action: "add", name });
            },
        });
    } catch (cause) {
        toast.err(errText(cause));
    }
}

/** 还没收进论文库的 arXiv 编号 */
export const translate = (id: string): Result => ({
    id: "translate:arxiv",
    kind: "command",
    label: pt.translate(id),
    icon: "translate",
    run: () => navigate({ page: "home", arxivId: id }),
});

/**
 * 总排在本地结果之后的几条出路。found 是全文里提到它的论文数，
 * scope 是提问时只看的那几篇。
 */
export function fallbacks(
    typed: string,
    found: number,
    scope: string[] | undefined,
): Result[] {
    const explore = !settingsStore.serverMode();
    const row = (
        id: string,
        label: string,
        icon: IconName,
        run: () => void,
        note?: string,
    ): Result => ({
        id: `fallback:${id}`,
        kind: "fallback",
        label,
        icon,
        note,
        run,
    });
    const site = `https://arxiv.org/search/?${new URLSearchParams({
        query: typed,
        searchtype: "all",
    })}`;
    const rows = [
        row(
            "arxiv",
            pt.web(typed),
            "external",
            () => void window.open(site, "_blank", "noopener"),
        ),
    ];
    if (explore) {
        const about = scope?.length
            ? pt.askThese(typed, scope.length)
            : pt.ask(typed);
        rows.unshift(
            row("ask", about, "ask", () =>
                navigate({ page: "ask", question: typed, scope }),
            ),
        );
        rows.push(
            row("follow", pt.follow(typed), "plus", () => void follow(typed)),
        );
    }
    if (found)
        rows.unshift(
            row(
                "library",
                pt.inLibrary(typed),
                "library",
                () => navigate({ page: "tasks", query: typed }),
                pt.inLibraryNote(found),
            ),
        );
    return rows;
}
