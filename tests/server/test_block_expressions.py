"""块内表达式的前后端对照：同一张表，``evaluate`` 与 ``web/src/blocks/expr.ts`` 各跑一遍。"""

import json
from pathlib import Path

import pytest

from texlate.server.explore.expression import evaluate

TABLE = json.loads(
    (Path(__file__).parents[1] / "fixtures" / "block_expressions.json").read_text()
)
NAMES = {name: float(value) for name, value in TABLE["names"].items()}


@pytest.mark.parametrize(("expr", "value"), TABLE["cases"])
def test_expression_matches_the_table_shared_with_the_web_client(
    expr: str, value: float | None
) -> None:
    got = evaluate(expr, NAMES)
    assert got == (None if value is None else pytest.approx(value))
