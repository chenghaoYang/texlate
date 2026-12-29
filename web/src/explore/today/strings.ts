import { pick } from "../../i18n/pick";

/** 本机助手的名字，两种语言写法相同 */
const AGENTS: Record<string, string> = {
    claude: "Claude",
    codex: "Codex",
    agy: "Antigravity",
    zcode: "ZCode",
};
export const agentName = (agent: string): string => AGENTS[agent] ?? agent;

export const s = pick(
    {
        title: "今日",
        interests: "我的兴趣",
        past: "往期",
        rebuild: "重新编排",
        today: "回到今天",
        open: (title: string) => `打开故事：${title}`,
        ask: "去提问",
        cited: (n: number) => `你库里 ${n} 篇都引用了它`,
        read: "阅读",
        minutes: (n: number) => `约 ${n} 分钟`,
        byAgent: (name: string) => `${name} 撰写`,
        byLocal: "本机按你的论文库编排",
    },
    {
        title: "Today",
        interests: "My interests",
        past: "Past issues",
        rebuild: "Rebuild",
        today: "Back to today",
        open: (title: string) => `Open story: ${title}`,
        ask: "Ask about it",
        cited: (n: number) => `Cited by ${n} papers in your library`,
        read: "Read",
        minutes: (n: number) => `${n} min`,
        byAgent: (name: string) => `Written by ${name}`,
        byLocal: "Compiled on this Mac from your library",
    },
);
