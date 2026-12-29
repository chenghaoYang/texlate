// 论文库的文案。

import { pick } from "../i18n/pick";

const few = (n: number, name: string) => (n === 1 ? `《${name}》` : `${n} 篇`);
const some = (n: number, name: string) =>
    n === 1 ? `“${name}”` : `${n} papers`;

export const s = pick(
    {
        // 分组
        groups: "分组",
        unfiled: "未分组",
        newGroup: "新建分组",
        newGroupName: "分组名称",
        newGroupWith: (n: number) => `用这 ${n} 篇新建分组…`,
        newGroupMenu: "新建分组…",
        create: "建立",
        rename: "改名",
        deleteGroup: "删除分组",
        color: "颜色",
        noGroup: "不分组",
        hues: {
            255: "蓝",
            45: "橙",
            165: "青",
            85: "黄",
            350: "粉",
            145: "绿",
            295: "紫",
            25: "红",
        },
        moved: (n: number, name: string, group: string) =>
            `${few(n, name)}移到「${group}」`,
        unfiledDone: (n: number, name: string) => `${few(n, name)}移出分组`,
        created: (group: string) => `已建立「${group}」`,
        createdWith: (n: number, name: string, group: string) =>
            `${few(n, name)}移到新分组「${group}」`,
        renamed: (group: string) => `已改名为「${group}」`,
        recolored: (group: string, color: string) =>
            `「${group}」换成${color}色`,
        arranged: "已调整分组顺序",
        deleted: (group: string) => `已删除分组「${group}」，论文都还在`,
        // 已读
        finishedDone: (n: number, name: string) => `${few(n, name)}标为已读`,
        unfinishedDone: (n: number, name: string) => `${few(n, name)}标为未读`,
        dismissed: "以后不再为它建议分组",
    },
    {
        groups: "Groups",
        unfiled: "Ungrouped",
        newGroup: "New Group",
        newGroupName: "Group name",
        newGroupWith: (n: number) => `New Group with ${n} Papers…`,
        newGroupMenu: "New Group…",
        create: "Create",
        rename: "Rename",
        deleteGroup: "Delete Group",
        color: "Color",
        noGroup: "No Group",
        hues: {
            255: "Blue",
            45: "Orange",
            165: "Teal",
            85: "Yellow",
            350: "Pink",
            145: "Green",
            295: "Purple",
            25: "Red",
        },
        moved: (n: number, name: string, group: string) =>
            `Moved ${some(n, name)} to “${group}”`,
        unfiledDone: (n: number, name: string) =>
            `Removed ${some(n, name)} from its group`,
        created: (group: string) => `Created “${group}”`,
        createdWith: (n: number, name: string, group: string) =>
            `Moved ${some(n, name)} to the new group “${group}”`,
        renamed: (group: string) => `Renamed to “${group}”`,
        recolored: (group: string, color: string) =>
            `“${group}” is now ${color.toLowerCase()}`,
        arranged: "Reordered groups",
        deleted: (group: string) =>
            `Deleted the group “${group}”. Its papers are still here`,
        finishedDone: (n: number, name: string) =>
            `Marked ${some(n, name)} as read`,
        unfinishedDone: (n: number, name: string) =>
            `Marked ${some(n, name)} as unread`,
        dismissed: "No more group suggestions for this paper",
    },
);
