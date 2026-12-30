// 内容块的样例：每种块至少三组——平常的、极端的、缺东西的。陈列页拿来看，测试拿来跑。
// 数字都是编的，只用来核对版面，不代表任何论文的结果。

import type { Block, Cite } from "../api/client";

type Of<T extends Block["type"]> = Extract<Block, { type: T }>;
export interface Sample<T extends Block["type"] = Block["type"]> {
    /** 这一组要看的是什么 */
    what: string;
    block: Of<T>;
}
type Samples = { [T in Block["type"]]: Sample<T>[] };

const SNELL = "task:t_fx240803314";
const COT = "task:t_fx220111903";
const VOTE = "arxiv:2203.11171";
const S1 = "arxiv:2501.19393";
const STEP = "arxiv:2305.20050";
const TREE = "arxiv:2305.10601";

/** 一句引文，方括号圈出它替谁作证的那几个数 */
const cite = (
    page: number,
    marked: string,
    more: Partial<Cite> = {},
): Cite => ({
    paper: SNELL,
    page,
    quote: marked.replace(/[[\]]/g, ""),
    found: true,
    numbers: true,
    said: [...marked.matchAll(/\[(.+?)\]/g)].map(([, text]) => ({
        text,
        written: text,
        why: "",
    })),
    ...more,
});
const LONG =
    "Scaling LLM test-time compute optimally can be more effective than scaling model parameters";
type Said = Cite["said"][number];
/** 引文在，数却和它对不上：哪个数，怎样对不上，引文里写的是什么 */
const loose = (
    page: number,
    quote: string,
    ...said: [text: string, why: Said["why"], written?: string][]
) =>
    cite(page, quote, {
        numbers: false,
        said: said.map(([text, why, written = ""]) => ({ text, written, why })),
    });
/** 没在原文里找到；quote 是助手自己写的那句，也可能没写 */
const lost = (quote = ""): Cite => ({
    paper: quote && SNELL,
    page: null,
    quote,
    found: false,
    numbers: false,
    said: [],
});

type Bar = Of<"bars">["items"][number];
const bar = (label: string, value: number, more: Partial<Bar> = {}): Bar => ({
    label,
    value,
    group: "",
    highlight: false,
    cite: null,
    ...more,
});
const bars = (more: Partial<Of<"bars">>): Of<"bars"> => ({
    type: "bars",
    title: "",
    unit: "",
    better: "",
    items: [],
    note: "",
    omitted: 0,
    ...more,
});

type Line = Of<"lines">["series"][number];
const line = (
    name: string,
    points: [number | string, number][],
    highlight = false,
): Line => ({ name, points: points.map(([x, y]) => ({ x, y })), highlight });
const lines = (more: Partial<Of<"lines">>): Of<"lines"> => ({
    type: "lines",
    title: "",
    x_label: "",
    y_label: "",
    x_scale: "linear",
    series: [],
    note: "",
    cite: null,
    omitted: 0,
    ...more,
});

type Point = Of<"scatter">["points"][number];
const point = (
    label: string,
    x: number,
    y: number,
    more: Partial<Point> = {},
): Point => ({
    label,
    x,
    y,
    size: 1,
    paper: "",
    highlight: false,
    cite: null,
    ...more,
});

type Cell = Of<"table">["rows"][number]["cells"][number];
const cell = (text: string, more: Partial<Cell> = {}): Cell => ({
    text,
    mark: "",
    cite: null,
    ...more,
});
const mark = (state: Cell["mark"], text = ""): Cell =>
    cell(text, { mark: state });
const row = (label: string, cells: (string | Cell)[], highlight = false) => ({
    label,
    highlight,
    cells: cells.map((item) => (typeof item === "string" ? cell(item) : item)),
});
const column = (
    label: string,
    more: Partial<Of<"table">["columns"][number]> = {},
) => ({ label, paper: "", align: "left" as const, ...more });
const table = (more: Partial<Of<"table">>): Of<"table"> => ({
    type: "table",
    title: "",
    columns: [],
    rows: [],
    note: "",
    omitted: 0,
    ...more,
});

type Kind = Of<"flow">["nodes"][number]["kind"];
const step = (
    id: string,
    kind: Kind,
    label: string,
    detail = "",
    source: Cite | null = null,
) => ({ id, kind, label, detail, cite: source });
/** 「a>b」或「a>b:连线上的字」 */
const edges = (...list: string[]) =>
    list.map((text) => {
        const [, source, target, label = ""] = /^(\w+)>(\w+)(?::(.*))?$/.exec(
            text,
        )!;
        return { source, target, label };
    });
const flow = (more: Partial<Of<"flow">>): Of<"flow"> => ({
    type: "flow",
    title: "",
    nodes: [],
    edges: [],
    note: "",
    ...more,
});

type Twig = Of<"tree">["root"];
const twig = (
    label: string,
    detail = "",
    children: Twig[] = [],
    paper = "",
    source: Cite | null = null,
): Twig => ({ label, detail, paper, cite: source, children });

type Event = Of<"timeline">["items"][number];
const event = (
    date: string,
    title: string,
    more: Partial<Event> = {},
): Event => ({ date, title, detail: "", paper: "", cite: null, ...more });

const pick = (
    paper: string,
    reason: string,
    source: Cite | null = null,
): Of<"papers">["items"][number] => ({ paper, reason, cite: source });

type Input = Of<"explorer">["inputs"][number];
const input = (
    id: string,
    label: string,
    [min, value, max]: [number, number, number],
    more: Partial<Input> = {},
): Input => ({
    id,
    label,
    min,
    max,
    value,
    step: 1,
    unit: "",
    scale: "linear",
    ...more,
});
const explorer = (more: Partial<Of<"explorer">>): Of<"explorer"> => ({
    type: "explorer",
    title: "",
    text: "",
    inputs: [],
    outputs: [],
    x: "",
    y: "",
    cite: null,
    ...more,
});

export const SAMPLES: Samples = {
    prose: [
        {
            what: "平常：段落、列表、加粗、公式与角标",
            block: {
                type: "prose",
                text:
                    "**先看题目难不难。** 简单到中等的题，把算力花在多次尝试和验证上更划算；难题需要更大的模型先具备能力，多想只会重复同样的错。[1]\n\n" +
                    "作者把每道题的预算写成 $N$ 次采样与 $K$ 轮修订，满足 $N \\times K \\le B$，再按难度挑比例：\n\n" +
                    "- **简单题**：全部预算给修订，$K = B$。[2]\n" +
                    "- **中等题**：两者各半，准确率从 44% 升到 63%。[2][3]\n" +
                    "- **难题**：怎么分都没用，换更大的模型。\n\n" +
                    "推断：如果验证器的准确率低于 70%，多采样反而会选错答案。",
                cites: [
                    cite(1, LONG, { numbers: false }),
                    cite(7, "the easy questions benefit more from revisions"),
                    cite(8, "from [44%] to [63%]"),
                ],
            },
        },
        {
            what: "句中的页码标签，中英文各一段",
            block: {
                type: "prose",
                text:
                    "这套方法在 56.0% 的题上拿到奖牌，最强的对照是 37.8%。[1]它还多花了一半的调用费用，每道题的时限两边相同。[2]作者自己提醒，有些题目可能已经出现在训练语料里 [3]，所以分数要打折扣看。难题上差距更大吗？[4]论文没有分开报告。\n\n" +
                    "The method wins a medal on 56.0% of the tasks; the strongest baseline reaches 37.8%. [1] It also spends half as much again on model calls [2], while the time limit is the same for both. The authors warn that some of the competitions may already be in the training data. [3][4]",
                cites: [
                    cite(8, "[56.0%] of tasks"),
                    cite(9, "1.5x the API cost", { paper: VOTE }),
                    cite(12, "may appear in pre-training corpora", {
                        paper: VOTE,
                        numbers: false,
                    }),
                    cite(13, "results by difficulty", {
                        paper: VOTE,
                        numbers: false,
                    }),
                ],
            },
        },
        {
            what: "极端：长英文词、长公式、代码、嵌套列表",
            block: {
                type: "prose",
                text:
                    "### 训练目标\n\n" +
                    "The model is trained with a `KL(π_θ ‖ π_ref)` penalty; see https://example.com/a/very/long/path/that/does/not/break/anywhere/at/all.html for details.\n\n" +
                    "$$\\mathcal{L}(\\theta) = \\mathbb{E}_{(x,y)\\sim\\mathcal{D}}\\left[ -\\log \\pi_\\theta(y \\mid x) + \\beta\\, \\mathrm{KL}\\left(\\pi_\\theta(\\cdot \\mid x) \\,\\|\\, \\pi_{\\text{ref}}(\\cdot \\mid x)\\right) \\right] + \\lambda \\lVert \\theta \\rVert_2^2$$\n\n" +
                    "1. 先冻结 **参考模型**（reference model）；\n" +
                    "2. 再更新策略：\n" +
                    "   - 每步取 256 条；\n" +
                    "   - 梯度裁剪到 1.0。\n\n" +
                    "```\nfor batch in loader:\n    loss = objective(policy, reference, batch, beta=0.1, clip=1.0)\n```",
                cites: [],
            },
        },
        {
            what: "出处的几种情形：核对上、数和引文对不上、没找到",
            block: {
                type: "prose",
                text:
                    "用全部预算时准确率到 71.2%[1]，省下的算力超过 4 倍[2]。" +
                    "换成更小的验证器，准确率降到 68.7%[3]，推理却快了 8.0 倍[4]。" +
                    "作者说训练代码会在年底公开[5]。另一组实验里，三种难度的提升差不多[6]。" +
                    "两处合起来才写全：训练 128.2 小时，多用 1.07% 的显存[7][8]。",
                cites: [
                    cite(9, "reaches [71.2%] accuracy on MATH-500"),
                    cite(2, "using more than 4× less compute", {
                        said: [{ text: "4 倍", written: "4×", why: "" }],
                    }),
                    loose(11, "a smaller verifier performs almost as well", [
                        "68.7%",
                        "absent",
                    ]),
                    loose(
                        12,
                        "it processes 512 tokens per batch, a gain of 8.0% over 18.0%",
                        ["8.0 倍", "unit", "8.0%"],
                    ),
                    lost("The training code will be released by the year end."),
                    lost(),
                    cite(4, "[1.07%] more memory"),
                    cite(6, "It takes 128.2 GPU hours.", {
                        said: [
                            { text: "128.2 小时", written: "128.2", why: "" },
                        ],
                    }),
                ],
            },
        },
        {
            what: "缺：角标没有对应出处、公式写错、夹带 HTML",
            block: {
                type: "prose",
                text:
                    "这句话的角标没有出处 [4]，这个公式少了括号 $\\frac{1}{2$，" +
                    "这里混进了 <script>alert(1)</script> 和 <b>标签</b>，价格是 $5 和 $6。",
                cites: [],
            },
        },
    ],

    stats: [
        {
            what: "平常：三个数字，都有对照",
            block: {
                type: "stats",
                omitted: 0,
                title: "",
                items: [
                    {
                        value: "4×",
                        label: "同等准确率下省下的算力",
                        unit: "",
                        note: "相对每题固定采样 64 次",
                        cite: cite(2, "using more than [4×] less compute"),
                    },
                    {
                        value: "71.2",
                        label: "MATH-500 准确率",
                        unit: "%",
                        note: "同一模型直接回答时为 44.0%",
                        cite: cite(9, "reaches [71.2%] accuracy on MATH-500"),
                    },
                    {
                        value: "1000",
                        label: "训练样本",
                        unit: "条",
                        note: "",
                        cite: null,
                    },
                ],
            },
        },
        {
            what: "只有一个数字",
            block: {
                type: "stats",
                omitted: 0,
                title: "推理快了一倍多，质量没掉",
                items: [
                    {
                        value: "2.3×",
                        label: "推理提速",
                        unit: "",
                        note: "相对自回归解码，batch=1，A100",
                        cite: cite(5, "a [2.3×] speedup over autoregressive"),
                    },
                ],
            },
        },
        {
            what: "四个数字，单位长短不一",
            block: {
                type: "stats",
                omitted: 0,
                title: "",
                items: [
                    {
                        value: "35",
                        label: "够用的画面词元",
                        unit: "%",
                        note: "用全部词元时平均分相同",
                        cite: cite(
                            1,
                            "[35%] of the tokens match the full-token baseline",
                        ),
                    },
                    {
                        value: "+4.4",
                        label: "平均分提升",
                        unit: "个百分点",
                        note: "对照同一模型直接抽帧",
                        cite: cite(6, "improves the average by [4.4] points"),
                    },
                    {
                        value: "1000",
                        label: "每题最多思考",
                        unit: "词元",
                        note: "超过就截断，直接要答案",
                        cite: null,
                    },
                    {
                        value: "2.1",
                        label: "端到端提速",
                        unit: "×",
                        note: "A100 单卡，64 帧输入",
                        cite: cite(8, "a [2.1x] end-to-end speedup"),
                    },
                ],
            },
        },
        {
            what: "五个数字",
            block: {
                type: "stats",
                omitted: 0,
                title: "",
                items: [
                    {
                        value: "56.0",
                        label: "拿奖牌比例",
                        unit: "%",
                        note: "最强基线为 37.8%",
                        cite: null,
                    },
                    {
                        value: "60.5",
                        label: "调用费用更高",
                        unit: "美元",
                        note: "最强基线 39.0",
                        cite: null,
                    },
                    {
                        value: "24",
                        label: "每个任务限时",
                        unit: "小时",
                        note: "两边相同",
                        cite: null,
                    },
                    {
                        value: "75",
                        label: "评测任务",
                        unit: "个",
                        note: "来自公开竞赛",
                        cite: null,
                    },
                    {
                        value: "3",
                        label: "重复次数",
                        unit: "次",
                        note: "取平均",
                        cite: null,
                    },
                ],
            },
        },
        {
            what: "出处的几种情形：核对上、数和引文对不上、没找到",
            block: {
                type: "stats",
                omitted: 0,
                title: "",
                items: [
                    {
                        value: "71.2",
                        label: "MATH-500 准确率",
                        unit: "%",
                        note: "同一模型直接回答时为 44.0%",
                        cite: cite(9, "reaches [71.2%] accuracy on MATH-500"),
                    },
                    {
                        value: "212",
                        label: "每题延迟",
                        unit: "ms",
                        note: "单卡，不分批",
                        cite: loose(12, "latency grows with the budget", [
                            "212 ms",
                            "page",
                        ]),
                    },
                    {
                        value: "8.0",
                        label: "批量推理提速",
                        unit: "倍",
                        note: "相对逐条推理",
                        cite: loose(12, "batching yields a gain of 8.0%", [
                            "8.0 倍",
                            "unit",
                            "8.0%",
                        ]),
                    },
                    {
                        value: "38",
                        label: "显存",
                        unit: "GB",
                        note: "推理时的峰值",
                        cite: lost("Peak memory is 38 GB."),
                    },
                ],
            },
        },
        {
            what: "极端：六个数字，长标签与长数值",
            block: {
                type: "stats",
                title: "这一版模型的账本",
                omitted: 2,
                items: [
                    ["1,048,576", "上下文长度", "词元", "上一版为 131,072"],
                    [
                        "−37.5%",
                        "单位词元的训练能耗",
                        "",
                        "同一机房、同样电价下折算",
                    ],
                    [
                        "12.4 ± 0.3",
                        "首字延迟",
                        "ms",
                        "p50，单请求，不含网络往返",
                    ],
                    ["671B", "总参数量", "", ""],
                    [
                        "$5.58M",
                        "最后一次预训练的租卡成本",
                        "",
                        "不含前期实验与数据",
                    ],
                    ["0.0004", "困惑度差异", "", "与全精度相比"],
                ].map(([value, label, unit, note]) => ({
                    value,
                    label,
                    unit,
                    note,
                    cite: null,
                })),
            },
        },
    ],

    bars: [
        {
            what: "平常：一根突出，数值带出处",
            block: bars({
                title: "按难度分配算力，比平均分多对 12 个百分点",
                unit: "%",
                better: "higher",
                note: "MATH-500，同样 64 次采样的预算。",
                items: [
                    bar("直接回答", 44, { cite: cite(9, "[44.0%] without") }),
                    bar("多数投票", 55.5, { cite: cite(9, "voting [55.5%]") }),
                    bar("平均分配", 59.2, { cite: cite(9, "uniform [59.2%]") }),
                    bar("按难度分配", 71.2, {
                        highlight: true,
                        cite: cite(10, "reaches [71.2%]"),
                    }),
                ],
            }),
        },
        {
            what: "数都在同一张表里：停在条上，图下面就是那张表",
            block: bars({
                title: "难题上差得最远：按难度分配多对 17 道",
                unit: "%",
                better: "higher",
                note: "MATH-500 的难题，Llama-3.1-8B。",
                items: [
                    ["直接回答", "Greedy decoding 1 71.3 [21.9] 44.0 8.7 1.2"],
                    [
                        "多数投票",
                        "Majority voting 64 84.0 [31.6] 55.5 17.3 3.1",
                    ],
                    ["平均分配", "Uniform budget 64 86.2 [36.4] 59.2 19.8 3.4"],
                    [
                        "按难度分配",
                        "Budget by difficulty (ours) 64 90.1 [53.8] 71.2 31.5 2.4",
                    ],
                ].map(([label, row]) => {
                    const value = Number(/\[(.+)\]/.exec(row)![1]);
                    return bar(label, value, { cite: cite(9, row) });
                }),
            }),
        },
        {
            what: "分组，越低越好，有一处没对上原文",
            block: bars({
                title: "量化到 4 比特后，延迟降了一半以上",
                unit: "ms",
                better: "lower",
                items: [
                    bar("全精度", 41.3, {
                        group: "7B",
                        cite: cite(4, "[41.3]"),
                    }),
                    bar("8 比特", 27, { group: "7B", cite: cite(4, "[27.0]") }),
                    bar("4 比特", 18.6, {
                        group: "7B",
                        highlight: true,
                        cite: cite(5, "[18.6]"),
                    }),
                    bar("全精度", 212.4, {
                        group: "70B",
                        cite: cite(5, "[212.4]"),
                    }),
                    bar("8 比特", 131.9, { group: "70B" }),
                    bar("4 比特", 88.1, {
                        group: "70B",
                        highlight: true,
                        cite: cite(6, "[88.1]"),
                    }),
                ],
            }),
        },
        {
            what: "几篇论文各引各的，每处都写名字",
            block: bars({
                title: "同一套竞赛题上，三种做法差不到三个百分点",
                unit: "%",
                better: "higher",
                items: [
                    bar("按难度分配算力", 57.8, {
                        highlight: true,
                        cite: cite(9, "[57.8%]"),
                    }),
                    bar("强行多想一会儿", 56.7, {
                        cite: cite(4, "[56.7%]", { paper: S1 }),
                    }),
                    bar("逐步打分", 55.1, {
                        cite: cite(6, "[55.1%]", { paper: STEP }),
                    }),
                ],
            }),
        },
        {
            what: "正负都有",
            block: bars({
                title: "去掉任何一个模块都会掉分，去掉重排反而略升",
                unit: "%",
                better: "higher",
                items: [
                    bar("去掉检索", -8.4),
                    bar("去掉过程验证器", -5.1),
                    bar("去掉自我修订", -1.3),
                    bar("去掉重排", 0.6, {
                        highlight: true,
                        cite: loose(
                            9,
                            "removing the reranker changes accuracy by −0.6%",
                            ["0.6%", "sign", "−0.6%"],
                        ),
                    }),
                ],
            }),
        },
        {
            what: "极端：量级悬殊、名字极长",
            block: bars({
                title: "训练算力差了十二个数量级，这张图只能看出最大的那根有多大，标题本身也特别长，需要折成好几行才放得下",
                unit: "FLOPs",
                items: [
                    bar("AlexNet", 4.7e17),
                    bar(
                        "Mixture-of-Experts-Language-Model-with-Sparse-Attention-671B",
                        3.4e24,
                        { highlight: true },
                    ),
                    bar(
                        "一个名字特别特别长的中文方法，长到两行也写不下还要继续写下去",
                        2.1e23,
                    ),
                    bar("0", 0),
                ],
            }),
        },
        {
            what: "出处的几种情形：核对上、数和引文对不上、没找到",
            block: bars({
                title: "学生模型和教师只差 0.3",
                unit: "FID",
                better: "lower",
                note: "同样的采样步数。",
                items: [
                    bar("教师", 4.3, { cite: cite(6, "Teacher [4.3] 61.2") }),
                    bar("学生", 4.6, {
                        highlight: true,
                        cite: cite(6, "Student (ours) [4.6] 60.9"),
                    }),
                    bar("更小的学生", 5.8, {
                        cite: loose(7, "Student-S is the smallest variant", [
                            "5.8",
                            "page",
                        ]),
                    }),
                    bar("去掉蒸馏", 7.9, {
                        cite: loose(6, "Baseline (no KD) 7.9 55.0", [
                            "7.9",
                            "row",
                            "7.9",
                        ]),
                    }),
                    bar("前人的做法", 9.1, {
                        cite: lost("Prior work reaches 9.1."),
                    }),
                ],
            }),
        },
        {
            what: "二十四根，全部相等的一组",
            block: bars({
                title: "只有五个子任务超过了八成",
                unit: "%",
                better: "higher",
                omitted: 6,
                items: Array.from({ length: 24 }, (_, i) =>
                    bar(`子任务 ${i + 1}`, i < 3 ? 90 : 90 - i * 2.35),
                ),
            }),
        },
    ],

    lines: [
        {
            what: "平常：对数横轴，一条突出",
            block: lines({
                title: "想得越久越准，但小模型在 4K 词元后就不再涨",
                x_label: "思考词元",
                y_label: "准确率 (%)",
                x_scale: "log",
                note: "同一批题目，每点 5 次平均。",
                cite: cite(6, "accuracy plateaus beyond 4096 tokens", {
                    numbers: false,
                }),
                series: [
                    line(
                        "8B",
                        [
                            [256, 38],
                            [512, 45],
                            [1024, 52],
                            [2048, 57],
                            [4096, 59],
                            [8192, 59],
                        ],
                        true,
                    ),
                    line("32B", [
                        [256, 52],
                        [512, 58],
                        [1024, 65],
                        [2048, 71],
                        [4096, 76],
                        [8192, 79],
                    ]),
                    line("70B", [
                        [256, 54],
                        [512, 61],
                        [1024, 69],
                        [2048, 74],
                        [4096, 78],
                        [8192, 82],
                    ]),
                ],
            }),
        },
        {
            what: "按日期，间隔不等，没有突出的一条",
            block: lines({
                title: "开放模型和封闭模型的差距在一年里缩小到两分",
                x_label: "",
                y_label: "MMLU 得分",
                x_scale: "category",
                series: [
                    line("封闭模型", [
                        ["2023-03", 86.4],
                        ["2024-03", 86.8],
                        ["2024-05", 88.7],
                        ["2024-12", 90.8],
                    ]),
                    line("开放模型", [
                        ["2023-02", 63.7],
                        ["2023-07", 68.9],
                        ["2024-04", 82],
                        ["2024-07", 88.6],
                        ["2024-12", 88.5],
                    ]),
                ],
            }),
        },
        {
            what: "四条线互相交叉，没有突出的一条",
            block: lines({
                title: "哪种做法最好，要看肯花多少算力",
                x_label: "采样次数",
                y_label: "准确率 (%)",
                x_scale: "log",
                series: [
                    line("多数投票", [
                        [1, 44],
                        [4, 50],
                        [16, 54],
                        [64, 55.5],
                    ]),
                    line("验证器挑选", [
                        [1, 43],
                        [4, 52.5],
                        [16, 59],
                        [64, 63],
                    ]),
                    line("自我修订", [
                        [1, 48],
                        [4, 54],
                        [16, 53],
                        [64, 51],
                    ]),
                    line("树搜索", [
                        [1, 36],
                        [4, 47],
                        [16, 58],
                        [64, 67],
                    ]),
                ],
            }),
        },
        {
            what: "极端：六条线缠在一起，名字很长，六十个点",
            block: lines({
                title: "六种学习率调度最后收敛到差不多的损失",
                omitted: 3,
                x_label: "训练步数",
                y_label: "损失",
                series: [
                    "cosine with warm restarts",
                    "linear warmup + constant",
                    "one-cycle",
                    "polynomial decay (power 0.9)",
                    "inverse square root",
                    "ReduceLROnPlateau",
                ].map((name, k) =>
                    line(
                        name,
                        Array.from({ length: 60 }, (_, i) => [
                            i * 1000,
                            Number(
                                (
                                    1.8 +
                                    0.03 * k +
                                    6 * Math.exp(-i / (6 + k)) +
                                    0.05 * Math.sin(i * (1 + k * 0.3))
                                ).toFixed(3),
                            ),
                        ]),
                    ),
                ),
            }),
        },
        {
            what: "缺：只有两个点，横坐标对不上，有负数",
            block: lines({
                title: "只有两个点也要能看",
                x_label: "层",
                y_label: "增益",
                series: [
                    line("甲", [
                        [1, -2.5],
                        [2, 3.5],
                    ]),
                    line("乙", [
                        [2, 1],
                        [40, 1],
                    ]),
                ],
            }),
        },
        {
            what: "所有取值都一样，单条线",
            block: lines({
                title: "换温度没有影响",
                x_label: "温度",
                y_label: "准确率 (%)",
                series: [
                    line("模型", [
                        [0.1, 50],
                        [0.5, 50],
                        [1, 50],
                    ]),
                ],
            }),
        },
    ],

    scatter: [
        {
            what: "平常：代价与效果，方向明确",
            block: {
                type: "scatter",
                omitted: 0,
                title: "按难度分配用四分之一的算力拿到同样的准确率",
                x_label: "每题成本 (美元)",
                y_label: "准确率 (%)",
                x_scale: "log",
                note: "",
                points: [
                    point("直接回答", 0.001, 42),
                    point("投票 ×8", 0.008, 55, { paper: VOTE }),
                    point("投票 ×64", 0.064, 63, { paper: VOTE }),
                    point("按难度分配", 0.016, 66, {
                        paper: SNELL,
                        highlight: true,
                    }),
                    point("思维树", 0.12, 61, { paper: TREE }),
                    point("大模型直接回答", 0.05, 58),
                    point("大模型 + 投票", 0.4, 74),
                ],
            },
        },
        {
            what: "方向说不清时不画边界，点大小不同",
            block: {
                type: "scatter",
                omitted: 0,
                title: "层数越深，头的专门化程度越高",
                x_label: "层",
                y_label: "专门化指数",
                x_scale: "linear",
                note: "点的大小是参数量。",
                points: Array.from({ length: 12 }, (_, i) =>
                    point(
                        `第 ${i * 2 + 1} 层`,
                        i * 2 + 1,
                        0.12 + i * 0.05 + (i % 3) * 0.04,
                        {
                            size: 1 + (i % 4) * 3,
                            highlight: i === 9,
                        },
                    ),
                ),
            },
        },
        {
            what: "极端：六十个点挤在一起",
            block: {
                type: "scatter",
                omitted: 12,
                title: "六十个检查点里，十个没有被别的全面超过",
                x_label: "推理延迟 (ms)",
                y_label: "得分",
                x_scale: "linear",
                note: "",
                points: Array.from({ length: 60 }, (_, i) =>
                    point(
                        `checkpoint-${1000 + i * 500}`,
                        20 + ((i * 37) % 61) * 3,
                        40 + ((i * 53) % 47) + ((i * 37) % 61) * 0.3,
                    ),
                ),
            },
        },
        {
            what: "缺：两个点重合，坐标有负数",
            block: {
                type: "scatter",
                omitted: 0,
                title: "两个点落在同一处",
                x_label: "偏差",
                y_label: "方差",
                x_scale: "linear",
                note: "",
                points: [point("甲", -1, 0), point("乙", -1, 0)],
            },
        },
    ],

    heatmap: [
        {
            what: "平常：有一格缺失",
            block: {
                type: "heatmap",
                title: "小模型多采样几次，追得上大四倍的模型",
                x_labels: ["1 次", "4 次", "16 次", "64 次"],
                y_labels: ["3B", "8B", "32B"],
                values: [
                    [38, 46, 52, 53],
                    [49, 58, 64, 66],
                    [61, 67, 71, null],
                ],
                unit: "%",
                note: "",
                cite: cite(8, "Table 3: accuracy by model size", {
                    numbers: false,
                }),
            },
        },
        {
            what: "正负都有，列名很长",
            block: {
                type: "heatmap",
                title: "跨语言迁移：从英语迁到日语反而变差",
                x_labels: [
                    "English",
                    "Chinese (Simplified)",
                    "Japanese",
                    "Korean",
                    "German",
                ],
                y_labels: ["从英语", "从中文", "从日语"],
                values: [
                    [0, 4.2, -3.1, -1.4, 6.8],
                    [2.1, 0, 5.5, 3.2, 0.4],
                    [-0.8, 4.9, 0, 7.7, -2.2],
                ],
                unit: "",
                note: "与只用目标语言训练相比，单位为百分点。",
                cite: null,
            },
        },
        {
            what: "极端：16×16",
            block: {
                type: "heatmap",
                title: "注意力集中在前四个位置和对角线上",
                x_labels: Array.from({ length: 16 }, (_, i) => `${i + 1}`),
                y_labels: Array.from({ length: 16 }, (_, i) => `头 ${i + 1}`),
                values: Array.from({ length: 16 }, (_, y) =>
                    Array.from({ length: 16 }, (_, x) =>
                        Number(
                            (
                                Math.exp(-Math.abs(x - y) / 2) +
                                (x < 4 ? 0.35 : 0)
                            ).toFixed(3),
                        ),
                    ),
                ),
                unit: "",
                note: "",
                cite: null,
            },
        },
        {
            what: "缺：全是空的，只有一格",
            block: {
                type: "heatmap",
                title: "论文没有给出这组数据",
                x_labels: ["精度"],
                y_labels: ["基线"],
                values: [[null]],
                unit: "",
                note: "",
                cite: null,
            },
        },
    ],

    table: [
        {
            what: "平常：三篇论文的对照，数值行加粗最好的",
            block: table({
                title: "三种做法放在一起",
                columns: [
                    column("自洽投票", { paper: VOTE }),
                    column("按难度分配", { paper: SNELL }),
                    column("强制续想", { paper: S1 }),
                ],
                rows: [
                    row("需要验证器", [mark("no"), mark("yes"), mark("no")]),
                    row("要不要重新训练", [
                        mark("no"),
                        mark("partial", "只训验证器"),
                        mark("yes", "1000 条样本"),
                    ]),
                    row("准确率", [
                        cell("55.5%", {
                            cite: cite(9, "voting [55.5%]", { paper: VOTE }),
                        }),
                        cell("71.2%", { cite: cite(9, "[71.2%]") }),
                        cell("57.0%", {
                            cite: cite(7, "[57.0%] on AIME24", { paper: S1 }),
                        }),
                    ]),
                    row("每题延迟", [
                        cell("3.1 s", {
                            cite: cite(9, "[3.1 s] per problem", {
                                paper: VOTE,
                            }),
                        }),
                        cell("2.4 s", { cite: cite(10, "[2.4 s]") }),
                        cell("9.8 s", {
                            cite: cite(8, "[9.8 s]", { paper: S1 }),
                        }),
                    ]),
                    row("适合的题", ["答案能直接比对的", "难度差别大的", ""]),
                ],
            }),
        },
        {
            what: "按行比较，每列一个指标",
            block: table({
                title: "同一套预算下的成绩单",
                columns: [
                    column("准确率 (%)"),
                    column("延迟 (ms)"),
                    column("显存 (GB)"),
                ],
                rows: [
                    row("全精度", ["78.4", "212", "141"]),
                    row("8 比特", ["78.1", "131", "72"]),
                    row("4 比特（本文）", ["77.6", "88", "38"], true),
                    row("2 比特", ["61.0", "74", "21"]),
                ],
                note: "同一张卡，batch=1。",
            }),
        },
        {
            what: "出处的几种情形：核对上、数和引文对不上、没找到",
            block: table({
                title: "学生模型省了一半时间，质量只差一点",
                columns: [
                    column("FID"),
                    column("延迟 (ms)"),
                    column("怎样训练"),
                ],
                rows: [
                    row("教师", [
                        cell("4.3", { cite: cite(6, "Teacher [4.3] 212") }),
                        cell("212", { cite: cite(6, "Teacher 4.3 [212]") }),
                        "在公开数据上从头训练",
                    ]),
                    row("学生", [
                        cell("4.6", { cite: cite(6, "Student [4.6] 96") }),
                        cell("96", {
                            cite: loose(6, "Teacher 4.3 212", ["96", "page"]),
                        }),
                        cell("教师蒸馏 128.2 小时，不用标注", {
                            cite: loose(4, "distilled from the teacher", [
                                "128.2 小时",
                                "page",
                            ]),
                        }),
                    ]),
                    row("更小的学生", [
                        cell("5.8", { cite: lost("Student-S 5.8") }),
                        cell("41", {
                            cite: cite(7, "Student-S runs at [41] ms"),
                        }),
                        cell("同样蒸馏，层数减半", { cite: lost() }),
                    ]),
                ],
            }),
        },
        {
            what: "数后面带着差值，有几格没做，页码长短不一",
            block: table({
                title: "去掉第一阶段掉分最多",
                columns: ["8B 教师", "14B 教师", "8B 教师，写代码"].map(
                    (name) => column(name, { align: "right" }),
                ),
                rows: [
                    row(
                        "完整流程（不含第三阶段）",
                        [
                            cell("79.3%", { cite: cite(14, "[79.3%]") }),
                            cell("78.6%", { cite: cite(5, "[78.6%]") }),
                            cell("91.2%", { cite: cite(6, "[91.2%]") }),
                        ],
                        true,
                    ),
                    row("去掉第一阶段（用原始教师）", [
                        cell("71.5% (-7.8)", { cite: cite(5, "[71.5%]") }),
                        cell("72.8% (-5.8)", { cite: cite(5, "[72.8%]") }),
                        cell("87.5% (-3.7)", { cite: cite(6, "[87.5%]") }),
                    ]),
                    row("只留前半数据", [
                        cell("78.5% → 75.4% (-3.1)", {
                            cite: cite(13, "[78.5%] drops to [75.4%]"),
                        }),
                        "—",
                        "—",
                    ]),
                ],
            }),
        },
        {
            what: "极端：八列、长句",
            block: table({
                title: "八个数据集各自在考什么",
                omitted: 1,
                columns: [
                    "MATH",
                    "GSM8K",
                    "AIME",
                    "HumanEval",
                    "SWE-bench Verified",
                    "GPQA",
                    "MMLU-Pro",
                    "LiveCodeBench",
                ].map((name) => column(name)),
                rows: [
                    row("题量", [
                        "5,000",
                        "1,319",
                        "30",
                        "164",
                        "500",
                        "198",
                        "12,032",
                        "880",
                    ]),
                    row("考什么", [
                        "竞赛数学，需要多步推导，答案能逐字比对",
                        "小学应用题",
                        "美国高中竞赛",
                        "写函数",
                        "修真实仓库里的缺陷，要跑通原有测试",
                        "研究生水平的理化生",
                        "十选一",
                        "按月更新，避免泄题",
                    ]),
                    row("有没有泄题风险", [
                        mark("yes"),
                        mark("yes"),
                        mark("partial", "看年份"),
                        mark("yes"),
                        mark("partial"),
                        mark("no"),
                        mark("partial"),
                        mark("no"),
                    ]),
                ],
            }),
        },
        {
            what: "缺：没有行名，格子大多空着，只有两列",
            block: table({
                columns: [column("设定"), column("取值")],
                rows: [
                    row("", ["学习率", "3e-4"]),
                    row("", ["优化器", ""]),
                    row("", ["", ""]),
                ],
            }),
        },
    ],

    flow: [
        {
            what: "平常：先分流再汇合，连线上有字",
            block: flow({
                title: "先估难度，再决定多试几次还是多改几轮",
                nodes: [
                    step("q", "input", "题目", "一道数学题，不带难度标注。"),
                    step(
                        "d",
                        "step",
                        "估计难度",
                        "先采 16 条短答案，用验证器的平均分当难度，分数越低越难。",
                        cite(7, "we estimate difficulty from verifier scores"),
                    ),
                    step("m", "model", "基础模型", "参数不动，只负责生成。"),
                    step(
                        "s",
                        "step",
                        "并行采样",
                        "较难的题多采几条不同的解法，靠数量覆盖对的思路。",
                    ),
                    step(
                        "r",
                        "step",
                        "顺序修订",
                        "较简单的题在上一版答案上接着改，最多 8 轮。",
                        cite(8, "up to 8 sequential revisions"),
                    ),
                    step(
                        "v",
                        "model",
                        "验证器",
                        "给每条答案的每一步打分，取最低的一步作为整条的分数。",
                    ),
                    step("o", "output", "得分最高的答案"),
                ],
                edges: edges(
                    "q>d",
                    "d>s:较难",
                    "d>r:较简单",
                    "m>s",
                    "m>r",
                    "s>v",
                    "r>v",
                    "v>o",
                ),
            }),
        },
        {
            what: "一条直线，四步",
            block: flow({
                title: "把一千条样本变成会思考的模型",
                nodes: [
                    step(
                        "a",
                        "data",
                        "五万九千道题",
                        "来自 16 个公开来源，先去掉模型一次就能答对的。",
                    ),
                    step(
                        "b",
                        "step",
                        "筛到一千条",
                        "按学科均匀抽取，偏向推理更长的题。",
                    ),
                    step(
                        "c",
                        "model",
                        "微调 32B",
                        "只训 26 分钟，用 16 张 H100。",
                    ),
                    step(
                        "d",
                        "output",
                        "续写时强制再想",
                        "模型想停时，把结束符换成“Wait”，逼它再检查一遍。",
                    ),
                ],
                edges: edges("a>b", "b>c", "c>d"),
            }),
        },
        {
            what: "有回路：强化学习的训练循环",
            block: flow({
                title: "奖励只看结果，过程由模型自己摸索",
                nodes: [
                    step("p", "data", "题库", "带标准答案的数学与代码题。"),
                    step(
                        "m",
                        "model",
                        "策略模型",
                        "从预训练权重出发，不做监督微调。",
                    ),
                    step(
                        "g",
                        "step",
                        "采样 16 条",
                        "每道题采 16 条，温度 1.0。",
                    ),
                    step(
                        "e",
                        "step",
                        "判分",
                        "答案对得上记 1 分，格式对再加 0.1 分。",
                    ),
                    step(
                        "l",
                        "loss",
                        "组内比较",
                        "同一题的 16 条互相比，好于平均的加强，差的削弱。",
                    ),
                ],
                edges: edges("p>m", "m>g", "g>e", "e>l", "l>m:更新参数"),
            }),
        },
        {
            what: "几条回路：自己做实验的智能体，三条线往回走",
            block: flow({
                title: "分数和教训都回流到下一轮",
                nodes: [
                    step("d", "data", "准备数据", "划分训练集与验证集。"),
                    step(
                        "s",
                        "step",
                        "选一个方案",
                        "分数高的多选，试得少的也给机会。",
                        cite(4, "balances exploitation and exploration"),
                    ),
                    step("n", "step", "从头起草", "先写思路，再拆成模块。"),
                    step("i", "step", "定点改进", "只改指定的代码块。"),
                    step("r", "step", "调试并执行", "出错时最多改 10 次。"),
                    step(
                        "v",
                        "step",
                        "按时间打分",
                        "同样的分数，跑得越久奖励越低。",
                    ),
                    step(
                        "l",
                        "step",
                        "总结教训",
                        "和当前最好的方案比，留下最近 30 条。",
                    ),
                ],
                edges: edges(
                    "d>s",
                    "s>n:还没有方案",
                    "s>i:已有方案",
                    "n>r",
                    "i>r",
                    "r>v",
                    "r>l",
                    "v>s:更新分数",
                    "l>n",
                    "l>i:教训",
                ),
            }),
        },
        {
            what: "极端：十六步，三路并行，名字很长",
            block: flow({
                title: "多模态大模型的完整训练流水线",
                nodes: [
                    step("i", "data", "图文对", "二十亿对。"),
                    step(
                        "t",
                        "data",
                        "网页文本",
                        "十五万亿词元，去重后剩一半。",
                    ),
                    step("v", "data", "视频片段", "每段 10 秒，抽 8 帧。"),
                    step("ie", "model", "图像编码器", "ViT-H/14，全程冻结。"),
                    step("te", "model", "分词器", "十万词表。"),
                    step("ve", "model", "视频编码器", "沿时间轴加注意力。"),
                    step(
                        "pr",
                        "step",
                        "投影到同一空间 (cross-modal projector)",
                        "两层 MLP。",
                    ),
                    step("mx", "step", "混合采样", "图、文、视频按 2:7:1。"),
                    step(
                        "lm",
                        "model",
                        "主干语言模型",
                        "671B 混合专家，每次激活 37B。",
                    ),
                    step("l1", "loss", "下一词预测", "只算文本位置。"),
                    step("l2", "loss", "对比损失", "权重 0.1。"),
                    step("sf", "step", "监督微调", "三十万条人工示范。"),
                    step("rm", "model", "奖励模型", "用成对偏好训练。"),
                    step("rl", "step", "强化学习", "近端策略优化，步长 1e-6。"),
                    step("ev", "step", "评测与红队", "不过关就退回上一步。"),
                    step("o", "output", "发布"),
                ],
                edges: edges(
                    "i>ie",
                    "t>te",
                    "v>ve",
                    "ie>pr",
                    "ve>pr",
                    "te>mx",
                    "pr>mx",
                    "mx>lm",
                    "lm>l1",
                    "lm>l2",
                    "l1>sf",
                    "l2>sf",
                    "sf>rl",
                    "rm>rl",
                    "rl>ev",
                    "ev>rl:不过关",
                    "ev>o",
                ),
            }),
        },
        {
            what: "缺：两步，没有说明",
            block: flow({
                title: "只有两步",
                nodes: [
                    step("a", "input", "输入"),
                    step("b", "output", "输出"),
                ],
                edges: edges("a>b"),
            }),
        },
    ],

    timeline: [
        {
            what: "平常：间隔不等，点得开论文",
            block: {
                type: "timeline",
                omitted: 0,
                title: "从提示技巧到分配算力，用了两年半",
                items: [
                    event("2022-01", "思维链", {
                        detail: "在提示里给出中间步骤，足够大的模型就能解出多步推理题。",
                        paper: COT,
                    }),
                    event("2022-03", "自洽投票", {
                        detail: "采样多条思维链再投票，比只走一条更稳。",
                        paper: VOTE,
                    }),
                    event("2023-05", "过程监督", {
                        detail: "逐步打分，比只看最终答案更可靠。",
                        paper: STEP,
                    }),
                    event("2024-08", "按难度分配", {
                        detail: "同样的算力，先看题目难不难再决定怎么花。",
                        paper: SNELL,
                        cite: cite(3, "depends critically on both the nature", {
                            numbers: false,
                        }),
                    }),
                    event("2025-01", "一千条样本就够", { paper: S1 }),
                ],
            },
        },
        {
            what: "缺：日期读不懂，没有说明，只有两件事",
            block: {
                type: "timeline",
                omitted: 0,
                title: "只有两件事",
                items: [
                    event("早期", "规则系统"),
                    event("2017 年秋", "注意力", { paper: "没有这篇" }),
                ],
            },
        },
        {
            what: "极端：十六件事，标题很长",
            block: {
                type: "timeline",
                omitted: 4,
                title: "注意力机制十年",
                items: Array.from({ length: 16 }, (_, i) =>
                    event(
                        `${2010 + Math.floor(i * 0.94)}-${String(((i * 5) % 12) + 1).padStart(2, "0")}`,
                        i % 5
                            ? `第 ${i + 1} 件事`
                            : "一个标题写得特别长、把方法和结论都塞进去、因此一定会折行的事件",
                        {
                            detail:
                                i % 3
                                    ? ""
                                    : "这里有一句补充说明，解释它为什么重要。",
                        },
                    ),
                ),
            },
        },
    ],

    tree: [
        {
            what: "平常：三层",
            block: {
                type: "tree",
                title: "把测试时算力拆开看",
                root: twig("测试时算力", "", [
                    twig("多次尝试", "并行采样再选择", [
                        twig("投票", "", [], VOTE),
                        twig("验证器挑选", "", [], STEP),
                    ]),
                    twig("一次想更久", "顺序修订或续想", [
                        twig(
                            "自我修订",
                            "容易的题更合适",
                            [],
                            SNELL,
                            cite(3, "iteratively refining an initial answer", {
                                numbers: false,
                            }),
                        ),
                        twig("强制续想", "", [], S1),
                    ]),
                    twig("边想边搜", "", [
                        twig("思维树", "分支与回溯", [], TREE),
                    ]),
                ]),
            },
        },
        {
            what: "极端：两层各五支，名字长短悬殊",
            block: {
                type: "tree",
                title: "长上下文的五条路线",
                root: twig("长上下文", "怎么在不爆显存的前提下多读", [
                    ...[
                        "稀疏注意力",
                        "状态空间模型",
                        "检索",
                        "压缩记忆",
                        "滑动窗口加全局词元（Longformer 一系）",
                    ].map((name, i) =>
                        twig(
                            name,
                            i % 2 ? "" : "代价是远处的细节会变糊",
                            Array.from({ length: 5 }, (_, k) =>
                                twig(
                                    k === 2
                                        ? "Block-Sparse-Global-Attention-v2"
                                        : `做法 ${i + 1}.${k + 1}`,
                                ),
                            ),
                        ),
                    ),
                ]),
            },
        },
        {
            what: "缺：只有根，或只有一支",
            block: {
                type: "tree",
                title: "只有一支",
                root: twig("对齐", "", [
                    twig("偏好学习", "", [twig("直接偏好优化")]),
                ]),
            },
        },
    ],

    papers: [
        {
            what: "平常",
            block: {
                type: "papers",
                omitted: 2,
                title: "接着读",
                items: [
                    pick(
                        S1,
                        "最省事的复现路线：一千条样本，26 分钟。",
                        cite(2, "just 26 minutes of training", { paper: S1 }),
                    ),
                    pick(STEP, "验证器从哪里来，怎么标注。"),
                ],
            },
        },
        {
            what: "没有标题，理由很长",
            block: {
                type: "papers",
                omitted: 0,
                title: "",
                items: [
                    pick(
                        TREE,
                        "如果题目可以分步检查（例如 24 点或填字），搜索比投票更省；但它要你写清楚每一步怎么判断好坏，开放问题上很难做到，读的时候留意第 4 节的提示词。",
                    ),
                ],
            },
        },
        {
            what: "缺：论文信息没取到",
            block: {
                type: "papers",
                omitted: 0,
                title: "接着读",
                items: [pick("arxiv:0000.00000", "这篇的名片不在手边。")],
            },
        },
    ],

    quote: [
        {
            what: "平常：原文与译文",
            block: {
                type: "quote",
                text: `${LONG}.`,
                translation: "优化测试时算力，可以比扩大模型参数更有效。",
                cite: cite(1, LONG, { numbers: false }),
            },
        },
        {
            what: "长段",
            block: {
                type: "quote",
                text: "We find that the efficacy of a particular approach to test-time computation depends critically on both the nature of the specific problem at hand and the base LLM used. On easier problems, the base LLM can already readily produce reasonable responses, so iteratively refining an initial answer may be a more effective use of compute than sampling independently.",
                translation:
                    "我们发现，某种测试时计算方法是否有效，关键取决于具体问题的性质和所用的基础模型。对较容易的问题，基础模型本来就能给出像样的回答，反复修改初稿可能比独立采样更划算。",
                cite: cite(3, "depends critically on both the nature", {
                    numbers: false,
                }),
            },
        },
        {
            what: "缺：没有译文，原文是中文，没有页码",
            block: {
                type: "quote",
                text: "多想一会儿不等于想得更对。",
                translation: "",
                cite: cite(0, "多想一会儿不等于想得更对", { page: null }),
            },
        },
    ],

    callout: [
        {
            what: "当心",
            block: {
                type: "callout",
                tone: "warning",
                title: "别忽略的前提",
                text: "这些结论来自有标准答案的数学题[1]。没有可靠验证器的开放任务，不能直接照搬。",
                cites: [
                    cite(3, "depends critically on both the nature", {
                        numbers: false,
                    }),
                ],
            },
        },
        {
            what: "没有标题",
            block: {
                type: "callout",
                tone: "question",
                title: "",
                text: "论文没有说明验证器是用同一批题训练的，还是用了别的数据。",
                cites: [],
            },
        },
        {
            what: "长，带列表与公式",
            block: {
                type: "callout",
                tone: "idea",
                title: "可以在自己的任务上先试这三件事",
                text: "- 取 50 道题，量一下验证器选对的比例 $v$；\n- 如果 $v > 0.7$，把采样数从 1 加到 8；\n- 仍然不涨，说明题目超出了模型的能力，换大一号的模型。",
                cites: [],
            },
        },
    ],

    equation: [
        {
            what: "平常：三个符号",
            block: {
                type: "equation",
                title: "缩放律：有一部分损失怎么加算力都降不下去",
                latex: "L(C) = L_{\\infty} + a\\,C^{-\\alpha}",
                terms: [
                    {
                        symbol: "L_{\\infty}",
                        meaning: "算力无限时仍剩下的损失",
                    },
                    { symbol: "C", meaning: "训练算力" },
                    { symbol: "\\alpha", meaning: "下降快慢" },
                ],
                text: "训练算力每翻一倍，剩下的那部分损失按固定比例缩小。",
                cite: cite(4, "power law with irreducible loss", {
                    numbers: false,
                }),
            },
        },
        {
            what: "长公式，符号很多",
            block: {
                type: "equation",
                title: "",
                latex: "\\mathcal{L}(\\theta) = \\mathbb{E}_{(x, y_w, y_l) \\sim \\mathcal{D}} \\left[ -\\log \\sigma \\left( \\beta \\log \\frac{\\pi_\\theta(y_w \\mid x)}{\\pi_{\\text{ref}}(y_w \\mid x)} - \\beta \\log \\frac{\\pi_\\theta(y_l \\mid x)}{\\pi_{\\text{ref}}(y_l \\mid x)} \\right) \\right]",
                terms: [
                    { symbol: "\\theta", meaning: "正在训练的参数" },
                    {
                        symbol: "\\mathcal{D}",
                        meaning: "偏好数据：每条含一个提示和一好一坏两个回答",
                    },
                    { symbol: "y_w", meaning: "被选中的回答" },
                    { symbol: "y_l", meaning: "被淘汰的回答" },
                    { symbol: "\\pi_\\theta", meaning: "当前策略" },
                    {
                        symbol: "\\pi_{\\text{ref}}",
                        meaning: "参考策略，训练中不更新",
                    },
                    { symbol: "\\beta", meaning: "离参考策略多远；越大越保守" },
                    {
                        symbol: "\\sigma",
                        meaning: "S 形函数，把差值压到 0 到 1",
                    },
                ],
                text: "",
                cite: null,
            },
        },
        {
            what: "缺：公式写错，符号也不在公式里",
            block: {
                type: "equation",
                title: "写错的公式照原文显示",
                latex: "\\frac{a}{b",
                terms: [{ symbol: "\\notacommand", meaning: "不存在的符号" }],
                text: "",
                cite: null,
            },
        },
        {
            what: "多行公式，没有符号说明",
            block: {
                type: "equation",
                title: "注意力",
                latex: "\\begin{aligned} Q &= XW_Q,\\quad K = XW_K,\\quad V = XW_V \\\\ A &= \\mathrm{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right) V \\end{aligned}",
                terms: [],
                text: "除以 $\\sqrt{d_k}$ 是为了不让点积随维度变大。",
                cite: null,
            },
        },
    ],

    explorer: [
        {
            what: "平常：三个参数，一条曲线",
            block: explorer({
                title: "采样到十几次之后，收益就很小了",
                text: "假设每次尝试答对的概率是 $p$，验证器能认出正确答案的概率是 $v$，各次尝试互不影响。",
                inputs: [
                    input("p", "单次答对的概率", [0.05, 0.35, 0.9], {
                        step: 0.05,
                    }),
                    input("n", "采样次数", [1, 8, 64], {
                        unit: "次",
                        scale: "log",
                    }),
                    input("v", "验证器认得出的概率", [0.5, 0.9, 1], {
                        step: 0.05,
                    }),
                ],
                outputs: [
                    {
                        id: "acc",
                        label: "最终答对的概率",
                        expr: "v * (1 - (1 - p)^n)",
                        unit: "",
                    },
                    { id: "cost", label: "相对成本", expr: "n", unit: "×" },
                ],
                x: "n",
                y: "acc",
                cite: cite(6, "best-of-N accuracy", { numbers: false }),
            }),
        },
        {
            what: "只有一个参数",
            block: explorer({
                title: "批量越大越省，但省得越来越少",
                inputs: [input("b", "批量", [1, 16, 256], { scale: "log" })],
                outputs: [
                    {
                        id: "t",
                        label: "每条耗时",
                        expr: "120 / b + 2.5",
                        unit: "ms",
                    },
                ],
            }),
        },
        {
            what: "没有曲线，五个参数",
            block: explorer({
                title: "估一估显存够不够",
                text: "只算权重与键值缓存。",
                inputs: [
                    input("n", "参数量", [1, 70, 700], {
                        unit: "B",
                        scale: "log",
                    }),
                    input("w", "每个权重的位数", [2, 4, 16], { unit: "bit" }),
                    input("l", "层数", [12, 80, 128]),
                    input("c", "上下文长度", [1, 32, 1024], {
                        unit: "K",
                        scale: "log",
                    }),
                    input("d", "每层键值维度", [256, 2048, 8192], {
                        step: 256,
                    }),
                ],
                outputs: [
                    { id: "g", label: "权重", expr: "n * w / 8", unit: "GB" },
                    {
                        id: "k",
                        label: "键值缓存",
                        expr: "2 * l * c * 1024 * d * 2 / 1e9",
                        unit: "GB",
                    },
                    {
                        id: "s",
                        label: "合计",
                        expr: "n * w / 8 + 2 * l * c * 1024 * d * 2 / 1e9",
                        unit: "GB",
                    },
                ],
            }),
        },
        {
            what: "极端：中间一段算不出来，结果恒定",
            block: explorer({
                title: "过了临界点就没有解",
                inputs: [input("x", "负载", [0, 2, 20], { step: 0.5 })],
                outputs: [
                    {
                        id: "y",
                        label: "等待时间",
                        expr: "sqrt(9 - x) + 1 / x",
                        unit: "s",
                    },
                    { id: "z", label: "不随负载变", expr: "3", unit: "" },
                ],
                x: "x",
                y: "y",
            }),
        },
    ],

    figure: [
        {
            what: "一张图",
            block: {
                type: "figure",
                paper: SNELL,
                figure: "fig-overview",
                text: "左边是难度，右边是最合适的分配比例：越难的题，采样占得越多",
            },
        },
        {
            what: "三张子图，图注里有公式",
            block: {
                type: "figure",
                paper: SNELL,
                figure: "fig-panels",
                text: "",
            },
        },
        {
            what: "缺：图取不到",
            block: {
                type: "figure",
                paper: SNELL,
                figure: "没有这张图",
                text: "这张图应该在第 3 页",
            },
        },
    ],
};
