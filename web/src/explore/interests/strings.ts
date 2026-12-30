import { pick } from "../../i18n/pick";

export const s = pick(
    {
        followed: (name: string) => `已关注「${name}」`,
        followedAll: (n: number) => `已关注${n}个方向`,
        already: (name: string) => `「${name}」已经在你的方向里`,
        unfollowed: (name: string) => `不再关注「${name}」`,
        muted: (name: string) => `已静音「${name}」`,
        unmuted: (name: string) => `已恢复「${name}」`,
    },
    {
        followed: (name: string) => `Following ${name}`,
        followedAll: (n: number) => `Following ${n} topics`,
        already: (name: string) => `You already follow ${name}`,
        unfollowed: (name: string) => `Stopped following ${name}`,
        muted: (name: string) => `Muted ${name}`,
        unmuted: (name: string) => `Unmuted ${name}`,
    },
);
