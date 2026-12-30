"""一次性暖存：为所有已有 done 任务预算 seqpos.json（reader 首开免懒算峰）。

幂等——align_for_build 按三份文件的摘要与版本命中缓存，已暖的秒回。
SEQPOS_CACHE_VERSION 升级后必须重跑，否则 reader 首开逐个懒算。
用法：.venv/bin/python tools/seqpos_warm.py
"""

import json
import time
import traceback

from _env import TASKS
from texlate.compile.align import align_for_build

for tdir in sorted(TASKS.iterdir()):
    dual_p = tdir / "dual.json"
    if (
        not dual_p.is_file()
        or not (tdir / "en.pdf").is_file()
        or not (tdir / "zh.pdf").is_file()
    ):
        continue
    try:
        dual = json.loads(dual_p.read_text(encoding="utf-8"))
    except Exception:
        continue
    t0 = time.time()
    try:
        r = align_for_build(
            tdir / "en.pdf",
            tdir / "zh.pdf",
            dual_p,
            tdir / "seqpos.json",
            dual=dual,
            source_root=tdir,
        )
        n = len(r.seqpos) if r is not None else 0
        print(f"{tdir.name}: {time.time() - t0:.1f}s seqs={n}", flush=True)
    except Exception:
        traceback.print_exc()
