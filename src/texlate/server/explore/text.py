"""小规模文献的内容向量：TF-IDF 加余弦相似度，不依赖数值库。

几百篇以内的论文库用它足够区分主题，且每个维度都是可读的词，推荐理由
可以直接说明「共同的关键词是什么」。
"""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping

Vector = dict[str, float]

_WORD = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*|[一-鿿]+")
_STOP_WORDS = """
a about above across after again all also although among an and another any are
around as at based be because been before being best better between beyond both but
by can could demonstrate different do does doing down during each effective
effectively efficient eg et al even existing experiments extensive few find finally
first for framework from further furthermore given has have having here high higher
how however i ie if important improve improved improves in including into introduce
is it its itself large learning less low lower make many may method methods model
models more moreover most much multiple must need new no non not novel of often on
one only onto or other our over own paper papers per performance perform performs
present propose proposed provide provides recent recently result results same second
several shall should show shown shows significant significantly simple since single
so some specifically state-of-the-art still strong study such than that the their
them then there therefore these they third this those through thus to today together
too two under unlike up upon us use used using various very via was we well were
what when where whether which while who whom whose why will with within without work
works would yet you your data training trained train task tasks approach approaches
problem problems system systems language neural network networks deep
"""
_STOP = frozenset(_STOP_WORDS.split())
_CJK_MIN = 0x4E00
#: 更短的小写词多为虚词或变量名；更短的复数形式（bus、gas）本就是单数
_MIN_WORD = 3
_MIN_PLURAL = 5


def tokens(text: str) -> list[str]:
    """英文取词与相邻双词，中文取相邻双字。"""
    out: list[str] = []
    prev = ""
    for match in _WORD.finditer(text):
        word = match.group()
        if ord(word[0]) >= _CJK_MIN:
            out.extend(word[i : i + 2] for i in range(len(word) - 1))
            prev = ""
            continue
        low = word.lower()
        if low in _STOP or (len(low) < _MIN_WORD and not word.isupper()):
            prev = ""
            continue
        # 复数还原只处理最常见的 s 结尾，避免把 bias、loss 截短。
        if len(low) >= _MIN_PLURAL and low.endswith("s") and low[-2] not in "aious":
            low = low[:-1]
        out.append(low)
        if prev:
            out.append(f"{prev} {low}")
        prev = low
    return out


class Space:
    """一组文档共享的词权空间；``docs`` 的值是若干 ``(文本, 权重)``。"""

    def __init__(self, docs: Mapping[str, Iterable[tuple[str, float]]]) -> None:
        """统计词频与文档频率，并预先归一化每篇文档。"""
        found: dict[str, Vector] = {}
        df: Counter[str] = Counter()
        for key, parts in docs.items():
            tf = counts(parts)
            found[key] = tf
            df.update(tf.keys())
        self._total = max(1, len(found))
        self._df = df
        self.vectors: dict[str, Vector] = {
            key: self._scale(tf) for key, tf in found.items()
        }
        self._postings: dict[str, list[tuple[str, float]]] = {}
        for key, vector in self.vectors.items():
            for term, value in vector.items():
                self._postings.setdefault(term, []).append((key, value))

    def embed(self, parts: Iterable[tuple[str, float]]) -> Vector:
        """把空间外的文本投影进来。"""
        return self.project(counts(parts))

    def project(self, found: Vector) -> Vector:
        """由词频得到向量，空间里没出现过的词不算。

        这些词占一篇新论文向量长度的八成以上，又不可能与谁相同，留着只会冲淡相似度。
        """
        return self._scale({t: n for t, n in found.items() if t in self._df})

    def nearest(self, vector: Vector, limit: int) -> list[str]:
        """与给定向量最相似的几篇文档，最像的在前；经倒排表计算，文档多也不慢。"""
        total: dict[str, float] = {}
        for term, value in vector.items():
            for key, weight in self._postings.get(term, ()):
                total[key] = total.get(key, 0.0) + value * weight
        return sorted(total, key=lambda key: (-total[key], key))[:limit]

    def shared(self, key: str) -> Vector:
        """某篇文档里别的文档也用到的词；拿它与其他文档比较，同样是为了不被冲淡。"""
        return _unit({t: v for t, v in self.vectors[key].items() if self._df[t] > 1})

    def _scale(self, tf: Vector) -> Vector:
        return _unit(
            {
                term: (1 + math.log(count))
                * math.log((1 + self._total) / (1 + self._df.get(term, 0)) + 1)
                for term, count in tf.items()
            }
        )


def _unit(vector: Vector) -> Vector:
    norm = math.sqrt(sum(v * v for v in vector.values())) or 1.0
    return {term: value / norm for term, value in vector.items()}


def counts(parts: Iterable[tuple[str, float]]) -> Vector:
    """若干 ``(文本, 权重)`` 合计的加权词频。"""
    tf: Vector = {}
    for text, weight in parts:
        for token in tokens(text):
            tf[token] = tf.get(token, 0.0) + weight
    # 权重小于 1 的零星词不参与，对数缩放也不会出现负值。
    return {term: value for term, value in tf.items() if value >= 1}


def cosine(a: Vector, b: Vector) -> float:
    """两个已归一化向量的相似度。"""
    if len(a) > len(b):
        a, b = b, a
    return sum(value * b[term] for term, value in a.items() if term in b)


def shared_terms(a: Vector, b: Vector, limit: int = 3) -> list[str]:
    """对相似度贡献最大的共同词，双词优先于被它包含的单词。"""
    ranked = sorted(
        (term for term in a if term in b), key=lambda t: a[t] * b[t], reverse=True
    )
    out: list[str] = []
    for term in ranked:
        if any(term in kept or kept in term for kept in out):
            continue
        out.append(term)
        if len(out) == limit:
            break
    return out


def mean(vectors: Iterable[tuple[Vector, float]]) -> Vector:
    """按权重合成归一化中心，用于主题和分组。"""
    total: Vector = {}
    for vector, weight in vectors:
        for term, value in vector.items():
            total[term] = total.get(term, 0.0) + value * weight
    return _unit(total)
