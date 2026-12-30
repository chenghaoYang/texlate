// _directionkit —— 照 server/explore/profile.py 答复的画像：移除过的按名字或编号恢复，
// 静音的排在最后。要让它慢一点或答不上来，用返回的 edit 改。

import { vi } from "vitest";
import {
    api,
    type PaperCard,
    type Profile,
    type ProfileAction,
    type Theme,
} from "../api/client";

export const theme = (id: string, over: Partial<Theme> = {}): Theme => ({
    id,
    name: id,
    name_en: "",
    summary: "",
    keywords: [],
    queries: [],
    questions: [],
    weight: 0.5,
    tuned: false,
    trend: null,
    pinned: false,
    muted: false,
    hue: 255,
    papers: [],
    months: [],
    ...over,
});

export function directionServer(
    themes: Theme[] = [],
    papers: PaperCard[] = [],
) {
    const data = { themes: [...themes], removed: [] as Theme[] };
    const first = new Map(themes.map(({ id, weight }) => [id, weight]));
    const actions: ProfileAction[] = [];
    const answer = (): Profile =>
        structuredClone({
            themes: data.themes.toSorted(
                (a, b) =>
                    +a.muted - +b.muted ||
                    +b.pinned - +a.pinned ||
                    b.weight - a.weight,
            ),
            papers: Object.fromEntries(papers.map((one) => [one.key, one])),
            signals: {
                papers: 3,
                insights: 3,
                groups: 1,
                opened: 2,
                saved: 0,
                feedback: 0,
            },
            updated_at: 1,
            agent: "",
            model: "",
            job: { status: "idle" as const, stage: "", progress: 0, error: "" },
        });
    const put = (id: string, next: Partial<Theme>) => {
        data.themes = data.themes.map((one) =>
            one.id === id ? { ...one, ...next } : one,
        );
    };
    const apply = ({
        action,
        theme_id: id = "",
        name = "",
        weight,
    }: ProfileAction) => {
        if (action === "add") {
            const old = data.removed.find(
                (one) => one.id === id || one.name === name,
            );
            data.removed = data.removed.filter((one) => one !== old);
            if (old) data.themes.push(old);
            else if (!data.themes.some((one) => one.name === name))
                data.themes.push(
                    theme(`own-${name}`, {
                        name,
                        weight: 0.7,
                        queries: [name],
                    }),
                );
        }
        if (action === "remove") {
            data.removed.push(...data.themes.filter((one) => one.id === id));
            data.themes = data.themes.filter((one) => one.id !== id);
        }
        if (action === "mute" || action === "unmute")
            put(id, { muted: action === "mute" });
        if (action === "pin" || action === "unpin")
            put(id, { pinned: action === "pin" });
        if (action === "rename") put(id, { name });
        // 交还给论文库时回到原来的权重
        if (action === "weight")
            put(id, {
                weight: weight ?? first.get(id) ?? 0.7,
                tuned: weight != null,
            });
    };
    const read = vi
        .spyOn(api, "profile")
        .mockImplementation(() => Promise.resolve(answer()));
    const edit = vi.spyOn(api, "editProfile").mockImplementation((action) => {
        actions.push(action);
        apply(action);
        return Promise.resolve(answer());
    });
    return { data, actions, read, edit };
}
