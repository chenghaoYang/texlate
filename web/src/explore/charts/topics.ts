// 可以选的方向，和其中收藏了哪些。目录取一次就够，收藏记在本机。

import { createSignal } from "solid-js";
import { api, type DiscoverTopic } from "../../api/client";
import { searchText } from "../../library";
import { topicLabel } from "./topicLabels";

export interface Topic {
    value: string;
    name: string;
    /** 供搜索：两种语言的名字、缩写和站方的写法 */
    text: string;
}

interface Catalog {
    /** 研究主题，如视觉语言模型 */
    themes: Topic[];
    /** 学科，如计算机视觉 */
    fields: Topic[];
}

const KEPT = "texlate.followed-topics";
/** 一个都没有收藏时先给这几个 */
const COMMON = [
    "cs.CL",
    "vision-language-models",
    "agents",
    "inference-optimization",
    "reinforcement-learning",
    "video-understanding",
];
/** 名字里没有、但常这样叫的 */
const ALIASES: Record<string, string> = {
    "cs.CL": "LLM NLP",
    "vision-language-models": "VLM",
    agents: "Agent",
};

function stored(): string[] {
    try {
        const list: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
        return Array.isArray(list)
            ? list.filter((one) => one + "" === one)
            : [];
    } catch {
        return [];
    }
}

const [catalog, setCatalog] = createSignal<Catalog>();
/** 目录没有取到 */
const [missing, setMissing] = createSignal(false);
const [kept, setKept] = createSignal(stored());
export { catalog, missing };

const read = (topic: DiscoverTopic): Topic => {
    const { value, label } = topic;
    const name = topicLabel(topic);
    const words = `${value} ${label}`.replaceAll("-", " ");
    const alias = ALIASES[value] ?? "";
    return { value, name, text: searchText(`${name} ${words} ${alias}`) };
};

let asked: Promise<void> | undefined;
export function loadTopics(): Promise<void> {
    setMissing(false);
    asked ??= api
        .discoverTopics()
        .then((categories) => {
            const byName = (a: Topic, b: Topic) => a.name.localeCompare(b.name);
            const all = (part: "subcategories" | "custom_categories") =>
                categories.flatMap((one) => one[part].map(read)).sort(byName);
            setCatalog({
                themes: all("custom_categories"),
                fields: all("subcategories"),
            });
        })
        .catch(() => {
            asked = undefined;
            setMissing(true);
        });
    return asked;
}

const find = (value: string): Topic | undefined => {
    const list = catalog();
    return (
        list?.themes.find((one) => one.value === value) ??
        list?.fields.find((one) => one.value === value)
    );
};
export const topicName = (value: string): string =>
    find(value)?.name ?? topicLabel({ value, label: value });

export const isKept = (value: string): boolean => kept().includes(value);
/** 收藏一个方向，再按一次取消 */
export function toggleKept(value: string): void {
    const next = isKept(value)
        ? kept().filter((one) => one !== value)
        : [...kept(), value];
    setKept(next);
    try {
        localStorage.setItem(KEPT, JSON.stringify(next));
    } catch {
        // 存不下时只在这次会话里记得
    }
}

const named = (values: readonly string[]): Topic[] =>
    values.flatMap((value) => find(value) ?? []);
export const keptTopics = (): Topic[] => named(kept());
export const commonTopics = (): Topic[] => named(COMMON);
