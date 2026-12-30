# Changelog

格式遵 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵 [SemVer](https://semver.org/lang/zh-CN/)。

## [0.5.0] - 未发布

### Added

- 新增今日、星图、提问和榜单。今日和回答由本机的命令行助手撰写，数字和引文都与原文对照。论文库、翻译、精读和设置换成同一套界面，另有 macOS 独立窗口。
- 今日里讲到的数字，论文自己的表格里还有可比的几个时画成图，点出处翻到原文那一页。
- 阅读器新增重排视图，查找在重排视图里和 PDF 里一样用。原文和译文一起查。
- 在触控板上捏合缩放 PDF，手指底下的那一处留在原位。双击 PDF 里的图，或点图上的放大按钮，单独放大看。PDF 侧栏可以拖动调宽窄。
- 指到正文里的 arXiv 链接，出现可以复制编号、打开原文或直接翻译的卡片。
- 翻译页可以选 arXiv 上的哪一版。论文库里搜一个还没有的 arXiv 编号，能直接去翻译。同一篇有多个译本时，可以只删其中一个。
- 新增配色 One Dark Pro。

### Changed

- 自动提取术语最多等 45 秒，原来是 20 秒。
- 句子高亮、选区和提醒的颜色随纸色调整，浅色和深色纸上都看得清。
- 按下论文的链接时就开始取它的内容，打开更快。
- 从 PDF 里复制的文字会接好断行和连字符，按 ⇧⌘C 复制则保持原样。

### Fixed

- 翻译段落很多的论文时，每次进度更新只重算一遍计数。
- 模型服务批量请求偶尔出错时，改为逐段重试，不再整批算作失败。

## [Unreleased]

### Added

- TeX 译稿支持离线重建和原子发布。升级历史论文库时请先[核对旧稿](docs/upgrade-guide/v0.1.1/revisions/guide.md)。
- Flash 使用精简上下文和段内公式、引文提示。新增 Hy-MT3 本地翻译协议。
- 新构建的 PDF 保留源码引用键与两侧实际落点。阅读器按修订刷新文档和选区。
- 新增实验性 `texlate oxide` 命令，可从 TeX 工程和已交付的双语块离线导出 HTML。
- arXiv LaTeX 源码经段落翻译后由 hjfy-pdflatex 编译为双语 PDF。
- 分发三通道：PyPI wheel（内置 SPA，`uv tool install texlate` 即用）、ghcr 双架构镜像、Zotero xpi（Releases + update feed 自更新）。
- CLI 命令包括 `fetch`/`parse`/`run`/`web`/`export`/`share`/`doctor`/`version`/`tools`。
- `run --server` 瘦客户端、`share pack/unpack` 内容寻址译文共享包、`export` EPUB/DOCX 双语插译。
- fixloop 编译修复引擎：262 条规则 / 121 类错误。
- Web 阅读器：双语对照句级对位、滚动同步、引用悬浮卡、暗色图元级改色。
- `TEXLATE_MODE=server` 多用户部署形态（`X-Texlate-Key` 鉴权 + 配额 + 保留期清扫）。

### Notes

- server 依赖（fastapi/uvicorn/sse-starlette/python-multipart）在 core——无 extras 面，`uvx texlate web` 裸装即用。
- BabelDOC sidecar 不随发布物分发（AGPL 进程边界），PDF 上传通路需另行 `pipx install babeldoc`。
