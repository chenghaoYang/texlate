// 提问的样例应答：步骤和内容陆续到达，能追问、停下、重答、删除与找回；一次只答一个，
// 别的排队。问题里带「失败」或「找不到」可以看那两种情形，带「全部」会把每种块都答一遍。

import type {
    AskList,
    AskRequest,
    AskThread,
    AskTurn,
} from "../src/api/types.ts";

/** 每过这么久多一步或多一块 */
const TICK_MS = 900;
/** 第一问的内容，之后每次追问换一组 */
const PARTS = [
    ["prose", "stats", "lines", "flow", "table", "callout", "papers"],
    ["prose", "heatmap", "quote", "callout"],
    ["prose", "explorer", "timeline"],
    ["prose", "scatter", "tree"],
];

interface Run {
    at: number;
    script: AskTurn;
    /** 答到一半会不会出错；接着写的那次不会 */
    fails: boolean;
}

export function askSamples(load: <T>(name: string) => T) {
    const sample = load<AskThread>("ask");
    const [full] = sample.turns;
    const pick = (types: readonly string[]) =>
        full.blocks.filter((block) => types.includes(block.type));
    const turn = (question: string, nth: number, over = {}): AskTurn => ({
        ...structuredClone(full),
        question,
        blocks: question.includes("全部")
            ? full.blocks
            : question.includes("找不到")
              ? []
              : pick(PARTS[nth % PARTS.length]),
        ...over,
    });

    const list = load<AskList>("asks");
    const threads = new Map<string, AskThread>([[sample.id, sample]]);
    for (const { id, title, updated_at } of list.threads)
        if (!threads.has(id))
            threads.set(id, {
                ...sample,
                id,
                title,
                updated_at,
                turns: [title, ...full.followups.slice(0, 2)].map(
                    (question, i) => turn(question, i),
                ),
            });
    const gone = new Map<string, AskThread>();
    const runs = new Map<string, Run>();

    /** 把正在答的一问推进到此刻 */
    const advance = (id: string): AskThread | undefined => {
        const thread = threads.get(id);
        const run = runs.get(id);
        const now = thread?.turns.at(-1);
        if (!thread || !run || !now) return thread;
        const { steps, blocks, followups, question } = run.script;
        const tick = Math.floor((Date.now() - run.at) / TICK_MS);
        if (tick < 0) return thread;
        const { fails } = run;
        const shown = Math.max(0, tick - steps.length);
        const ended = shown >= (fails ? 3 : blocks.length + 1);
        now.status = !ended ? "running" : fails ? "error" : "done";
        now.steps = steps.slice(0, tick + 1).map((step, i) => ({
            ...step,
            state:
                ended || i < Math.min(tick, steps.length - 1)
                    ? step.state
                    : "running",
        }));
        now.blocks = blocks.slice(0, fails ? Math.min(shown, 2) : shown);
        if (ended) {
            runs.delete(id);
            now.finished_at = Date.now() / 1000;
            now.followups = fails ? [] : followups;
            now.dropped = fails ? 0 : run.script.dropped;
            now.error = fails
                ? "Claude Code 还没有登录。在终端运行 claude 登录后再试。"
                : question.includes("找不到")
                  ? "你库里的论文都没有谈到这个问题，网上也没有搜到合适的。"
                  : "";
            if (question.includes("找不到")) now.status = "error";
            thread.updated_at = now.finished_at;
        }
        return thread;
    };

    const all = (): AskList => ({
        suggestions: list.suggestions,
        papers: sample.papers,
        threads: [...threads.keys()]
            .map((id) => advance(id)!)
            .sort((a, b) => b.updated_at - a.updated_at)
            .map(({ id, title, turns, updated_at }) => ({
                id,
                title,
                turns: turns.length,
                status: turns.at(-1)!.status,
                updated_at,
            })),
    });

    const ask = ({ question, thread_id, scope }: AskRequest): AskThread => {
        const id = thread_id || `fx-${Date.now().toString(36)}`;
        const thread: AskThread = advance(id) ?? {
            ...sample,
            id,
            title: question,
            turns: [],
        };
        const last = thread.turns.at(-1);
        // 上一问没答成时再问同一句，就地重答
        if (
            last?.question === question &&
            /^(error|stopped)$/.test(last.status)
        )
            thread.turns.pop();
        const script = turn(question, thread.turns.length);
        const busy = [...runs.values()].map(
            (run) =>
                run.at +
                (run.script.steps.length + run.script.blocks.length + 1) *
                    TICK_MS,
        );
        const at = Math.max(Date.now(), ...busy);
        thread.turns.push({
            ...script,
            status: "queued",
            steps: [],
            blocks: [],
            followups: [],
            missing: [],
            dropped: 0,
            started_at: Date.now() / 1000,
            finished_at: null,
        });
        thread.scope = scope ?? [];
        thread.updated_at = Date.now() / 1000;
        threads.set(id, thread);
        runs.set(id, { at, script, fails: question.includes("失败") });
        return advance(id)!;
    };

    /** 从停下的地方接着来，已有的内容不动 */
    const resume = (id: string): AskThread | undefined => {
        const thread = threads.get(id);
        const last = thread?.turns.at(-1);
        if (!thread || !last || !/^(error|stopped)$/.test(last.status))
            return thread;
        const script = turn(last.question, thread.turns.length - 1);
        const spent = (last.finished_at ?? last.started_at) - last.started_at;
        last.started_at = Date.now() / 1000 - spent;
        last.finished_at = null;
        last.error = "";
        const done = last.blocks.length
            ? script.steps.length + last.blocks.length
            : Math.max(0, last.steps.length - 1);
        const at = Date.now() - done * TICK_MS;
        runs.set(id, { at, script, fails: false });
        return advance(id);
    };

    const stop = (id: string): AskThread | undefined => {
        const thread = advance(id);
        if (runs.delete(id)) {
            const now = thread!.turns.at(-1)!;
            now.status = "stopped";
            now.finished_at = Date.now() / 1000;
            for (const step of now.steps) step.state = "done";
        }
        return thread;
    };

    const move = (
        id: string,
        from: Map<string, AskThread>,
        to: Map<string, AskThread>,
    ): AskList => {
        const thread = from.get(id);
        if (thread) to.set(id, thread);
        from.delete(id);
        return all();
    };

    return {
        all,
        ask,
        stop,
        resume,
        get: advance,
        remove: (id: string) => {
            stop(id);
            return move(id, threads, gone);
        },
        restore: (id: string) => move(id, gone, threads),
    };
}
