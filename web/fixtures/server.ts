// 界面开发用的探索接口样例：VITE_EXPLORE_FIXTURES=1 时由 Vite 直接应答，
// 其余接口照常转发给后端。样例只含公开论文与标注「示例数据」的数字，不进入构建产物。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type {
    AskThread,
    Job,
    PaperDetail,
    Profile,
    SavedPapers,
    TodayState,
} from "../src/api/types.ts";
import { atlasSample } from "./atlasSample.ts";

import { FIGURES } from "./figures.ts";

const dir = path.dirname(fileURLToPath(import.meta.url));
const load = <T>(name: string): T =>
    JSON.parse(readFileSync(path.join(dir, "explore", `${name}.json`), "utf8"));

const IDLE: Job = { status: "idle", stage: "", progress: 0, error: "" };

/** 让后台作业在几秒内走完，便于查看进行中的界面 */
function job(started: number, stages: string[], ms = 1400): Job {
    const step = Math.floor((Date.now() - started) / ms);
    return step >= stages.length
        ? IDLE
        : {
              status: "running",
              stage: stages[step],
              progress: (step + 0.5) / stages.length,
              error: "",
          };
}

export function exploreFixtures(): Plugin {
    let building = 0;
    let naming = 0;
    let saved = load<SavedPapers>("saved");
    let profile = load<Profile>("profile");
    const live = new Map<string, { at: number; thread: AskThread }>();

    /** 回答逐块到达：先走步骤，再每 900 毫秒多一块 */
    const answer = (id: string): AskThread => {
        const entry = live.get(id);
        if (!entry) return { ...load<AskThread>("ask"), id };
        const thread = structuredClone(entry.thread);
        const turn = thread.turns[thread.turns.length - 1];
        const full = load<AskThread>("ask").turns[0];
        const tick = Math.floor((Date.now() - entry.at) / 900);
        const steps = full.steps.slice(0, Math.min(tick + 1, 4));
        const blocks = full.blocks.slice(0, Math.max(0, tick - 3));
        const done = blocks.length === full.blocks.length;
        turn.steps = steps.map((step, i) => ({
            ...step,
            state: done || i < steps.length - 1 ? "done" : "running",
        }));
        turn.blocks = blocks;
        if (turn.status !== "stopped") turn.status = done ? "done" : "running";
        if (done) turn.followups = full.followups;
        return thread;
    };

    /** page 是发出请求的页面地址；返回 undefined 时交给后端 */
    const routes: [
        RegExp,
        (m: RegExpExecArray, method: string, body: never, page: URL) => unknown,
    ][] = [
        [
            /^\/api\/explore\/today/,
            (_, method) => {
                if (method === "POST") building = Date.now();
                return {
                    ...load<TodayState>("today"),
                    job: job(building, [
                        "读取论文库",
                        "查找新论文",
                        "挑选与排序",
                        "Claude 正在撰写",
                        "核对引文",
                    ]),
                };
            },
        ],
        [
            /^\/api\/explore\/profile/,
            (
                _,
                method,
                body: { action: string; theme_id: string; weight: number },
            ) => {
                if (method === "POST")
                    profile = {
                        ...profile,
                        themes: profile.themes
                            .filter(
                                (x) =>
                                    body.action !== "remove" ||
                                    x.id !== body.theme_id,
                            )
                            .map((x) =>
                                x.id !== body.theme_id
                                    ? x
                                    : {
                                          ...x,
                                          weight:
                                              body.action === "weight"
                                                  ? body.weight
                                                  : x.weight,
                                          pinned:
                                              body.action === "pin" ||
                                              (body.action !== "unpin" &&
                                                  x.pinned),
                                          muted:
                                              body.action === "mute" ||
                                              (body.action !== "unmute" &&
                                                  x.muted),
                                      },
                            ),
                    };
                return profile;
            },
        ],
        [
            /^\/api\/explore\/(?:saved|feedback)/,
            (_, method, body: { key: string; signal: string }) => {
                if (method === "POST") {
                    const rest = saved.papers.filter((p) => p.key !== body.key);
                    const all = load<TodayState>("today").edition?.papers ?? {};
                    if (body.signal === "save" && all[body.key])
                        rest.unshift({ ...all[body.key], saved: true });
                    saved = {
                        papers: body.signal === "open" ? saved.papers : rest,
                    };
                }
                return saved;
            },
        ],
        [
            /^\/api\/explore\/paper\/(.+)$/,
            (m) => {
                const key = decodeURIComponent(m[1]);
                const detail = load<PaperDetail>("paper");
                const card = load<TodayState>("today").edition?.papers[key];
                // 论文库里的论文没有样例，交给后端回答
                return card
                    ? { ...detail, paper: card }
                    : key === detail.paper.key
                      ? detail
                      : undefined;
            },
        ],
        [/^\/api\/task\/t_fx\w+\/figures/, () => ({ figures: FIGURES })],
        [
            /^\/api\/explore\/atlas/,
            (_, method, _body, page) => {
                const want = page.searchParams.get("atlas");
                if (want === "live") return undefined;
                const sample = atlasSample(want);
                if (sample) return sample;
                if (method === "POST") naming = Date.now();
                return {
                    ...load<object>("atlas"),
                    job: job(naming, ["整理论文关系", "Claude 正在命名星群"]),
                };
            },
        ],
        [
            /^\/api\/explore\/asks\/([\w-]+)\/stop/,
            (m) => {
                const entry = live.get(m[1]);
                const thread = answer(m[1]);
                const turn = thread.turns[thread.turns.length - 1];
                turn.status = "stopped";
                if (entry) entry.thread = thread;
                return thread;
            },
        ],
        [/^\/api\/explore\/asks\/([\w-]+)/, (m) => answer(m[1])],
        [
            /^\/api\/explore\/asks/,
            (_, method, body: { question: string; scope: string[] }) => {
                if (method !== "POST") return load("asks");
                const id = `fx-${Date.now().toString(36)}`;
                const base = load<AskThread>("ask");
                live.set(id, {
                    at: Date.now(),
                    thread: {
                        ...base,
                        id,
                        title: body.question,
                        scope: body.scope,
                        turns: [
                            {
                                ...base.turns[0],
                                question: body.question,
                                status: "running",
                                steps: [],
                                blocks: [],
                                followups: [],
                                finished_at: null,
                            },
                        ],
                    },
                });
                return answer(id);
            },
        ],
    ];

    return {
        name: "texlate-explore-fixtures",
        apply: "serve",
        configureServer(server) {
            if (process.env.VITE_EXPLORE_FIXTURES !== "1") return;
            server.middlewares.use((req, res, next) => {
                const url = (req.url ?? "").split("?")[0];
                const hit = routes.find(([rx]) => rx.test(url));
                if (!hit) return next();
                const parts: Buffer[] = [];
                req.on("data", (part: Buffer) => parts.push(part));
                req.on("end", () => {
                    const raw = Buffer.concat(parts).toString() || "{}";
                    const body = hit[1](
                        hit[0].exec(url)!,
                        req.method ?? "GET",
                        JSON.parse(raw) as never,
                        new URL(req.headers.referer ?? "http://localhost"),
                    );
                    if (body === undefined) return next();
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify(body));
                });
            });
        },
    };
}
