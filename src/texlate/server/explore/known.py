"""广为人知的论文平时怎么叫：题目里没写名字的，按题目查这张表。

题目本身带名字的不收，如 ``LoRA: Low-Rank Adaptation of …``，那是 ``nickname`` 的事。
"""

from __future__ import annotations

import re

_KNOWN = {
    # 语言模型
    "Attention Is All You Need": "Transformer",
    "Improving Language Understanding by Generative Pre-Training": "GPT-1",
    "Language Models are Unsupervised Multitask Learners": "GPT-2",
    "Language Models are Few-Shot Learners": "GPT-3",
    "Training Language Models to Follow Instructions with Human Feedback": "InstructGPT",
    "Exploring the Limits of Transfer Learning with a Unified Text-to-Text Transformer": "T5",
    "Scaling Laws for Neural Language Models": "Scaling Laws",
    "Training Compute-Optimal Large Language Models": "Chinchilla",
    "Scaling Language Models: Methods, Analysis & Insights from Training Gopher": "Gopher",
    "The Llama 3 Herd of Models": "Llama 3",
    "Mixtral of Experts": "Mixtral",
    "Textbooks Are All You Need": "phi-1",
    "Finetuned Language Models Are Zero-Shot Learners": "FLAN",
    "Scaling Instruction-Finetuned Language Models": "Flan-T5",
    "Neural Machine Translation of Rare Words with Subword Units": "BPE",
    "Deep Contextualized Word Representations": "ELMo",
    "Long Short-Term Memory": "LSTM",
    "Sequence to Sequence Learning with Neural Networks": "Seq2Seq",
    "Efficient Estimation of Word Representations in Vector Space": "word2vec",
    # 推理与强化学习
    "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models": "CoT",
    "Large Language Models are Zero-Shot Reasoners": "Zero-Shot CoT",
    "Self-Consistency Improves Chain of Thought Reasoning in Language Models": "Self-Consistency",
    "Tree of Thoughts: Deliberate Problem Solving with Large Language Models": "Tree of Thoughts",
    "Solving Quantitative Reasoning Problems with Language Models": "Minerva",
    "Training Large Language Models to Reason in a Continuous Latent Space": "Coconut",
    "Scaling Latent Reasoning via Looped Language Models": "Ouro",
    "Proximal Policy Optimization Algorithms": "PPO",
    "Trust Region Policy Optimization": "TRPO",
    "High-Dimensional Continuous Control Using Generalized Advantage Estimation": "GAE",
    "Direct Preference Optimization: Your Language Model is Secretly a Reward Model": "DPO",
    "Back to Basics: Revisiting REINFORCE Style Optimization for Learning from Human Feedback "
    "in LLMs": "RLOO",
    "Group Sequence Policy Optimization": "GSPO",
    "Understanding R1-Zero-Like Training: A Critical Perspective": "Dr. GRPO",
    "Self-Play Fine-Tuning Converts Weak Language Models to Strong Language Models": "SPIN",
    "Reinforced Self-Training (ReST) for Language Modeling": "ReST",
    "Beyond Human Data: Scaling Self-Training for Problem-Solving with Language Models": "ReST-EM",
    "On-Policy Distillation of Language Models: Learning from Self-Generated Mistakes": "GKD",
    "Training a Helpful and Harmless Assistant with Reinforcement Learning from Human Feedback": (
        "HH-RLHF"
    ),
    "Mastering the Game of Go with Deep Neural Networks and Tree Search": "AlphaGo",
    "Mastering the Game of Go without Human Knowledge": "AlphaGo Zero",
    "Mastering Chess and Shogi by Self-Play with a General Reinforcement Learning Algorithm": (
        "AlphaZero"
    ),
    "Mathematical Discoveries from Program Search with Large Language Models": "FunSearch",
    # 推理加速与架构
    "Fast Inference from Transformers via Speculative Decoding": "Speculative Decoding",
    "Accelerating Large Language Model Decoding with Speculative Sampling": "Speculative Sampling",
    "Efficient Memory Management for Large Language Model Serving with PagedAttention": "vLLM",
    "Efficiently Programming Large Language Models using SGLang": "SGLang",
    "Efficient Streaming Language Models with Attention Sinks": "StreamingLLM",
    "Fast Transformer Decoding: One Write-Head is All You Need": "MQA",
    "Generating Long Sequences with Sparse Transformers": "Sparse Transformer",
    "Native Sparse Attention: Hardware-Aligned and Natively Trainable Sparse Attention": "NSA",
    "Ring Attention with Blockwise Transformers for Near-Infinite Context": "Ring Attention",
    "Outrageously Large Neural Networks: The Sparsely-Gated Mixture-of-Experts Layer": (
        "Sparsely-Gated MoE"
    ),
    "Decoupled Weight Decay Regularization": "AdamW",
    "Root Mean Square Layer Normalization": "RMSNorm",
    "GLU Variants Improve Transformer": "SwiGLU",
    "Deep Residual Learning for Image Recognition": "ResNet",
    # 视觉与多模态
    "An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale": "ViT",
    "Learning Transferable Visual Models From Natural Language Supervision": "CLIP",
    "Sigmoid Loss for Language Image Pre-Training": "SigLIP",
    "Visual Instruction Tuning": "LLaVA",
    "Improved Baselines with Visual Instruction Tuning": "LLaVA-1.5",
    "Emerging Properties in Self-Supervised Vision Transformers": "DINO",
    "Masked Autoencoders Are Scalable Vision Learners": "MAE",
    "A Simple Framework for Contrastive Learning of Visual Representations": "SimCLR",
    "Momentum Contrast for Unsupervised Visual Representation Learning": "MoCo",
    "Is Space-Time Attention All You Need for Video Understanding?": "TimeSformer",
    "An Image is Worth 1/2 Tokens After Layer 2: Plug-and-Play Inference Acceleration for Large "
    "Vision-Language Models": "FastV",
    "Robust Speech Recognition via Large-Scale Weak Supervision": "Whisper",
    # 生成
    "Auto-Encoding Variational Bayes": "VAE",
    "Generative Adversarial Nets": "GAN",
    "Generative Adversarial Networks": "GAN",
    "Denoising Diffusion Probabilistic Models": "DDPM",
    "Denoising Diffusion Implicit Models": "DDIM",
    "Score-Based Generative Modeling through Stochastic Differential Equations": "Score SDE",
    "High-Resolution Image Synthesis with Latent Diffusion Models": "Latent Diffusion",
    "Scalable Diffusion Models with Transformers": "DiT",
    "Flow Matching for Generative Modeling": "Flow Matching",
    "Zero-Shot Text-to-Image Generation": "DALL·E",
    "Hierarchical Text-Conditional Image Generation with CLIP Latents": "DALL·E 2",
    "Photorealistic Text-to-Image Diffusion Models with Deep Language Understanding": "Imagen",
    # 检索与评测
    "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks": "RAG",
    "Dense Passage Retrieval for Open-Domain Question Answering": "DPR",
    "Representation Learning with Contrastive Predictive Coding": "CPC",
    "Matryoshka Representation Learning": "Matryoshka",
    "Measuring Massive Multitask Language Understanding": "MMLU",
    "Measuring Mathematical Problem Solving With the MATH Dataset": "MATH",
    "Training Verifiers to Solve Math Word Problems": "GSM8K",
    "Evaluating Large Language Models Trained on Code": "HumanEval",
    "Program Synthesis with Large Language Models": "MBPP",
    "Judging LLM-as-a-Judge with MT-Bench and Chatbot Arena": "MT-Bench",
    "Beyond the Imitation Game: Quantifying and Extrapolating the Capabilities of Language "
    "Models": "BIG-bench",
    "Can LLM Already Serve as A Database Interface? A BIg Bench for Large-Scale Database "
    "Grounded Text-to-SQLs": "BIRD",
    # 智能体
    "The AI Scientist: Towards Fully Automated Open-Ended Scientific Discovery": "AI Scientist",
}


def _plain(title: str) -> str:
    """只留字母和数字：文献条目里的大小写与标点常和正式题目不同。"""
    return re.sub(r"[^a-z0-9]+", "", title.lower())


_BY_TITLE = {_plain(title): name for title, name in _KNOWN.items()}


def known_name(title: str) -> str:
    """这篇论文大家平时的叫法；不在表里时为空。"""
    return _BY_TITLE.get(_plain(title), "")


__all__ = ["known_name"]
