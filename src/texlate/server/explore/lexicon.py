"""中英对照的 AI 主题词表：把中文说法、英文术语和通用检索词对应起来。

星图给只有英文题目的文献标中文关键词，提问据此把中文问题接到英文论文，兴趣画像
用它归类和起名。``en`` 与 ``queries`` 都是通用学术写法，不含论文库内容，可以直接
发给 arXiv。``id`` 会随画像与星图落盘，定下之后不要改名。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import Final


@dataclass(frozen=True, slots=True)
class Topic:
    """一个主题。

    ``area`` 是所属大方向在 ``AREAS`` 里的键。``broad`` 表示单独拿出来没有区分度，
    不宜用来起名或检索。
    """

    id: str
    zh: str
    en: str
    pattern: re.Pattern[str]
    queries: tuple[str, ...]
    broad: bool = False
    area: str = ""

    def name(self, lang: str) -> str:
        """界面语言里的名字。"""
        return self.en if lang == "en" else self.zh


#: 大方向：键 → (中文名, 英文名)
AREAS: Final[dict[str, tuple[str, str]]] = {
    "inference": ("推理加速", "Efficient inference"),
    "architecture": ("模型架构", "Model architecture"),
    "post-training": ("后训练", "Post-training"),
    "reasoning": ("推理与思维链", "Reasoning"),
    "agents": ("智能体", "Agents"),
    "vision-language": ("视觉语言", "Vision and language"),
    "generation": ("图像与视频生成", "Image and video generation"),
    "retrieval": ("检索与知识", "Retrieval and knowledge"),
    "data": ("数据与评测", "Data and evaluation"),
    "safety": ("安全与对齐", "Safety and alignment"),
    "interpretability": ("可解释性与理论", "Interpretability and theory"),
    "training": ("预训练与系统", "Pre-training and systems"),
    "embodied": ("具身智能", "Embodied AI"),
    "speech": ("语音与音频", "Speech and audio"),
    "applications": ("领域应用", "Applications"),
}


def _topic(
    slug: str, zh: str, en: str, english: str, chinese: str, *queries: str
) -> Topic:
    """``slug`` 以 ``*`` 结尾表示宽泛的词；正则分英文与中文两半，只有英文需要词界。"""
    # ASCII 模式下汉字不算单词字符，「用RL训练」里的 RL 两侧才有词界。
    pattern = re.compile(rf"\b(?:{english})|(?:{chinese})", re.IGNORECASE | re.ASCII)
    return Topic(
        slug.rstrip("*"), zh, en, pattern, queries or (en,), broad=slug.endswith("*")
    )


# 大小写敏感的缩写写成 (?-i:…)。同一处文字可以命中多个主题，例如同策略蒸馏也算蒸馏；
# 次数相同时排在前面的主题优先，所以每个方向里越具体的越靠前。
_TABLE: Final[dict[str, tuple[Topic, ...]]] = {
    "inference": (
        _topic(
            "speculative-decoding",
            "投机解码",
            "speculative decoding",
            r"speculative (?:decod|sampl)|draft(?:ing)? (?:model|token|tree|head|step)"
            r"|drafters?\b|(?-i:EAGLE|Medusa)",
            r"投机(?:解码|采样)|推测(?:解码|采样)|草稿(?:模型|树|器)",
            "speculative decoding",
            "draft model",
        ),
        _topic(
            "parallel-drafting",
            "并行起草",
            "parallel decoding",
            r"parallel (?:draft|decod|reconsider)|multi-?token predict|block-?wise draft"
            r"|semi-autoregressive|one-pass draft",
            r"并行(?:草稿|起草|解码)|多(?:词元|令牌| ?token ?)预测",
            "parallel speculative decoding",
            "multi-token prediction",
        ),
        _topic(
            "kv-cache",
            "KV 缓存",
            "KV cache",
            r"KV[- ]?cach|key[- ]value cach|cache (?:evict|compress|prun)",
            r"KV ?缓存|键值(?:对)?缓存",
            "KV cache compression",
            "KV cache eviction",
        ),
        _topic(
            "quantization",
            "模型量化",
            "model quantization",
            r"quanti[sz](?!e the)|(?-i:FP8|INT[48]|GPTQ|AWQ)\b|low[- ](?:bit|precision)",
            r"模型量化|量化(?:训练|感知|推理|误差)|低(?:比特|精度)",
            "LLM quantization",
        ),
        _topic(
            "model-pruning",
            "模型剪枝",
            "model pruning",
            r"(?:weight|structured|layer|model|network|neuron)[- ]prun|sparsegpt"
            r"|lottery ticket",
            r"(?:模型|权重|结构化|网络|层)剪枝",
            "structured pruning language model",
        ),
        _topic(
            "early-exit",
            "提前退出",
            "early exit",
            r"early[- ]exit|layer[- ]skip|skip(?:ping)? layers|mixture[- ]of[- ]depths",
            r"提前退出|早退|跳层",
            "early exit language model",
            "layer skipping",
        ),
        _topic(
            "llm-serving",
            "推理服务",
            "LLM serving",
            r"serving (?:system|engine|stack|latenc|throughput|large)"
            r"|(?:LLM|model|inference)[- ]serving|continuous batching|batch schedul"
            r"|prefill|request schedul|(?-i:vLLM|SGLang)\b",
            r"推理(?:服务|引擎)|批(?:处理)?调度|预填充",
            "LLM serving",
            "inference scheduling language model",
        ),
        _topic(
            "hardware-kernels",
            "算子与硬件",
            "hardware-aware inference",
            r"(?:GPU|CUDA|Triton|fused|decode|attention) kernels?|flash ?attention"
            r"|hardware[- ](?:aware|align|co-?design)|memory[- ]bandwidth",
            r"(?:融合|GPU|解码|Triton) ?内核|算子|硬件(?:感知|对齐|协同)|(?:内存|显存)带宽",
            "hardware-aware inference",
            "efficient attention kernel",
        ),
        _topic(
            "model-routing",
            "模型路由与级联",
            "LLM routing and cascades",
            r"(?:model|LLM)[- ](?:rout|cascad|select)|cascad|proxy model|(?:candidate|ensemble) select",
            r"模型(?:路由|级联|选择)|代理模型|集成选择",
            "LLM routing",
            "LLM cascade",
        ),
        _topic(
            "cost-quality",
            "成本与效果",
            "cost-accuracy trade-offs",
            r"cost[- –—](?:accura|quality|performance|aware|effective|effici|sav)|cost (?:and|&) latenc"
            r"|budget-aware|pareto",
            r"成本(?:与|和|感知|效益|约束| ?&)|预算(?:感知|约束|分配)|帕累托",
            "cost-efficient language model",
        ),
        _topic(
            "efficient-inference",
            "推理加速",
            "efficient LLM inference",
            r"(?:inference|decoding|generation)[- ](?:accelerat|effici|speed|latenc|cost)"
            r"|(?:efficien|faste?r?|accelerat)\w* (?:[\w-]+ ){0,3}(?:inference|decoding)\b",
            r"推理(?:加速|效率|延迟|成本)|解码加速|高效推理|加速推理",
        ),
    ),
    "architecture": (
        _topic(
            "sparse-attention",
            "稀疏注意力",
            "sparse attention",
            r"sparse (?:self-)?attention|(?:block|contextual|attention)[- ]spars"
            r"|attention (?:spars|prun)",
            r"稀疏注意力|注意力(?:稀疏|剪枝)|(?:块|上下文)稀疏",
        ),
        _topic(
            "linear-attention",
            "线性注意力",
            "linear attention",
            r"linear (?:attention|recurr)|state[- ]space model|(?-i:Mamba|RWKV|SSMs?)\b"
            r"|sub-?quadratic",
            r"线性注意力|状态空间模型",
            "linear attention",
            "state space model",
        ),
        _topic(
            "looped-transformer",
            "循环 Transformer",
            "looped transformer",
            r"loop(?:ed)? (?:transformer|language model)|recurrent[- ]depth"
            r"|depth[- ]recurr|universal transformer|(?:model|variable)[- ]depth",
            r"循环 ?(?:Transformer|语言模型)|(?:递归|循环|模型)深度",
            "looped transformer",
            "recurrent depth language model",
        ),
        _topic(
            "mixture-of-experts",
            "混合专家",
            "mixture of experts",
            r"mixtures?[- ]of[- ]experts|(?-i:MoEs?)\b|expert rout",
            r"混合专家|专家(?:混合|路由)",
        ),
        _topic(
            "long-context",
            "长上下文",
            "long-context language model",
            r"long[- ]?(?:er)?[- ]context|context (?:window|length)|long[- ]sequence"
            r"|(?-i:RULER)\b|needle[- ]in[- ]a[- ]haystack",
            r"长上下文|长序列|上下文(?:窗口|长度)|长文档",
        ),
        _topic(
            "tokenization",
            "分词",
            "tokenization",
            r"tokeni[sz](?:er|ation)|byte[- ]level|(?-i:BPE)\b|sub-?word",
            r"分词|词表|字节级",
            "tokenization language model",
        ),
        _topic(
            "graph-learning",
            "图学习",
            "graph neural networks",
            r"graph neural|graph (?:learn|represent|transformer)|(?-i:GNNs?)\b",
            r"图神经网络|图学习",
        ),
        _topic(
            "attention*",
            "注意力机制",
            "attention mechanism",
            r"attention\b",
            r"注意力",
        ),
    ),
    "post-training": (
        _topic(
            "on-policy-distillation",
            "同策略蒸馏",
            "on-policy distillation",
            r"on-policy distill|(?-i:OPD|GKD)\b|generalized knowledge distill",
            r"(?:同|在线|在)策略(?:上)?蒸馏",
        ),
        _topic(
            "self-distillation",
            "自蒸馏",
            "self-distillation",
            r"self[- ]distill",
            r"自(?:我)?蒸馏",
            "self-distillation language model",
        ),
        _topic(
            "distillation",
            "知识蒸馏",
            "knowledge distillation",
            r"distill(?!ing (?:the )?insight)|teacher[- ](?:student|model|forc)",
            r"蒸馏|教师模型",
        ),
        _topic(
            "policy-optimization",
            "策略优化",
            "policy optimization for language models",
            r"(?-i:GRPO|PPO|DAPO|REINFORCE|RLOO)\b|(?:proximal|group relative) policy"
            r"|policy[- ](?:gradient|optimi[sz])",
            r"策略(?:优化|梯度)|GRPO",
            "group relative policy optimization",
            "policy gradient language model",
        ),
        _topic(
            "verifiable-reward",
            "可验证奖励",
            "reinforcement learning with verifiable rewards",
            r"verifi(?:able|ed|er) reward|(?-i:RLVR)\b|(?:rule-based|outcome|binary) reward",
            r"可验证(?:的)?奖励|结果奖励",
            "reinforcement learning verifiable rewards",
        ),
        _topic(
            "process-reward",
            "过程奖励",
            "process reward model",
            r"process[- ](?:reward|supervis|verif)|step[- ](?:level|wise) (?:reward|verif)"
            r"|(?-i:PRMs?)\b|verify step by step",
            r"过程(?:奖励|监督|验证)|逐步(?:验证|奖励)",
        ),
        _topic(
            "reward-hacking",
            "奖励作弊",
            "reward hacking",
            r"reward[- ](?:hack|gaming|over-?optimi|misspec)|specification gaming",
            r"奖励(?:黑客|作弊|投机|过优化|破解)",
        ),
        _topic(
            "reward-density",
            "奖励稀疏与归因",
            "sparse rewards and credit assignment",
            r"(?:sparse|dense|denser)(?:-to-dense)?[- ](?:reward|supervis|credit)"
            r"|reward (?:densit|shaping)|credit assign",
            r"奖励(?:密度|塑形|[^，。]{0,3}稀疏)|(?:稀疏|密集|稠密)(?:的)?奖励|信用分配",
            "sparse reward language model",
            "credit assignment reinforcement learning",
        ),
        _topic(
            "reward-model",
            "奖励模型",
            "reward model",
            r"reward model|generative (?:reward|verifier)|critic model",
            r"奖励模型|打分模型",
            "reward model language model",
        ),
        _topic(
            "preference-optimization",
            "偏好优化",
            "preference optimization",
            r"(?-i:DPO|KTO|SimPO)\b|preference (?:optimi|learn|tun|data)|human preference",
            r"偏好(?:优化|学习|数据|对齐)",
            "direct preference optimization",
            "preference learning language model",
        ),
        _topic(
            "human-feedback",
            "人类反馈",
            "reinforcement learning from human feedback",
            r"(?-i:RLHF|RLAIF)\b|human feedback",
            r"人类反馈",
        ),
        _topic(
            "rejection-finetuning",
            "拒绝采样微调",
            "rejection sampling fine-tuning",
            r"reject(?:ion|ed)[- ]sampl|(?-i:RFT|RAFT)\b|reinforced (?:self-train|fine-?tun)",
            r"拒绝采样|强化微调",
        ),
        _topic(
            "self-play",
            "自博弈",
            "self-play for language models",
            r"self[- ]play|(?:proposer|challenger)[- ]solver",
            r"自(?:我)?(?:博弈|对弈)",
            "self-play language model",
        ),
        _topic(
            "self-training",
            "自训练",
            "self-training for language models",
            r"self[- ]train|bootstrapp?\w* reason|(?-i:STaR|ReST)\b|expert iteration",
            r"自训练|自举",
            "self-training language model",
        ),
        _topic(
            "curriculum-learning",
            "课程学习",
            "curriculum learning",
            r"curricul",
            r"课程(?:学习|式|设计)|由易到难",
            "curriculum learning language model",
        ),
        _topic(
            "exploration-entropy",
            "探索与多样性",
            "exploration in reinforcement learning",
            r"entropy (?:bonus|regular|collaps|coeff|minimi|maximi)"
            r"|exploration[- ](?:exploit|bonus|strateg|(?:in )?reinforce)"
            r"|(?:mode|diversity) collapse",
            r"熵(?:正则|奖励|坍缩|最小化|最大化)|探索(?:与|不足|能力|策略)|多样性(?:坍缩|下降)",
            "exploration reinforcement learning language model",
        ),
        _topic(
            "asynchronous-rl",
            "异步强化学习",
            "asynchronous reinforcement learning",
            r"a?synchronous (?:RL|reinforcement|training|rollout)|async RL|(?:RL|RLHF) (?:system|framework)"
            r"|rollout worker|weight sync",
            r"异步(?:强化学习|训练|采样)|(?:强化学习|RL) ?(?:系统|框架)",
            "asynchronous reinforcement learning language model",
        ),
        _topic(
            "instruction-tuning",
            "指令微调",
            "instruction tuning",
            r"instruction[- ](?:tun|follow|fine-?tun)|supervised fine-?tun|(?-i:SFT)\b"
            r"|follow instructions",
            r"指令(?:微调|跟随|遵循)|监督(?:式)?微调",
        ),
        _topic(
            "low-rank-finetuning",
            "低秩微调",
            "low-rank adaptation",
            r"(?-i:LoRA|QLoRA|DoRA|PEFT)\b|low[- ]rank adapt|parameter[- ]efficient",
            r"低秩|参数高效|适配器(?:微调)?",
        ),
        _topic(
            "loss-design",
            "损失函数设计",
            "loss functions for language models",
            r"loss (?:function|famil|landscape)|tsallis|(?:forward|reverse)[- ]KL|KL diverg",
            r"损失函数|KL ?散度|Tsallis",
            "loss function language model training",
        ),
        _topic(
            "game-playing",
            "博弈与游戏",
            "game-playing agents",
            r"game[- ](?:of go|play)|board games?|atari|(?-i:AlphaGo|AlphaZero)|chess",
            r"围棋|棋类|雅达利|游戏",
            "game playing reinforcement learning",
        ),
        _topic(
            "post-training*",
            "后训练",
            "post-training of language models",
            r"post[- ]?training",
            r"后训练",
        ),
        _topic(
            "reinforcement-learning*",
            "强化学习",
            "reinforcement learning",
            r"reinforcement[- ]learn|(?-i:RL)\b",
            r"强化学习",
        ),
    ),
    "reasoning": (
        _topic(
            "chain-of-thought",
            "思维链",
            "chain-of-thought reasoning",
            r"chains?[- ]of[- ]thoughts?|(?-i:CoT)\b|reasoning (?:trace|chain|trajector)"
            r"|step[- ]by[- ]step reason",
            r"思维链|推理(?:链|轨迹)|逐步推理",
        ),
        _topic(
            "test-time-compute",
            "测试时算力",
            "test-time compute scaling",
            r"test[- ]time (?:comput|scal|search|train)|inference[- ]time (?:comput|scal|search)"
            r"|best[- ]of[- ]n\b|budget forc|thinking budget|inference compute|repeated sampling",
            r"测试时(?:计算|算力|扩展|训练|搜索)|推理时(?:扩展|计算|算力)|思考预算",
            "test-time compute language model",
            "inference-time scaling",
        ),
        _topic(
            "latent-reasoning",
            "潜空间推理",
            "latent reasoning",
            r"(?:latent|implicit|continuous)[- ](?:reason|think|thought|chain)"
            r"|(?:latent|pause) tokens?|continuous latent|(?-i:Coconut)\b",
            r"(?:潜在?|隐式?)(?:空间)?(?:的)?(?:推理|思考|思维)",
            "latent reasoning language model",
            "continuous chain of thought",
        ),
        _topic(
            "self-correction",
            "自我修正",
            "self-correction",
            r"self[- ](?:correct|refin|reflect|critiq|verif|revis|improv|debug)|reflexion"
            r"|reflective",
            r"自我(?:修正|纠错|反思|批评|验证|改进)|反思",
            "self-correction language model",
            "self-refinement",
        ),
        _topic(
            "self-consistency",
            "自洽投票",
            "self-consistency",
            r"self[- ]consisten|(?:majority|consensus) vot",
            r"自(?:洽|一致)(?:性|投票)?|多数投票",
            "self-consistency reasoning",
        ),
        _topic(
            "reasoning-length",
            "思考长度",
            "reasoning length control",
            r"over-?think|under-?think|reasoning length|length (?:control|penal|bias)"
            r"|concise reason",
            r"过度思考|(?:推理|思考)长度|长度(?:控制|惩罚)|简洁推理",
            "overthinking reasoning models",
            "reasoning length control",
        ),
        _topic(
            "tree-search",
            "树搜索",
            "Monte Carlo tree search",
            r"tree[- ]search|(?-i:MCTS)\b|trees?[- ]of[- ]thoughts?",
            r"树搜索|搜索树|思维树",
            "tree search language model",
        ),
        _topic(
            "math-reasoning",
            "数学推理",
            "mathematical reasoning",
            r"math(?:ematical)?[- ](?:reason|problem|word|olymp)|(?-i:AIME|GSM8K)\b"
            r"|theorem prov|formal proof",
            r"数学(?:推理|题|问题)|定理证明",
            "mathematical reasoning language model",
        ),
        _topic(
            "reasoning-models*",
            "推理模型",
            "large reasoning models",
            r"reasoning (?:model|LLM|language model|capabilit)|(?-i:LRMs?)\b|zero-shot reasoner",
            r"推理(?:大)?模型|推理能力",
        ),
    ),
    "agents": (
        _topic(
            "tool-retrieval",
            "工具检索",
            "tool retrieval",
            r"tool[- ](?:retriev|select|discover|search)|(?-i:MCP)\b|API retriev",
            r"工具(?:检索|选择|发现)",
            "tool retrieval language model",
        ),
        _topic(
            "tool-use",
            "工具调用",
            "tool use",
            r"tool[- ](?:us|call|learn|augment)|function[- ]call|(?-i:BFCL|ToolBench)\b",
            r"工具(?:使用|调用|学习|增强)|函数调用",
            "tool use language model",
            "function calling",
        ),
        _topic(
            "multi-agent",
            "多智能体",
            "multi-agent systems",
            r"multi-?agent|agent (?:team|societ|collab|debate|orchestrat)|sub-?agents?",
            r"多智能体|智能体(?:协作|团队|辩论)|子智能体",
            "multi-agent language model",
        ),
        _topic(
            "computer-use",
            "网页与电脑操作",
            "computer use agents",
            r"computer[- ]us|web[- ](?:agent|navigat|brows)|browser (?:agent|use)"
            r"|(?-i:GUI|OSWorld|WebArena)\b",
            r"(?:电脑|网页|浏览器|界面)(?:操作|导航)|图形界面",
            "computer use agent",
            "web agent",
        ),
        _topic(
            "ml-engineering-agent",
            "机器学习工程",
            "machine learning engineering agents",
            r"machine learning engineer|(?-i:MLE)\b|AutoML|automated machine learn"
            r"|data scien|(?-i:Kaggle)|neural architecture search|hyper-?parameter (?:optimi|tun|search)",
            r"机器学习工程|自动(?:化)?机器学习|数据科学|超参数",
            "machine learning engineering agent",
            "automated machine learning language model",
        ),
        _topic(
            "ai-scientist",
            "自动科研",
            "automated scientific discovery",
            r"AI scien|(?:automat|autonom)\w* (?:AI )?(?:scien|research|discover|experiment)"
            r"|(?:AI )?research (?:agent|assistant)|scientific discover|agent laborator",
            r"自动(?:化)?(?:的)? ?(?:AI ?)?(?:科研|研究|科学|实验)|科研智能体|科学发现",
            "automated scientific discovery language model",
            "AI research agent",
        ),
        _topic(
            "code-agent",
            "代码智能体",
            "coding agents",
            r"cod(?:e|ing)[- ](?:agent|generat|repair|LLM|model|reason)|(?-i:SWE)\b|software engineer"
            r"|program(?:ming)? (?:synthes|repair)|(?-i:LiveCodeBench|HumanEval)|large language models of code",
            r"代码(?:智能体|生成|修复|模型)|软件工程|程序(?:合成|修复)",
            "coding agent",
            "code generation language model",
        ),
        _topic(
            "deep-research",
            "深度研究",
            "deep research agents",
            r"deep[- ]?research|information[- ]seeking|(?-i:BrowseComp)|literature review",
            r"深度研究|文献综述",
            "deep research agent",
        ),
        _topic(
            "agent-memory",
            "长期记忆",
            "long-term memory for agents",
            r"(?:agent|long-term|episodic|external|reflective)[- ]memor"
            r"|memory[- ](?:augment|bank|module|manage|mechanism)",
            r"(?:长期|情景|外部|反思)(?:的)?记忆|记忆(?:模块|机制|管理|增强)",
            "agent memory language model",
        ),
        _topic(
            "context-engineering",
            "上下文工程",
            "context engineering",
            r"context (?:engineer|manag|compact|compress|fold|prun)|compaction"
            r"|recursive language model|prompt compress",
            r"上下文(?:工程|管理|压缩|折叠)|递归语言模型|提示压缩",
            "context engineering agent",
            "context compression language model",
        ),
        _topic(
            "prompt-optimization",
            "提示优化",
            "prompt optimization",
            r"prompt (?:optimi|engineer|tun|search|evol)|textual [\"“'‘`]*gradient|(?-i:APO|DSPy|TextGrad|GEPA)\b",
            r"提示(?:词)?(?:优化|工程|调优)|文本[“\"]?梯度",
        ),
        _topic(
            "long-horizon",
            "长程任务",
            "long-horizon agent tasks",
            r"long[- ]horizon|multi[- ]turn (?:agent|interact|task)|agentic (?:task|RL|train|reinforce)",
            r"长(?:时|流)?程(?:的)?(?:任务|智能体)|多轮(?:交互|任务)",
            "long-horizon agent",
        ),
        _topic(
            "planning",
            "任务规划",
            "planning with language models",
            r"(?:task|hierarchical|LLM|agent)[- ]plann|planner\b|task decompos"
            r"|planning (?:with|language)",
            r"(?:任务|分层|长程)规划|任务分解|规划器",
            "planning language model agent",
        ),
        _topic(
            "bayesian-optimization",
            "贝叶斯优化",
            "Bayesian optimization",
            r"bayesian optimi|gaussian process|surrogate model",
            r"贝叶斯优化|高斯过程",
        ),
        _topic(
            "agent*",
            "智能体",
            "language model agents",
            r"agent(?:s|ic)?\b|reasoning and acting",
            r"智能体",
        ),
    ),
    "vision-language": (
        _topic(
            "visual-token-compression",
            "视觉令牌压缩",
            "visual token compression",
            r"tokens? (?:compress|reduc|prun|merg|budget|sparsif)|compressed tokens?"
            r"|1/2 tokens|compression of tokens|(?:visual|vision) tokens?|frame quota",
            r"(?:令牌|词元|token) ?(?:的)?(?:压缩|剪枝|合并|缩减|预算)|视觉 ?(?:令牌|词元|token)",
            "visual token compression",
            "token pruning vision-language model",
        ),
        _topic(
            "long-video",
            "长视频",
            "long video understanding",
            r"long(?:er)?[- ](?:form )?video|hour[- ]long|frame[- ](?:scal|select|sampl)"
            r"|streaming video",
            r"长视频|(?:关键)?帧(?:选择|采样|数)|流式视频",
        ),
        _topic(
            "temporal-grounding",
            "时序定位",
            "temporal grounding in videos",
            r"temporal(?:ly)? (?:ground|locali|correspond)|moment retriev|spatio-?temporal",
            r"时序(?:定位|对应)|时空|片段检索",
            "video temporal grounding",
        ),
        _topic(
            "video-understanding",
            "视频理解",
            "video understanding",
            r"video[- ](?:understand|question|QA|L?LM|large language|language|reason|caption)"
            r"|(?-i:Video-?LLMs?|Video-?MME)|video encod",
            r"视频(?:理解|问答|大?语言模型|大模型|推理|描述|编码)",
            "video understanding language model",
            "video large language model",
        ),
        _topic(
            "visual-in-context",
            "视觉上下文学习",
            "visual in-context learning",
            r"visual (?:in-context|prompt)|in-context (?:segment|image|video)"
            r"|video models are (?:in-context|zero-shot)",
            r"视觉(?:上下文学习|提示)|时空提示",
            "visual in-context learning",
            "video model zero-shot",
        ),
        _topic(
            "visual-reasoning",
            "视觉推理",
            "visual reasoning",
            r"visual (?:reason|think|chain|cot|imagery|thought)|think\w* (?:with|in) (?:image|space)"
            r"|interleaved (?:reason|chain|vision|text)|mental imagery|video reason",
            r"视觉(?:推理|思考|思维)|图文交错",
            "visual reasoning multimodal language model",
            "thinking with images",
        ),
        _topic(
            "spatial-reasoning",
            "空间推理",
            "spatial reasoning",
            r"spatial(?:ly)? (?:reason|intelligen|understand|supersens|cognit)"
            r"|perspective[- ]tak|3D (?:scene|understand)",
            r"空间(?:推理|智能|理解|认知)|视角(?:转换|变换)",
            "spatial reasoning vision-language model",
        ),
        _topic(
            "visual-grounding",
            "视觉定位",
            "visual grounding",
            r"visual(?:ly)?[- ]ground|referring (?:express|segment)|open[- ]vocabulary"
            r"|object detect|segment anything",
            r"视觉定位|指代(?:分割|表达)|开放词汇|目标检测|图像分割",
        ),
        _topic(
            "document-understanding",
            "文档理解",
            "document understanding",
            r"document (?:understand|question|pars|layout)|(?-i:OCR)\b|chart (?:understand|question)",
            r"文档(?:理解|解析|问答)|图表理解|文字识别",
            "document understanding vision-language model",
        ),
        _topic(
            "vision-encoder",
            "视觉编码器",
            "vision encoder",
            r"(?:vision|visual|image)[- ]encod|vision transformer|(?-i:ViTs?|SigLIP|DINO)\b"
            r"|image recognition",
            r"(?:视觉|图像)(?:的)?编码",
            "efficient vision encoder",
            "vision transformer",
        ),
        _topic(
            "multimodal-embedding",
            "多模态嵌入",
            "multimodal embeddings",
            r"(?:multi-?modal|cross-modal|universal|unified) (?:embed|represent|retriev)"
            r"|(?:multi-?modal|cross-modal)[- ]\w+ (?:embed|represent)"
            r"|contrastive (?:language|image)|(?-i:CLIP)\b|natural language supervision",
            r"(?:多模态|跨模态|统一)(?:统一)?(?:的)?(?:嵌入|表示|表征|检索)|图文对比",
            "multimodal embedding model",
            "contrastive language-image pretraining",
        ),
        _topic(
            "vision-language-model*",
            "视觉语言模型",
            "vision-language models",
            r"vision[- ]language|(?-i:VLMs?|MLLMs?|LMMs?|LLaVA)|VL\b"
            r"|multi-?modal (?:large )?(?:language )?model|multimodal LLM",
            r"视觉语言(?:大)?模型|多模态大(?:语言)?模型",
        ),
        _topic(
            "multimodal*", "多模态", "multimodal learning", r"multi-?modal", r"多模态"
        ),
    ),
    "generation": (
        _topic(
            "video-generation",
            "视频生成",
            "video generation",
            r"video (?:generat|synthes|diffus|predict)|text[- ]to[- ]video|generative video"
            r"|video models?\b",
            r"视频(?:生成|扩散|预测)|文生视频|生成式视频",
            "video generation model",
            "video diffusion model",
        ),
        _topic(
            "image-generation",
            "图像生成",
            "image generation",
            r"(?:image|visual) (?:generat|synthes|edit)|text[- ]to[- ]image|image tokeni",
            r"图像(?:生成|编辑|合成)|文生图",
            "text-to-image generation",
        ),
        _topic(
            "flow-matching",
            "流匹配",
            "flow matching",
            r"flow[- ]match|rectified flow|consistency model",
            r"流匹配|整流流|一致性模型",
        ),
        _topic(
            "diffusion-model",
            "扩散模型",
            "diffusion models",
            r"diffusion|denois|score[- ]based|(?-i:DiTs?)\b",
            r"扩散|去噪",
            "diffusion model",
        ),
        _topic(
            "world-model",
            "世界模型",
            "world models",
            r"world (?:model|simulat)|(?-i:Genie|JEPA)\b",
            r"世界模型",
            "world model",
        ),
    ),
    "retrieval": (
        _topic(
            "rag",
            "检索增强生成",
            "retrieval-augmented generation",
            r"retrieval[- ]augment|(?-i:RAG)\b|(?:open-domain|knowledge[- ]intensive) (?:question|QA)"
            r"|multi-?hop",
            r"检索增强|知识库问答|多跳",
        ),
        _topic(
            "query-expansion",
            "查询改写",
            "query expansion",
            r"query (?:expan|rewrit|reformul|fan-?out|decompos|generat)|fan-?out|sub-?quer",
            r"查询(?:改写|扩展|重写|分解|扇出|生成)|扇出|子查询",
            "query expansion language model",
            "query rewriting retrieval",
        ),
        _topic(
            "reranking",
            "重排序",
            "reranking",
            r"re-?rank|learning to rank|semantic rank|listwise rank",
            r"重排(?:序)?|语义排序|排序学习",
            "passage reranking",
            "language model reranker",
        ),
        _topic(
            "matryoshka",
            "嵌套表示",
            "Matryoshka representation learning",
            r"matryoshka|nested (?:represent|embed)",
            r"嵌套(?:表示|表征|嵌入)|俄罗斯套娃",
        ),
        _topic(
            "dense-retrieval",
            "向量检索",
            "dense retrieval",
            r"dense (?:passage )?retriev|vector (?:search|database|retriev)|nearest neighbou?r"
            r"|(?:text|sentence)[- ]embed|embeddings?\b|(?-i:MTEB|BEIR)\b|semantic search"
            r"|(?:set-valued|neural|diversified) retriev",
            r"(?:向量|稠密|语义|集合值)(?:检索|搜索|数据库)|文本(?:嵌入|向量)|嵌入模型|向量嵌入",
            "dense retrieval",
            "text embedding model",
        ),
        _topic(
            "text-to-sql",
            "自然语言转 SQL",
            "text-to-SQL",
            r"text[- ]to[- ]SQL|(?-i:NL2SQL|SQL)\b|natural language interface",
            r"(?:自然语言|文本)(?:转|到) ?SQL",
            "text-to-SQL",
        ),
        _topic(
            "semantic-operators",
            "用大模型查数据",
            "LLM-powered semantic query processing",
            r"semantic (?:operator|filter|join|aggregat)|AI quer|LLM[- ]powered (?:semantic )?(?:quer|data|analy)"
            r"|(?-i:BigQuery|AlloyDB|HTAP)\b|query (?:approximat|engine|processing|optimi)",
            r"语义(?:算子|过滤|连接)|AI ?查询|查询(?:近似|引擎|处理|优化)|查数据",
            "semantic operators language model",
            "LLM query processing",
        ),
        _topic(
            "knowledge-graph",
            "知识图谱",
            "knowledge graphs",
            r"knowledge graph|knowledge base|entity link",
            r"知识图谱|知识库",
            "knowledge graph language model",
        ),
    ),
    "data": (
        _topic(
            "synthetic-data",
            "合成数据",
            "synthetic data generation",
            r"synthetic (?:data|supervis|train|quer|corpus)|data (?:synthes|augment)"
            r"|dataset generat|self-instruct",
            r"合成(?:训练)?(?:数据|监督)|数据(?:合成|增强)|数据集(?:的)?生成",
            "synthetic data language model",
        ),
        _topic(
            "data-contamination",
            "数据污染",
            "benchmark contamination",
            r"(?:data|benchmark|test[- ]set) (?:contaminat|leak)|contamination|memori[sz]ation",
            r"数据(?:污染|泄漏)|(?:评测|基准)污染",
        ),
        _topic(
            "data-selection",
            "数据选择",
            "training data selection",
            r"data (?:select|curat|filter|attribut|quality)|coreset|(?:sample|data)[- ]efficien",
            r"数据(?:选择|筛选|过滤|质量)|样本(?:高效|效率)",
            "data selection language model",
        ),
        _topic(
            "llm-judge",
            "模型评审",
            "LLM-as-a-judge",
            r"as[- ]a[- ]judge|LLM (?:judg|evaluator)|(?-i:Chatbot Arena)",
            r"(?:大)?模型(?:评审|裁判|评委)|裁判模型",
        ),
        _topic(
            "benchmark*",
            "评测基准",
            "benchmarks for language models",
            r"benchmark|leaderboard|holistic eval",
            r"基准|评测",
        ),
    ),
    "safety": (
        _topic(
            "jailbreak-safety",
            "越狱与安全",
            "LLM safety and jailbreaks",
            r"jailbreak|red[- ]team|prompt inject|(?:LLM|AI|model) safety|backdoor|harmful",
            r"越狱|红队|提示注入|(?:模型|内容)安全|后门|有害",
            "jailbreak language model",
            "LLM safety",
        ),
        _topic(
            "hallucination",
            "幻觉与事实性",
            "hallucination",
            r"hallucinat|factual|faithful|groundedness|truthful",
            r"幻觉|事实性|忠实",
            "hallucination language model",
        ),
        _topic(
            "alignment",
            "模型对齐",
            "AI alignment",
            r"(?:AI|value|safety|superhuman)[- ]align|alignment (?:fak|research|tax)"
            r"|weak-to-strong|scalable oversight|constitutional AI",
            r"(?:价值|安全|模型|超级)对齐|可扩展监督",
            "AI alignment language model",
        ),
        _topic(
            "watermark",
            "水印",
            "LLM watermarking",
            r"watermark|(?:AI|machine)[- ]generated text",
            r"水印|生成文本检测",
        ),
        _topic(
            "uncertainty",
            "不确定性",
            "uncertainty estimation",
            r"uncertain|calibrat|confidence|conformal|unsure",
            r"不确定性|校准|置信度",
            "uncertainty estimation language model",
        ),
    ),
    "interpretability": (
        _topic(
            "interpretability",
            "可解释性",
            "interpretability of language models",
            r"interpretab|mechanistic|sparse autoencoder|circuit|probing|attention sink",
            r"可解释|机制(?:性)?解释|探针|注意力(?:汇聚|沉降)",
            "mechanistic interpretability",
        ),
        _topic(
            "learning-theory",
            "理论分析",
            "theory of deep learning",
            r"gradient (?:flow|dynamic)|theoretical(?:ly)? (?:analy|guarant|show)|theory of"
            r"|sample complexity"
            r"|generali[sz]ation bound|expressiv",
            r"梯度流|理论(?:分析|保证)|样本复杂度|表达能力",
            "theoretical analysis of transformers",
        ),
    ),
    "training": (
        _topic(
            "scaling-law",
            "缩放律",
            "scaling laws",
            r"scaling laws?|compute[- ]optimal|emergent abilit",
            r"缩放(?:定)?律|规模定律|涌现",
            "scaling laws language models",
        ),
        _topic(
            "distributed-training",
            "分布式训练",
            "distributed training",
            r"(?:distributed|decentrali[sz]ed) (?:train|optimi)|(?:data|model|tensor|pipeline) parallel"
            r"|(?-i:ZeRO|FSDP|Megatron|DiLoCo)\b|communication[- ]effici",
            r"(?:分布式|去中心化)(?:训练)?|并行训练",
            "distributed training language model",
        ),
        _topic(
            "optimizer",
            "优化器",
            "optimizers for deep learning",
            r"optimi[sz]ers?\b|(?-i:Adam|AdamW|Muon|SGD|Shampoo)\b|stochastic optimi|learning rate|weight decay",
            r"优化器|学习率",
            "optimizer language model training",
        ),
        _topic(
            "model-merging",
            "模型合并",
            "model merging",
            r"model (?:merg|soup)|task (?:arithmetic|vector)|weight (?:interpolat|averag)",
            r"模型合并|任务向量|权重(?:插值|平均)",
        ),
        _topic(
            "continual-learning",
            "持续学习",
            "continual learning",
            r"continual|lifelong|catastrophic forget",
            r"持续学习|终身学习|灾难性遗忘",
            "continual learning language model",
        ),
        _topic(
            "contrastive-learning",
            "对比学习",
            "contrastive representation learning",
            r"contrastive|self-supervis",
            r"对比学习|自监督",
            "contrastive representation learning",
        ),
        _topic(
            "in-context-learning",
            "上下文学习",
            "in-context learning",
            r"in-context|(?-i:ICL)\b|few-shot",
            r"上下文(?:中)?学习|少样本",
            "in-context learning language model",
        ),
        _topic(
            "multilingual",
            "多语言",
            "multilingual language models",
            r"multi-?lingual|cross-?lingual|machine translat",
            r"多语言|跨语言|机器翻译",
            "multilingual language model",
        ),
        _topic(
            "pretraining*",
            "预训练",
            "language model pre-training",
            r"pre-?train(?:ing|s)\b",
            r"预训练",
        ),
        _topic(
            "model-report*",
            "模型报告",
            "open language models",
            r"technical report|system card|herd of models|open[- ](?:(?:weight|source) (?:model|LLM|language)|language model)",
            r"(?:技术|模型)报告|开源(?:大)?模型",
        ),
        _topic(
            "language-model*",
            "大语言模型",
            "large language models",
            r"language models?|(?-i:LLMs?)\b",
            r"大(?:语言)?模型|语言模型",
        ),
    ),
    "embodied": (
        _topic(
            "embodied-ai",
            "具身智能",
            "embodied AI",
            r"embodied|robot|(?-i:VLA)\b|vision-language-action|autonomous driv",
            r"具身|机器人|自动驾驶",
            "vision-language-action model",
        ),
    ),
    "speech": (
        _topic(
            "speech-audio",
            "语音与音频",
            "speech and audio language models",
            r"speech|audio|(?-i:TTS|ASR)\b|spoken",
            r"语音|音频",
            "speech language model",
        ),
    ),
    "applications": (
        _topic(
            "domain-adaptation",
            "领域微调",
            "domain adaptation of language models",
            r"domain[- ](?:adapt|speciali|expert)|speciali[sz]ed (?:model|LLM|language)"
            r"|specializer|democrati[sz]\w* (?:LLM )?fine-?tun",
            r"领域(?:适配|微调|适应|专用|特化)|专用模型",
            "domain-specific language model fine-tuning",
        ),
        _topic(
            "medical-ai",
            "医疗",
            "medical language models",
            r"medical|clinical|biomed|radiolog",
            r"医疗|医学|临床",
            "medical language model",
        ),
        _topic(
            "recommendation",
            "推荐系统",
            "recommender systems",
            r"recommender|recommendation (?:system|model)|collaborative filter|click-through",
            r"推荐系统|协同过滤|点击率",
            "recommendation language model",
        ),
        _topic(
            "personalization",
            "个性化",
            "personalized language models",
            r"personali[sz]|user (?:profil|simulat)|personas?\b",
            r"个性化|用户(?:画像|模拟)|角色扮演",
            "personalization language model",
        ),
    ),
}

#: 按 ``id`` 取词条
TOPICS: Final[dict[str, Topic]] = {
    topic.id: replace(topic, area=area)
    for area, topics in _TABLE.items()
    for topic in topics
}


def count_topics(text: str) -> list[tuple[Topic, int]]:
    """文中出现的主题及次数：次数多者在前，相同时有区分度的、具体的在前。"""
    found = [
        (topic, count)
        for topic in TOPICS.values()
        if (count := sum(1 for _ in topic.pattern.finditer(text)))
    ]
    return sorted(found, key=lambda item: (-item[1], item[0].broad))


def topics_in(text: str) -> list[Topic]:
    """文中出现的主题，按出现次数排序。"""
    return [topic for topic, _ in count_topics(text)]


__all__ = ["AREAS", "TOPICS", "Topic", "count_topics", "topics_in"]
