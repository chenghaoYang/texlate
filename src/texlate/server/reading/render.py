"""把论文图片文件变成浏览器能显示的 PNG 或 JPEG。

图片来自不可信的源码包：外部工具在编译用的同一套系统沙箱里运行，只能读到这一个
文件、只能写临时目录，不联网，也拿不到模型密钥。
"""

from __future__ import annotations

import os
import re
import shutil
import struct
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Final

from texlate.core.sandbox import _apply_sandbox, find_tool, run_process

if TYPE_CHECKING:
    from texlate.server.reading.figures import Graphic

#: 画法的版本：同一张图画出来会不一样时加一，磁盘上和浏览器里的旧图随之作废。
DRAWING: Final = 2
#: 输出图片的长边。正文最宽约 900 点，两倍屏正好够用。
LONG_SIDE: Final = 1800
#: 原图小于这个尺寸和体积就不再处理，直接使用。
_KEEP_SIDE: Final = 2600
_KEEP_BYTES: Final = 3 << 20
#: PNG 超过这个体积时改存 JPEG，多半是矢量文件里嵌着照片。
_PNG_LIMIT: Final = 2_500_000
_MAX_SOURCE: Final = 80 << 20
#: 裁剪后剩下不到这么大，多半是裁剪参数写错了，改用整张图。
_MIN_SIDE: Final = 4
#: JPEG 每个标记段的首字节。
_JPEG_MARK: Final = 0xFF
_TIMEOUT: Final = 25.0
_ENV_KEYS: Final = ("PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME")
_PAGE_SIZE: Final = re.compile(r"size:\s*([\d.]+) x ([\d.]+) pts.*\n.*rot:\s*(\d+)")


@dataclass(frozen=True, slots=True)
class Box:
    """源图尺寸与要显示的区域，单位为源图自己的点或像素，原点在左上角。

    PDF 按显示出来的那一页算：取裁剪框，旋转过的已经转正。
    """

    width: float
    height: float
    left: float
    top: float
    shown_width: float
    shown_height: float

    @property
    def factor(self) -> float:
        """放大多少倍，显示区域的长边正好到限制。"""
        return LONG_SIDE / max(self.shown_width, self.shown_height)

    def scaled(self) -> tuple[int, int]:
        """显示区域按长边限制换算后的像素尺寸。"""
        return (
            max(1, round(self.shown_width * self.factor)),
            max(1, round(self.shown_height * self.factor)),
        )


def run_tool(
    tool: str, args: list[str], source: Path, folder: Path
) -> tuple[bool, str]:
    """在沙箱里运行外部工具：只读 ``source``，只写 ``folder``；返回（是否成功，输出）。"""
    path = find_tool(tool)
    if path is None:
        return False, ""
    env = {key: os.environ[key] for key in _ENV_KEYS if key in os.environ}
    cmd, _ = _apply_sandbox(
        [path, *args],
        root=folder,
        out=folder,
        env=env,
        enabled=True,
        allow_net=False,
        extra_read=(source,),
    )
    code, output, _, timed_out = run_process(cmd, cwd=folder, env=env, timeout=_TIMEOUT)
    return code == 0 and not timed_out, output


def measure(graphic: Graphic) -> Box | None:
    """读取图片尺寸并套用裁剪；文件损坏、过大或格式不支持时返回 ``None``。"""
    try:
        if graphic.path.stat().st_size > _MAX_SOURCE:
            return None
        size = (
            _pdf_size(graphic.path, graphic.page)
            if graphic.path.suffix.lower() == ".pdf"
            else _raster_size(graphic.path)
        )
    except (OSError, ValueError, IndexError, struct.error):  # 后两种是文件断在半截
        return None
    if size is None or min(size) <= 0:
        return None
    width, height, unit = size
    left, bottom, right, top = (v / unit for v in graphic.trim or (0, 0, 0, 0))
    shown_width, shown_height = width - left - right, height - top - bottom
    if min(shown_width, shown_height) < _MIN_SIDE:
        left = top = 0
        shown_width, shown_height = width, height
    return Box(width, height, left, top, shown_width, shown_height)


def page_sizes(path: Path, first: int, last: int) -> list[tuple[float, float]]:
    """PDF 各页显示出来的宽高，单位为点；``last`` 为 -1 时到末页，读不出来时为空。

    取的是裁剪框，旋转过的页宽高已经互换。渲染与取字都要加 ``-cropbox``，位置才对得上。
    """
    with tempfile.TemporaryDirectory(prefix="texlate-figure-") as tmp:
        args = ["-f", str(first), "-l", str(last), str(path)]
        ok, text = run_tool("pdfinfo", args, path, Path(tmp))
    return [
        (float(high), float(wide)) if int(turn) % 180 else (float(wide), float(high))
        for wide, high, turn in _PAGE_SIZE.findall(text if ok else "")
    ]


def _pdf_size(path: Path, page: int) -> tuple[float, float, float] | None:
    for width, height in page_sizes(path, page, page):
        return (width, height, 1.0) if width > 1 and height > 1 else None
    return None


def _raster_size(path: Path) -> tuple[float, float, float] | None:
    """PNG、JPEG 的像素尺寸，以及一个像素相当于多少 bp。"""
    with path.open("rb") as handle:
        head = handle.read(4096)
        if head.startswith(b"\x89PNG\r\n\x1a\n"):
            width, height = struct.unpack(">II", head[16:24])
            density = head.find(b"pHYs")
            per_metre = (
                struct.unpack(">I", head[density + 4 : density + 8])[0]
                if density > 0
                else 0
            )
            return width, height, 72 / (per_metre * 0.0254 if per_metre else 72)
        if not head.startswith(b"\xff\xd8"):
            return None
        handle.seek(2)
        while marker := handle.read(2):
            if marker[0] != _JPEG_MARK:
                return None
            if marker[1] in range(0xC0, 0xD0) and marker[1] not in {0xC4, 0xC8, 0xCC}:
                handle.read(3)
                height, width = struct.unpack(">HH", handle.read(4))
                return width, height, 1.0
            handle.seek(struct.unpack(">H", handle.read(2))[0] - 2, os.SEEK_CUR)
    return None


def output_size(graphic: Graphic, box: Box) -> tuple[int, int]:
    """最终图片的像素尺寸；小图不放大，矢量图统一到长边。"""
    if graphic.path.suffix.lower() == ".pdf":
        return box.scaled()
    if _usable_as_is(graphic, box):
        return round(box.width), round(box.height)
    if max(box.shown_width, box.shown_height) <= LONG_SIDE:
        return round(box.shown_width), round(box.shown_height)
    return box.scaled()


def _usable_as_is(graphic: Graphic, box: Box) -> bool:
    if graphic.trim and find_tool("sips"):
        return False
    small = max(box.width, box.height) <= _KEEP_SIDE
    light = graphic.path.stat().st_size <= _KEEP_BYTES
    return (small and light) or not find_tool("sips")


def render(graphic: Graphic, box: Box, target: Path) -> Path | None:
    """生成图片并放到 ``target``（扩展名按实际格式改写），失败时返回 ``None``。"""
    raster = graphic.path.suffix.lower() != ".pdf"
    if raster and _usable_as_is(graphic, box):
        return graphic.path
    with tempfile.TemporaryDirectory(prefix="texlate-figure-") as tmp:
        folder = Path(tmp)
        made = (
            _resample(graphic, box, folder)
            if raster
            else _from_pdf(graphic.path, graphic.page, box, folder)
        )
        if made is None:
            return None
        final = target.with_suffix(made.suffix)
        final.parent.mkdir(parents=True, exist_ok=True)
        partial = final.with_name(f".{final.name}.{os.getpid()}")
        shutil.copyfile(made, partial)
        partial.replace(final)
        return final


def _from_pdf(source: Path, page: int, box: Box, folder: Path) -> Path | None:
    """渲染 PDF 的一页或其中一块；链接的彩色边框不画出来。"""
    width, height = box.scaled()
    args = ["-f", str(page), "-l", str(page), "-singlefile", "-hide-annotations"]
    # 不用 -scale-to-x/-y：它们认的是旋转之前的宽高
    args += ["-cropbox", "-r", str(72 * box.factor)]
    args += ["-x", str(round(box.left * box.factor))]
    args += ["-y", str(round(box.top * box.factor))]
    args += ["-W", str(width), "-H", str(height), str(source), str(folder / "figure")]
    png = folder / "figure.png"
    ok, _ = run_tool("pdftoppm", ["-png", *args], source, folder)
    if not ok or not png.is_file():
        return None
    if png.stat().st_size <= _PNG_LIMIT:
        return png
    jpg = folder / "figure.jpg"
    ok, _ = run_tool(
        "pdftoppm", ["-jpeg", "-jpegopt", "quality=88", *args], source, folder
    )
    return jpg if ok and jpg.is_file() else png


def _resample(graphic: Graphic, box: Box, folder: Path) -> Path | None:
    """缩小或裁剪位图；只有 macOS 自带的 ``sips`` 可用。"""
    out = (
        folder / f"figure{'.png' if graphic.path.suffix.lower() == '.png' else '.jpg'}"
    )
    args: list[str] = []
    if graphic.trim:
        args += ["-c", str(round(box.shown_height)), str(round(box.shown_width))]
        args += ["--cropOffset", str(round(box.top)), str(round(box.left))]
    if max(box.shown_width, box.shown_height) > LONG_SIDE:
        args += ["-Z", str(LONG_SIDE)]
    ok, _ = run_tool(
        "sips", [*args, str(graphic.path), "--out", str(out)], graphic.path, folder
    )
    return out if ok and out.is_file() else None
