"""glossary：四级合并优先级 / 文档级过滤 / yaml 装载归一（v5：ph 恒等注入已删）。"""

from pathlib import Path

import pytest

from texlate.llm.terms import glossary as gl

#: 跳过 user 术语表层的哨兵路径（永不存在的文件——user_path=None 会改走
#: USER_GLOSSARY_PATH 默认位，语义不同，勿换）。
NO_USER = Path("/nonexistent")


@pytest.fixture
def terms_dir(tmp_path: Path) -> Path:
    d = tmp_path / "terms"
    d.mkdir()
    (d / "default.csv").write_text(
        "attention,注意力\nAGI,AGI\nmodel,模型\n", encoding="utf-8"
    )
    (d / "cs.LG.csv").write_text("model,模型(LG)\nloss,损失\n", encoding="utf-8")
    (d / "cs.CV.csv").write_text("model,模型(CV)\nfeature,特征\n", encoding="utf-8")
    (d / "index.yaml").write_text(
        "cs.LG: cs.LG.csv\ncs.CV: cs.CV.csv\n", encoding="utf-8"
    )
    return d


class TestTieredMerge:
    def test_default_fallback(self, terms_dir: Path) -> None:
        g = gl.Glossary.load(terms_dir=terms_dir, user_path=NO_USER)
        assert g.terms["attention"].zh == "注意力"
        assert g.terms["AGI"].zh == "AGI"  # 保原语条目

    def test_category_union_first_hit_wins(self, terms_dir: Path) -> None:
        g = gl.Glossary.load(
            terms_dir=terms_dir,
            categories=["cs.LG", "cs.CV"],
            user_path=NO_USER,
        )
        assert g.terms["loss"].zh == "损失"
        assert g.terms["feature"].zh == "特征"
        # 同 term 双 category 命中：声明序先写者胜
        assert g.terms["model"].zh == "模型(LG)"

    def test_user_overrides_category(self, terms_dir: Path, tmp_path: Path) -> None:
        user = tmp_path / "glossary.yaml"
        user.write_text("model: 用户模型\n", encoding="utf-8")
        g = gl.Glossary.load(terms_dir=terms_dir, categories=["cs.LG"], user_path=user)
        assert g.terms["model"].zh == "用户模型"

    def test_local_between_user_and_category(
        self, terms_dir: Path, tmp_path: Path
    ) -> None:
        local = tmp_path / "glossary.local.yaml"
        local.write_text("model: 本地模型\nloss: 本地损失\n", encoding="utf-8")
        g = gl.Glossary.load(
            terms_dir=terms_dir,
            categories=["cs.LG"],
            user_path=NO_USER,
            local_path=local,
        )
        assert g.terms["model"].zh == "本地模型"
        assert g.terms["loss"].zh == "本地损失"

    @pytest.mark.parametrize("layer", ["user_path", "local_path"])
    def test_written_term_wins_in_any_letter_case(
        self, terms_dir: Path, tmp_path: Path, layer: str
    ) -> None:
        """随包词表写作 attention，用户写 Attention，提示里只留用户的译法。"""
        mine = tmp_path / "mine.yaml"
        mine.write_text("Attention: 注意\n", encoding="utf-8")
        layers = {"user_path": NO_USER, layer: mine}
        g = gl.Glossary.load(terms_dir=terms_dir, **layers)
        assert g.doc_filter(["attention is all you need"]) == {"Attention": "注意"}

    def test_csv_single_column_is_identity(self, tmp_path: Path) -> None:
        f = tmp_path / "t.csv"
        f.write_text("Transformer\n", encoding="utf-8")
        assert gl.load_table(f) == {"Transformer": "Transformer"}


class TestPlaceholderLayerRemoved:
    """v5：⑤层 ph→ph 恒等注入已删——占位符点名走 manifest（placeholders 模块）。"""

    def test_placeholders_kwarg_gone(self, terms_dir: Path) -> None:
        with pytest.raises(TypeError):
            gl.Glossary.load(  # ty: ignore[call-arg]
                terms_dir=terms_dir,
                user_path=NO_USER,
                placeholders=["[[MATH_2]]"],
            )

    def test_ph_shaped_term_is_ordinary(self) -> None:
        """占位符同形的 en 行不再有 corpus 直通特权——按真术语命中过滤。"""
        g = gl.Glossary()
        g.terms["[[MATH_2]]"] = gl.TermEntry("[[MATH_2]]", "数学二号", "user")
        assert g.doc_filter(["irrelevant text"]) == {}
        assert g.doc_filter(["see [[MATH_2]] here"]) == {"[[MATH_2]]": "数学二号"}


class TestDocFilter:
    def test_filters_to_doc_occurrence(self, terms_dir: Path) -> None:
        g = gl.Glossary.load(terms_dir=terms_dir, user_path=NO_USER)
        out = g.doc_filter(["we use attention here", "no match text"])
        assert "attention" in out
        assert "model" not in out  # 未出现则不入表

    def test_boundary_respects_word_chars(self, terms_dir: Path) -> None:
        g = gl.Glossary.load(terms_dir=terms_dir, user_path=NO_USER)
        out = g.doc_filter(["the models are great"])  # "models" 不命中 "model"
        assert "model" not in out

    def test_case_insensitive(self, terms_dir: Path) -> None:
        g = gl.Glossary.load(terms_dir=terms_dir, user_path=NO_USER)
        out = g.doc_filter(["ATTENTION is all you need"])
        assert "attention" in out

    def test_ph_shaped_terms_sort_with_real_terms(self) -> None:
        """v5：占位符同形行无 ``sort_key`` 尾排特权——混在真术语 ``en.lower()`` 序里。"""
        g = gl.Glossary()
        g.terms["zzz"] = gl.TermEntry("zzz", "Z", "user")
        g.terms["[[MATH_2]]"] = gl.TermEntry("[[MATH_2]]", "M2", "user")
        g.terms["[[MATH_10]]"] = gl.TermEntry("[[MATH_10]]", "M10", "user")
        out = g.doc_filter(["x [[MATH_2]] [[MATH_10]] zzz y"])
        # en.lower() 字典序——"[["(0x5B) 排在字母前，数字尾按字符序
        assert list(out) == ["[[MATH_10]]", "[[MATH_2]]", "zzz"]


class TestDocFilterWsFlex:
    """E24 qual:glossary-ws-flex——多词术语词内空白/``~`` 折缝化匹配。"""

    @pytest.fixture
    def g(self, tmp_path: Path) -> gl.Glossary:
        d = tmp_path / "terms"
        d.mkdir()
        (d / "default.csv").write_text(
            "computer vision,计算机视觉\nMaximum Likelihood,最大似然\n"
            "domain adaptation,域适应\nsingle,单词\n",
            encoding="utf-8",
        )
        return gl.Glossary.load(terms_dir=d, user_path=NO_USER)

    def test_tilde_joined(self, g: gl.Glossary) -> None:
        assert "computer vision" in g.doc_filter(["we use computer~vision here"])

    def test_newline_broken(self, g: gl.Glossary) -> None:
        assert "Maximum Likelihood" in g.doc_filter(["the Maximum\nLikelihood est"])

    def test_multi_space_and_tab(self, g: gl.Glossary) -> None:
        assert "domain adaptation" in g.doc_filter(["domain  adaptation"])
        assert "domain adaptation" in g.doc_filter(["domain\tadaptation"])

    def test_normal_form_still_hits(self, g: gl.Glossary) -> None:
        assert "computer vision" in g.doc_filter(["computer vision works"])

    def test_boundary_still_enforced(self, g: gl.Glossary) -> None:
        # 折缝化只松词内空隙——词边界 lookaround 不动：singles 不命中 single
        assert "single" not in g.doc_filter(["the singles club"])
        # 缝跨不进字母：computerXvision 不命中
        assert "computer vision" not in g.doc_filter(["computerXvision"])

    def test_term_with_literal_tilde_splits_clean(self, tmp_path: Path) -> None:
        d = tmp_path / "terms"
        d.mkdir()
        (d / "default.csv").write_text("a~b,甲乙\n", encoding="utf-8")
        g = gl.Glossary.load(terms_dir=d, user_path=NO_USER)
        assert "a~b" in g.doc_filter(["x a b y"])
        assert "a~b" in g.doc_filter(["x a~b y"])


class TestLoadIndex:
    def test_comma_string_and_list_forms(self, tmp_path: Path) -> None:
        p = tmp_path / "index.yaml"
        p.write_text(
            "cs.LG: lg.csv, ml.csv\ncs.CV: [cv.csv, extra.csv]\n", encoding="utf-8"
        )
        assert gl.load_index(p) == {
            "cs.LG": ["lg.csv", "ml.csv"],
            "cs.CV": ["cv.csv", "extra.csv"],
        }

    def test_missing_file_empty(self, tmp_path: Path) -> None:
        assert gl.load_index(tmp_path / "none.yaml") == {}

    def test_reject_non_string_list_value(self, tmp_path: Path) -> None:
        p = tmp_path / "index.yaml"
        p.write_text("cs.LG:\n  a: 1\n", encoding="utf-8")
        with pytest.raises(TypeError, match="string or list"):
            gl.load_index(p)


class TestLoadYaml:
    def test_flat_map(self, tmp_path: Path) -> None:
        p = tmp_path / "g.yaml"
        p.write_text("a: 1\nb: 2\n# comment\nc: 三\n", encoding="utf-8")
        assert gl.load_yaml(p) == {"a": "1", "b": "2", "c": "三"}

    def test_nested_map(self, tmp_path: Path) -> None:
        p = tmp_path / "g.yaml"
        p.write_text("term:\n  target: 译\n  context: ctx\n", encoding="utf-8")
        assert gl.load_yaml(p) == {"term": "译"}

    def test_flatten_structured(self) -> None:
        out = gl.flatten_terms(
            {"a": "1", "b": {"target": "2", "context": "x"}}, name="t"
        )
        assert out == {"a": "1", "b": "2"}

    def test_reject_top_level_list(self, tmp_path: Path) -> None:
        p = tmp_path / "g.yaml"
        p.write_text("- list item\n", encoding="utf-8")
        with pytest.raises(TypeError, match="must be a mapping"):
            gl.load_yaml(p)

    def test_reject_list_value(self, tmp_path: Path) -> None:
        p = tmp_path / "g.yaml"
        p.write_text("term:\n  - a\n  - b\n", encoding="utf-8")
        with pytest.raises(TypeError, match="list value"):
            gl.load_yaml(p)

    def test_inline_comment(self, tmp_path: Path) -> None:
        p = tmp_path / "g.yaml"
        p.write_text("a: b # note\n", encoding="utf-8")
        assert gl.load_yaml(p) == {"a": "b"}


class TestLoadCsv:
    def test_bom_csv(self, tmp_path: Path) -> None:
        """utf-8-sig：Excel 导出的 BOM 文件首行 en 不黏 U+FEFF（曾静默查无此词）。"""
        f = tmp_path / "g.csv"
        f.write_text("attention,注意力\nmodel,模型\n", encoding="utf-8-sig")
        assert gl.load_csv(f) == {"attention": "注意力", "model": "模型"}


class TestSaveYaml:
    def test_reads_back_what_was_written(self, tmp_path: Path) -> None:
        """译法可以是 YAML 会误读的词；与原文相同的条目存成空值，读回仍是保留原文。"""
        path = tmp_path / "glossary.yaml"
        terms = {
            "yes": "是",
            "agent": "智能体",
            "k-NN: fast": "快速近邻",
            "BERT": "BERT",
        }
        gl.save_yaml(path, terms)
        assert "BERT: null" in path.read_text(encoding="utf-8")
        assert gl.load_yaml(path) == terms

    def test_handwritten_notes_are_set_aside_before_they_would_be_lost(
        self, tmp_path: Path
    ) -> None:
        """只有手写的文件留备份；再次手写时另存一份，先前的不动。"""
        path = tmp_path / "glossary.yaml"
        first = "# 组里统一的译法\nagent: {target: 智能体, note: 不要译成代理}\n"
        path.write_text(first, encoding="utf-8")
        for terms in ({"agent": "智能体", "BERT": "BERT"}, {"agent": "代理"}):
            gl.save_yaml(path, terms)
            assert gl.load_yaml(path) == terms
        second = "rollout: 推演  # 不是“展开”\n"
        path.write_text(second, encoding="utf-8")
        gl.save_yaml(path, {})
        assert {file.name: file.read_text("utf-8") for file in tmp_path.iterdir()} == {
            "glossary.yaml.bak": first,
            "glossary.yaml.bak1": second,
        }

    def test_a_table_saved_with_windows_line_ends_is_not_handwritten(
        self, tmp_path: Path
    ) -> None:
        path = tmp_path / "glossary.yaml"
        path.write_bytes("agent: 智能体\r\nBERT: null\r\n".encode())
        gl.save_yaml(path, {"agent": "代理"})
        assert [file.name for file in tmp_path.iterdir()] == [path.name]
        assert path.read_bytes() == "agent: 代理\n".encode()

    def test_empty_table_removes_the_file(self, tmp_path: Path) -> None:
        path = tmp_path / "glossary.yaml"
        gl.save_yaml(path, {"agent": "智能体"})
        gl.save_yaml(path, {})
        gl.save_yaml(path, {})
        assert not path.exists()
