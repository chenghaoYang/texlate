// 各种规模与状态的星图样例，查看界面用。在网址里写 ?atlas=，井号之前：
//   /?atlas=300#/atlas    按这个数量生成论文，每次都一样
//   first 还没有，请求后几秒画好、none 没有论文可画、busy 正在画、failed 没画出来、
//   down 接口不通、live 用后端的真数据

import type {
    Atlas,
    AtlasCluster,
    AtlasEdge,
    AtlasNode,
    AtlasState,
    PaperCard,
} from "../src/api/types.ts";

const FIELDS = [
    ["推理与测试时算力", "思维链", "搜索", "过程监督", "自我修正"],
    ["后训练与强化学习", "偏好优化", "奖励模型", "蒸馏", "对齐"],
    ["高效推理与注意力", "量化", "稀疏注意力", "推测解码", "显存管理"],
    ["多模态理解", "视觉指令", "图文对齐", "视频", "文档理解"],
    ["智能体与工具", "工具调用", "代码修复", "长期记忆", "网页操作"],
    ["生成模型", "扩散模型", "流匹配", "图像编辑", "视频生成"],
    ["规模与架构", "缩放律", "混合专家", "状态空间模型", "预训练数据"],
    ["检索与知识", "检索增强", "知识编辑", "事实核查", "向量索引"],
    ["评测与基准", "数学基准", "代码基准", "污染检测", "人工评审"],
    ["安全与可解释性", "越狱", "电路分析", "稀疏自编码器", "隐私"],
] as const;
const HUES = [255, 45, 165, 85, 350, 145, 295, 25];
const HEADS = [
    "Loom",
    "Tide",
    "Quill",
    "Ember",
    "Atlas",
    "Drift",
    "Prism",
    "Moss",
];
const TAILS = ["Net", "RL", "Bench", "Flow", "Former", "Coder", "Mind", "KV"];
const VERBS = [
    "用更少的样本学会",
    "重新审视",
    "从零开始训练",
    "大规模评测",
    "一种简单有效的",
    "让小模型也能掌握",
    "理解与改进",
    "面向长文本的",
];
const MOTIFS = [
    "field",
    "orbit",
    "lattice",
    "wave",
    "strata",
    "bloom",
    "circuit",
    "terrain",
] as const;
/** 样例的「现在」，月数 */
const NOW = 2026 * 12 + 11;

const round = (value: number) => Math.round(value * 1000) / 1000;

function atlasOf(count: number): Atlas {
    let seed = count * 7919 + 17;
    const random = (): number => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(list: readonly T[]): T =>
        list[Math.floor(random() * list.length)];

    const fields = Math.min(FIELDS.length, Math.max(1, Math.round(count / 6)));
    const weights = Array.from(
        { length: fields },
        (_, i) => 1 / (1 + i * 0.32),
    );
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    // 方向太大时拆成几座同色的岛，与后端一致
    const parts = FIELDS.slice(0, fields).flatMap(([name, ...words], field) => {
        const size = Math.max(1, Math.round((count * weights[field]) / total));
        const pieces = Math.min(4, Math.ceil(size / 40));
        return Array.from({ length: pieces }, (_, piece) => ({
            id: pieces > 1 ? `f${field}.${piece}` : `f${field}`,
            name: pieces > 1 ? `${name} · ${words[piece]}` : name,
            hue: HUES[field % HUES.length],
            words,
            size: Math.ceil(size / pieces),
        }));
    });

    const clusters: AtlasCluster[] = [];
    const nodes: AtlasNode[] = [];
    const papers: Record<string, PaperCard> = {};
    // 岛心按向日葵排开，半径随岛的大小走
    let area = 0;
    parts.forEach((part, isle) => {
        const radius = Math.sqrt(part.size) * 0.5 + 0.7;
        const far = Math.sqrt(area / Math.PI) * 1.5;
        area += (radius + 0.6) ** 2 * Math.PI;
        const cx = Math.cos(isle * 2.4) * far * 1.4;
        const cy = Math.sin(isle * 2.4) * far;
        clusters.push({
            id: part.id,
            name: part.name,
            hue: part.hue,
            keywords: [...part.words],
            summary: `示例数据：关于${part.words.join("、")}的论文。`,
        });
        for (let i = 0; i < part.size && nodes.length < count; i++) {
            const angle = random() * Math.PI * 2;
            const out = Math.sqrt(random()) * radius;
            const kind = pick([
                "library",
                "library",
                "cited",
                "candidate",
            ] as const);
            const month = NOW - Math.floor(random() ** 2.6 * 110);
            const words = [pick(part.words), pick(part.words)];
            const number = String(nodes.length).padStart(5, "0");
            const key = `arxiv:${String(month % 12).padStart(2, "0")}${number}`;
            const name = `${pick(HEADS)}${pick(TAILS)}`;
            const published = `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}-15`;
            nodes.push({
                key,
                kind,
                cluster: part.id,
                x: round(cx + Math.cos(angle) * out),
                y: round(cy + Math.sin(angle) * out),
                size: Math.floor(random() ** 4 * Math.min(40, count / 4)),
                year: round(month / 12),
                keywords: [...new Set(words)],
            });
            papers[key] = {
                key,
                arxiv_id: `2601.${number}`,
                task_id: kind === "library" ? `t_sample${number}` : "",
                title: `${name}: Sample Paper on ${part.id.toUpperCase()} No. ${nodes.length}`,
                title_zh: `${random() < 0.6 ? `${name}：` : ""}${pick(VERBS)}${words[0]}`,
                nick: name,
                short: name,
                short_zh: name,
                authors: ["示例作者", "另一位作者", "第三位作者"],
                org: "",
                published,
                summary: "示例数据：这里会写论文的一句话摘要。",
                abstract: "",
                topics: words,
                views: null,
                likes: null,
                stars: null,
                citations: null,
                image: "",
                reasons: [],
                match: 0,
                saved: false,
                seen: false,
                art: {
                    motif: pick(MOTIFS),
                    hue: part.hue,
                    seed: Math.floor(random() * 1e6),
                },
            };
        }
    });

    const edges: AtlasEdge[] = [];
    const known = new Set<string>();
    nodes.forEach((node, i) => {
        const near = nodes
            .map((other, j) => ({
                j,
                far: Math.hypot(node.x - other.x, node.y - other.y),
            }))
            .filter(({ j }) => j !== i)
            .sort((a, b) => a.far - b.far)
            .slice(0, 9);
        // 偶尔有一条跨岛的关系
        if (random() < 0.3)
            near.push({ j: Math.floor(random() * nodes.length), far: 9 });
        for (const { j } of near) {
            const id = [i, j].sort((a, b) => a - b).join();
            if (j === i || known.has(id) || random() < 0.35) continue;
            known.add(id);
            const kind = pick([
                "cites",
                "cites",
                "cocited",
                "similar",
            ] as const);
            edges.push({
                source: node.key,
                target: nodes[j].key,
                kind,
                weight: round(0.3 + random() * 0.6),
                note: {
                    cites: "引用了它的方法。",
                    cocited: "有几篇论文同时引用了这两篇。",
                    similar: "研究的问题相近。",
                }[kind],
                evidence: [],
            });
        }
    });
    const ends = (id: string) =>
        nodes.filter((node) => node.cluster === id).slice(0, 1);
    return {
        built_at: 1798560000 + count,
        agent: "",
        model: "",
        clusters,
        nodes,
        edges,
        papers,
        gaps: clusters
            .slice(1, clusters.length < 3 ? 0 : 4)
            .map((cluster, i) => ({
                id: `gap-${i}`,
                title: `${cluster.keywords[0]}与${clusters[0].keywords[i]}之间`,
                text: "示例数据：两边都有不少论文，但没有一篇把它们放在一起讨论。",
                question: `${cluster.keywords[0]}会怎样改变${clusters[0].keywords[i]}的做法？`,
                clusters: [clusters[0].id, cluster.id],
                papers: [...ends(clusters[0].id), ...ends(cluster.id)].map(
                    ({ key }) => key,
                ),
                evidence: [],
            })),
    };
}

const IDLE = { status: "idle", stage: "", progress: 0, error: "" } as const;

/** 页面地址里要的那一份；没有写时返回 undefined，live 与 down 由调用方处理 */
export function atlasSample(want: string | null): AtlasState | undefined {
    if (want === "none") return { atlas: null, job: IDLE };
    if (want === "busy")
        return {
            atlas: null,
            job: {
                ...IDLE,
                status: "running",
                stage: "正在比对 214 篇参考文献",
                progress: 0.42,
            },
        };
    if (want === "failed")
        return {
            atlas: null,
            job: {
                ...IDLE,
                status: "error",
                error: "论文正文没有读完，磁盘空间不足。",
            },
        };
    return /^\d+$/.test(want ?? "")
        ? { atlas: atlasOf(Number(want)), job: IDLE }
        : undefined;
}
