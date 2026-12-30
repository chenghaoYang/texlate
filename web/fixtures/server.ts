// 界面开发用的探索接口样例：VITE_EXPLORE_FIXTURES=1 时由 Vite 直接应答，
// 其余接口照常转发给后端。样例只含公开论文与标注「示例数据」的数字，不进入构建产物。
// 网址里加 ?fx=状态 可以看少见的情形，如 http://localhost:5201/?fx=empty#/discover：
//   empty 论文库为空   few 只有两三篇   first 今天这一期还没排好   stuck 怎么排都没成
//   writing 正在撰写   failed 没有写成   agreed 已同意每天撰写   down 服务没有响应
// 加 ?atlas=live 或 ?asks=live 时，地图或提问改由后端真正回答。

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type {
    AskRequest,
    Job,
    PaperDetail,
    Profile,
    ProfileAction,
    SavedPapers,
    Theme,
    TodayAction,
    TodayState,
} from "../src/api/types.ts";
import { askSamples } from "./asks.ts";
import { atlasSample } from "./atlasSample.ts";
import { FIGURES } from "./figures.ts";
import { tableWith } from "./passages.ts";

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

const HUES = [255, 45, 165, 85, 350, 145, 295, 25];

/** 照接口的含义改画像。移除的方向收进 gone，按名字或编号加回来时设置都还在 */
function edited(profile: Profile, body: ProfileAction, gone: Theme[]): Profile {
    const { action, theme_id: id, name, weight } = body;
    const auto = load<Profile>("profile").themes;
    let themes = profile.themes;
    if (action === "add" && name) {
        const back = gone.findIndex(
            (one) => one.id === id || one.name === name,
        );
        const uses = (hue: number) =>
            themes.filter((theme) => theme.hue === hue).length;
        const [theme] =
            back < 0
                ? [
                      {
                          id: `own-${Date.now()}`,
                          name,
                          name_en: "",
                          summary: "",
                          keywords: [],
                          queries: [name],
                          questions: [],
                          weight: 0.7,
                          tuned: false,
                          trend: null,
                          pinned: false,
                          muted: false,
                          hue: HUES.toSorted((a, b) => uses(a) - uses(b))[0],
                          papers: [],
                          months: [],
                      },
                  ]
                : gone.splice(back, 1);
        if (!themes.some((one) => one.name === name))
            themes = [...themes, theme];
    }
    const change: Partial<Record<typeof action, Partial<Theme>>> = {
        pin: { pinned: true },
        unpin: { pinned: false },
        mute: { muted: true },
        unmute: { muted: false },
        rename: { name },
        weight: {
            weight: weight ?? auto.find((one) => one.id === id)?.weight ?? 0.7,
            tuned: weight != null,
        },
    };
    if (action === "remove") {
        gone.push(...themes.filter((theme) => theme.id === id));
        themes = themes.filter((theme) => theme.id !== id);
    }
    return {
        ...profile,
        themes: themes
            .map((theme) =>
                theme.id === id ? { ...theme, ...change[action] } : theme,
            )
            .toSorted(
                (a, b) =>
                    +a.muted - +b.muted ||
                    +b.pinned - +a.pinned ||
                    b.weight - a.weight,
            ),
    };
}

const WRITING = [
    "读取论文库",
    "查找新论文",
    "挑选与排序",
    "Claude 正在撰写",
    "核对引文",
];

/** 按本机规则重排只要一秒 */
const LOCAL = ["读取论文库"];

/** 接口拒绝时说的话 */
class Refusal {
    readonly code = "not_ready";
    readonly detail: string;
    constructor(detail: string) {
        this.detail = detail;
    }
}

/** query 是接口自己的参数，page 是发出请求的页面的参数，fx 是其中要看的状态 */
interface Visit {
    fx: string;
    query: URLSearchParams;
    page: URLSearchParams;
}

/**
 * 这次请求归真正的后端回答。请求体读过一遍就没法再转发，写操作会一直等下去，
 * 所以要在读之前判断。
 */
const isLive = (url: string, fx: string, page: URLSearchParams): boolean =>
    (/^\/api\/(tasks|library)$/.test(url) && fx !== "empty") ||
    ["atlas", "asks"].some(
        (name) =>
            url.startsWith(`/api/explore/${name}`) && page.get(name) === "live",
    );

export function exploreFixtures(): Plugin {
    let building = 0;
    let steps = WRITING;
    let consent = false;
    let naming = 0;
    let sorting = 0;
    let saved = load<SavedPapers>("saved");
    let profile = load<Profile>("profile");
    const gone: Theme[] = [];
    const asks = askSamples(load);

    const today = (fx: string, date: string): TodayState => {
        const state = load<TodayState>("today");
        const edition = state.edition!;
        state.consent = consent || fx === "agreed";
        state.job = job(building, steps, steps === LOCAL ? 1000 : undefined);
        // 写完后是新的一期：次序变了，时间也更新
        if (building && state.job.status === "idle") {
            edition.built_at = building / 1000;
            edition.stories.push(...edition.stories.splice(0, 3));
        }
        if (date && date !== edition.date) {
            edition.date = date;
            edition.stories.reverse();
        }
        // 每次重新载入都从头来：刚排过的才算有
        const unmade =
            state.job.status === "running" || Date.now() - building > 10_000;
        if (/^(empty|stuck)$/.test(fx) || (fx === "first" && unmade))
            return { ...state, edition: null, dates: [] };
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
                error: "Codex 额度用完了，1 月 5 日 07:43 恢复",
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
                    if (fx === "stuck")
                        return new Refusal(
                            "论文库正在整理，还读不出来。过一会儿再试。",
                        );
                    building = Date.now();
                    steps = body.mode === "local" ? LOCAL : WRITING;
                    consent = body.consent ?? consent;
                }
                return today(fx, query.get("date") ?? "");
            },
        ],
        [
            /^\/api\/(tasks|library)$/,
            ([, name]) => (name === "tasks" ? [] : { groups: [], papers: {} }),
        ],
        [
            /^\/api\/explore\/profile/,
            (_, method, body: ProfileAction, { fx }) => {
                if (method === "POST") profile = edited(profile, body, gone);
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
            /^\/api\/task\/t_fx\w+\/passage\/table/,
            (_, _method, _body, { query }) =>
                tableWith(Number(query.get("page")), query.getAll("quote")),
        ],
        [
            /^\/api\/explore\/atlas/,
            (_, method, _body, { page }) => {
                const want = page.get("atlas");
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
            /^\/api\/explore\/asks\/([\w-]+)\/(stop|resume|restore)/,
            ([, id, act]) => asks[act as "stop" | "resume" | "restore"](id),
        ],
        [
            /^\/api\/explore\/asks\/suggestions$/,
            (_, _method, _body, { query }) => asks.ideas(query.getAll("scope")),
        ],
        [
            /^\/api\/explore\/asks\/([\w-]+)/,
            ([, id], method) =>
                method === "DELETE" ? asks.remove(id) : asks.get(id),
        ],
        [
            /^\/api\/explore\/asks/,
            (_, method, body: AskRequest, { fx }) =>
                method === "POST"
                    ? asks.ask(body)
                    : fx === "empty"
                      ? { threads: [], suggestions: [], papers: {} }
                      : asks.all(),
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
                const answer = (body: unknown) => {
                    if (body instanceof Refusal) res.statusCode = 503;
                    res.setHeader("content-type", "application/json");
                    res.end(JSON.stringify(body));
                };
                if (fx === "down")
                    return answer(new Refusal("本机服务没有响应"));
                if (isLive(url, fx, page)) return next();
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
                    answer(body);
                });
            });
        },
    };
}
