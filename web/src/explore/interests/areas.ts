// 给人挑的研究方向，都在 AI 里。名字与后端词表（server/explore/lexicon.py 的 AREAS）里的
// 大方向一字不差，选了就查得到论文；topics 是各自最常见的几个话题，说明它管到哪里。

import type { Art } from "../../api/client";
import { currentLang } from "../../i18n";

export interface Area {
    name: string;
    topics: readonly string[];
    /** 这个方向的剪纸；颜色在选中时才定 */
    art: Pick<Art, "motif" | "seed">;
}

type Row = readonly [
    zh: string,
    en: string,
    topics: readonly string[],
    themes: readonly string[],
    motif: Art["motif"],
    seed: number,
];

const ROWS: readonly Row[] = [
    [
        "智能体",
        "Agents",
        ["工具调用", "多智能体", "电脑操作"],
        ["tool use", "multi-agent systems", "computer use"],
        "orbit",
        207,
    ],
    [
        "推理与思维链",
        "Reasoning",
        ["思维链", "测试时算力", "自我修正"],
        ["chain of thought", "test-time compute", "self-correction"],
        "strata",
        298,
    ],
    [
        "后训练",
        "Post-training",
        ["知识蒸馏", "策略优化", "可验证奖励"],
        ["distillation", "policy optimization", "verifiable rewards"],
        "terrain",
        42,
    ],
    [
        "视觉语言",
        "Vision and language",
        ["视频理解", "视觉推理", "视觉令牌压缩"],
        ["video understanding", "visual reasoning", "token compression"],
        "bloom",
        261,
    ],
    [
        "推理加速",
        "Efficient inference",
        ["投机解码", "KV缓存", "模型量化"],
        ["speculative decoding", "KV cache", "quantization"],
        "circuit",
        298,
    ],
    [
        "模型架构",
        "Model architecture",
        ["稀疏注意力", "混合专家", "长上下文"],
        ["sparse attention", "mixture of experts", "long context"],
        "lattice",
        389,
    ],
    [
        "图像与视频生成",
        "Image and video generation",
        ["扩散模型", "流匹配", "世界模型"],
        ["diffusion", "flow matching", "world models"],
        "wave",
        426,
    ],
    [
        "检索与知识",
        "Retrieval and knowledge",
        ["检索增强生成", "重排序", "向量检索"],
        ["RAG", "reranking", "dense retrieval"],
        "field",
        42,
    ],
    [
        "数据与评测",
        "Data and evaluation",
        ["评测基准", "合成数据", "数据选择"],
        ["synthetic data", "data selection", "LLM-as-a-judge"],
        "strata",
        426,
    ],
    [
        "安全与对齐",
        "Safety and alignment",
        ["越狱防护", "幻觉", "模型对齐"],
        ["jailbreaks", "hallucination", "alignment"],
        "strata",
        133,
    ],
    [
        "可解释性与理论",
        "Interpretability and theory",
        ["机制可解释性", "理论分析"],
        ["mechanistic interpretability", "theory of transformers"],
        "orbit",
        335,
    ],
    [
        "预训练与系统",
        "Pre-training and systems",
        ["缩放律", "分布式训练", "优化器"],
        ["scaling laws", "distributed training", "optimizers"],
        "circuit",
        170,
    ],
];

const zh = currentLang() === "zh";
export const AREAS: readonly Area[] = ROWS.map(
    ([name, english, topics, themes, motif, seed]) => ({
        name: zh ? name : english,
        topics: zh ? topics : themes,
        art: { motif, seed },
    }),
);
