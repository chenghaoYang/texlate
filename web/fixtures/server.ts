// 界面开发用的探索接口样例：VITE_EXPLORE_FIXTURES=1 时由 Vite 直接应答，
// 其余接口照常转发给后端。样例只含公开论文与标注「示例数据」的数字，不进入构建产物。
// 网址里加 ?fx=状态 可以看少见的情形，如 http://localhost:5201/?fx=empty#/discover：
//   empty 论文库为空   few 只有两三篇   writing 正在撰写   failed 没有写成
//   agreed 已同意每天撰写   down 服务没有响应

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type {
    AskThread,
    Job,
    PaperDetail,
    Profile,
    ProfileAction,
    SavedPapers,
    TodayAction,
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

/** 照接口的含义改画像；新方向从关键词起步，没有论文和走势 */
function edited(profile: Profile, body: ProfileAction): Profile {
    const { action, theme_id: id, name, weight } = body;
    if (action === "add")
        profile = {
            ...profile,
            themes: [
                ...profile.themes,
                {
                    ...profile.themes[0],
                    id: `own-${profile.themes.length}`,
                    name: name ?? "",
                    name_en: name ?? "",
                    summary: "",
                    keywords: [name ?? ""],
                    questions: [],
                    weight: 0.5,
                    trend: "new",
                    pinned: false,
                    hue: 25,
                    papers: [],
                    months: [],
                },
            ],
        };
    return {
        ...profile,
        themes: profile.themes.flatMap((theme) => {
            if (theme.id !== id) return theme;
            if (action === "remove") return [];
            return {
                ...theme,
                name: action === "rename" ? (name ?? theme.name) : theme.name,
                weight:
                    action === "weight"
                        ? (weight ?? theme.weight)
                        : theme.weight,
                pinned:
                    action === "pin" || (action !== "unpin" && theme.pinned),
                muted:
                    action === "mute" || (action !== "unmute" && theme.muted),
            };
        }),
    };
}

const WRITING = [
    "读取论文库",
    "查找新论文",
    "挑选与排序",
    "Claude 正在撰写",
    "核对引文",
];

/** query 是接口自己的参数，page 是发出请求的页面的参数，fx 是其中要看的状态 */
interface Visit {
    fx: string;
    query: URLSearchParams;
    page: URLSearchParams;
}

export function exploreFixtures(): Plugin {
    let building = 0;
    let consent = false;
    let naming = 0;
    let sorting = 0;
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

    const today = (fx: string, date: string): TodayState => {
        const state = load<TodayState>("today");
        const edition = state.edition!;
        state.consent = consent || fx === "agreed";
        state.job = job(building, WRITING);
        // 写完后是新的一期：次序变了，时间也更新
        if (building && state.job.status === "idle") {
            edition.built_at = building / 1000;
            edition.stories.push(...edition.stories.splice(0, 3));
        }
        if (date && date !== edition.date) {
            edition.date = date;
            edition.stories.reverse();
        }
        if (fx === "empty") return { ...state, edition: null, dates: [] };
        if (fx === "few") {
            edition.stories = edition.stories.slice(5);
            edition.shelves = edition.shelves.slice(0, 1);
        }
        if (fx === "writing")
            state.job = {
                status: "running",
                stage: WRITING[3],
                progress: 0.62,
                error: "",
            };
        if (fx === "failed")
            state.job = {
                status: "error",
                stage: "",
                progress: 0,
                error: "Claude Code 还没有登录。在终端运行 claude 登录后再试。",
            };
        return state;
    };

    const routes: [
        RegExp,
        (m: RegExpExecArray, method: string, body: never, at: Visit) => unknown,
    ][] = [
        [
            /^\/api\/explore\/today/,
            (_, method, body: TodayAction, { fx, query }) => {
                if (method === "POST") {
                    building = Date.now();
                    consent = body.consent ?? consent;
                }
                return today(fx, query.get("date") ?? "");
            },
        ],
        [
            /^\/api\/explore\/profile/,
            (_, method, body: ProfileAction, { fx }) => {
                if (method === "POST") profile = edited(profile, body);
                if (body.action === "rebuild") sorting = Date.now();
                return {
                    ...profile,
                    ...(fx === "empty" ? { themes: [], papers: {} } : {}),
                    job: job(sorting, ["归纳研究方向", "Claude 正在归纳"]),
                };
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
            (_, method, _body, { page }) => {
                const want = page.get("atlas");
                if (want === "live") return undefined;
                const sample = atlasSample(want);
                if (sample) return sample;
                if (method === "POST") naming = Date.now();
                const now = job(naming, ["整理论文关系", "正在命名方向"]);
                if (want === "first" && (!naming || now.status === "running"))
                    return { atlas: null, job: now };
                if (now.status === "idle") naming = 0;
                return { ...load<object>("atlas"), job: now };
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
                const [url, search] = (req.url ?? "").split("?");
                const hit = routes.find(([rx]) => rx.test(url));
                if (!hit) return next();
                const page = new URLSearchParams(
                    (req.headers.referer ?? "").split("?")[1],
                );
                const fx = page.get("fx") ?? "";
                if (fx === "down") {
                    res.statusCode = 503;
                    res.setHeader("content-type", "application/json");
                    res.end(
                        JSON.stringify({
                            detail: {
                                code: "not_ready",
                                message: "本机服务没有响应",
                            },
                        }),
                    );
                    return;
                }
                const parts: Buffer[] = [];
                req.on("data", (part: Buffer) => parts.push(part));
                req.on("end", () => {
                    const raw = Buffer.concat(parts).toString() || "{}";
                    const body = hit[1](
                        hit[0].exec(url)!,
                        req.method ?? "GET",
                        JSON.parse(raw) as never,
                        { fx, query: new URLSearchParams(search), page },
                    );
                    if (body === undefined) return next();
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify(body));
                });
            });
        },
    };
}
