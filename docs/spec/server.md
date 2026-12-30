# 服务端与渠道契约

FastAPI 应用由 `server/app.py` 装配，路由（`server/routers/`）、Pydantic DTO（`server/schemas/`）、SQLite 持久化层（`server/store/`）与任务运行器（`server/runner/`）职责分层；渠道配置与路由数据层位于 L1 `channels/`，供服务端、CLI 与翻译装配共享。HTTP 接口字段以运行服务的 `/openapi.json` 及自动生成的 TypeScript 契约为准，本文说明跨模块语义与不变量。用户配置见 [BYOK](../guide/byok.md)，阅读器契约见 [reader.md](reader.md)。

## 任务与事件

任务输入涵盖 arXiv LaTeX 源码、arXiv HTML、上传 LaTeX 工程、上传 PDF、DOCX/EPUB 文档与 `.share.zip` 共享包；`server/runner/` 按任务 `kind` 分发至 L2 `pipeline/`（`pipeline/tex.py`、`html.py`、`pdf.py`、`doc.py`、`share.py`），避免 API、CLI 与评测各自维护分叉的翻译与修复策略。

任务生命周期状态分为活跃态（`queued`、`fetching`、`parsing`、`translating`、`compiling`）与终态（`done`、`partial`、`fault`、`cancelled`、`interrupted`、`needs_auth`）。`partial` 表示带降级交付，不能当作完整译文或无缺陷 PDF 的证明；重试可将可重试终态（除 `done` 外的所有终态）重新迁回执行态，客户端不得假定首次终态即永久结束。

任务快照与 SSE 事件（`server/events.py`）共享 `task_id` 与递增事件序号用于断线重放；终态重试保留原 `task_id`。进度展示须结合阶段与轮次解读计数，不得把单阶段 `done/total` 当作全流程单调百分比。单块重译（`pipeline/retranslate.py`）保留原块跨度，更新译文并重编对齐后刷新产物登记。

同缓存键的活跃任务通过数据库去重索引避免重复执行；冲突时返回 HTTP 409 与现存 `task_id`，客户端可收养并继续跟踪。任务级缓存键与共享包指纹统一由 `pipeline/share.py` 定义。`task_usage` 聚合真实调用次数、输入/输出/缓存命中 token 与 API 延迟。

### 论文库与发现

`GET /api/tasks` 通过文件登记表判断是否同时存在 `dual_json` 和 `zh_pdf` 或 `zh_html`，结果写入 `readable`。执行状态仍由 `status` 表示。可读行有已保存的阅读位置时，`last_read_at` 返回 `reading.json` 的修改时间，单位为 Unix 秒。取源成功后，任务标题优先使用对应 arXiv 版本的元数据，查询失败时保留已有标题。

`GET /api/library` 返回当前租户的分组及按任务 ID 索引的论文。arXiv 按去版本号的论文 ID 共享分组选择，上传文件按任务区分。建议按不同论文的共同关键词计算，优先使用已确认的分组，不改写用户选择。章节位置 `seq` 供阅读器深链使用，缺失时为 `null`，不能用章节序号代替。

单篇精读只在本机模式提供，依据本机已发布的 `en_pdf`；没有原文时退回摘要，并以 `abstract_only` 标明。`GET /api/task/{task_id}/insight` 返回 `reading`（最近一次写完的）、`draft`（正在写、停下或失败的那次）、`thread`（追问）和 `papers`（块里提到的论文名片）。正文是 `sections`，节名固定为 `claim`、`numbers`、`method`、`evidence`、`formula`、`trust`、`related`，每节装一到几块统一的可视化块；没有内容的节不出现。

同路径 POST 的 `action` 有五种：`analyze` 补全精读，已写完时直接返回，停下或失败的接着写；`refresh` 从头重写，写完之前保留旧稿；`ask` 追问，要求 `question`；`stop` 与 `stop_answer` 停止并保留已写出的部分。同一篇的精读和追问各自最多一个在途，已有追问在回答时返回 409。跨任务最多三篇精读、两个追问同时运行，`ahead` 是前面还排着几篇。模型每写出一块就核对、落盘并可读取，客户端轮询 GET。`GET /api/insights` 返回各篇的一句话结论与状态，`POST /api/insights` 批量补写（`analyze`）、重写（`refresh`）或停止（`stop`）。

块里的引文按原文逐字核对，`page` 是 `en_pdf` 从 1 开始的物理页号。对不上的引文被去掉；关键数字与图表里的数值在原文找不到时，整块去掉并计入 `dropped`。任务目录的 `insight.json` 记录格式版本与 `published_rev`，修订变化后不再生效，瘦身时保留，删除任务时随之删除。没有版本号的早期存档在读取时转换成块，原文件不改。服务重启后，进行中的请求变为已停止，写好的部分仍在。

`GET /api/task/{task_id}/passage?page=&quote=` 在原文的这一页上找这句话，返回每行的位置（占页宽、页高的比例）；同路径加 `/image` 返回这一处的截图，是一张自带白底、标好引文的 SVG，表格会一直带到表头。这一页上找不到时返回 404。

`GET /api/task/{task_id}/cover?rev={published_rev}` 返回当前发布版本的首页 JPEG，优先使用原文，长边 560 像素。`side=en` 或 `side=zh` 指定原文或译文，没有这一份时返回 404，不用另一份代替；`px` 指定长边像素，200 到 2400，按屏幕像素取图才清楚。修订号匹配时允许浏览器私有缓存。无 PDF、未安装 `pdftoppm` 或无法渲染时返回 404，界面使用标题封面。

`POST /api/library` 按 `action` 编辑并返回更新后的库。`create` 可随 `task_id` 将论文归入新组，`rename` 和 `delete` 按 `group_id` 操作，解散组不删除任务。`move` 须显式提供 `group_id`，传 `null` 或执行 `dismiss` 都会记录用户保留该论文在「未分组」的选择，停止对它的推荐。

论文库的编辑操作中仅 `enrich` 会请求模型，限本机模式。按 `task_id` 读取标题、原文摘要和章节名，使用当前渠道生成概述与关键词。结果随任务和已发布修订号生效。模型失败或输出无效返回 502，生成期间修订变化返回 409，均不覆盖原索引。

`GET /api/discover/topics` 返回 alphaXiv 的计算机与 AI 方向目录。每项使用 `value` 查询、`label` 显示。榜单从第 1 页开始，转发时减 1 对齐上游。重复 `topic` 参数表示并集，如 `/api/discover/feed?topic=cs.CL&topic=cs.CV`。省略时取计算机科学与统计机器学习。筛选、页码、排序和时间范围参与缓存分区。

`GET /api/discover/feed?compact=true` 返回页码、标题、来源、主题和最长 480 字符的摘要等卡片字段，省去完整作者和机构清单。默认响应仍保留上游字段，两种请求共用同一份榜单缓存。

### 修订发布和重试

SQLite 版本 6 用 `execution_no` 区分同一任务的多次执行。TeX 构建先写专用候选目录，再原子改名。发布事务核对执行号、前一修订号和任务状态，同时更新文件清单、译块、输入目录和选项快照。服务端从 `files` 记录定位文件，调用方不能拼接目录名。切主文件会准备独立输入。失败、取消和过期提交保留已发布的内容。清理任务和运行器互斥，保留当前输入、修订清单与修复补丁。

已有发布稿的 TeX 任务在可重试状态下仅传 `options.engine`，且没有另选入口时，使用已发布选项与译稿离线重建。重放校验失败会报告错误并保留旧稿。普通 `done` 任务仍拒绝重试，模拟任务重跑走取译流程。

已交付 TeX 任务缺少修订文件或发布号与清单不符时，单段重译和原入口重试在入队前返回 HTTP 409，错误码为 `revision_unavailable`。尚无发布稿的失败任务可继续重试。已有版本号的任务显式切换入口时，运行器会另建输入目录。旧稿核对步骤见[迁移指南](../upgrade-guide/v0.1.1/revisions/guide.md)。

单块重译可以携带 `chunk_id` 和 `dual_version`。服务端拒绝不匹配的目标，以 `X-Texlate-Retranslate-Cursor` 返回执行号、序号和事件水位。前端在 `GET /api/task/{task_id}/chunks?seqs=N` 带回此头。只有目标段在该轮水位后成功发布，响应才回显游标。旧执行号返回 409，即使当前稿已经没有该段。

同租户且产物配置相符时可以复用已完成任务。解析出 arXiv 版本号后仅绑定版本键，继续本任务的解析与构建，避免只复制文件而丢失后续重译所需的输入。

单段重译带有局部反馈，不写普通段缓存。发布新修订会清除旧任务复用键和分享包登记。已发布任务复用分享包时核对修订号及摘要，新打包时在公共文件替换前留存本任务的独立副本。公共分享目录仍按共享键保留最后发布的包。Python 接口 `retranslate_chunk` 已移除 `cache` 参数，直接调用方应删除这个实参。HTTP 重译请求格式不变。

## 认证、内网信任与隔离

- **`local` 模式（默认）**：面向个人单机使用，API 不要求请求头鉴权，通过回环对端地址与 Host 头校验阻断外部直连和 DNS rebinding。当用户显式传入 `--trust-tailnet` 或设置 `TEXLATE_TRUST_TAILNET=1` 时，`local` 模式在回环来源之外额外放行 Tailscale 内网对端（`100.64.0.0/10`、`fd7a:115c:a1e0::/48`）与 `*.ts.net` 主机头，同时继续拦截普通局域网与公网访问。
- **`server` 模式（`TEXLATE_MODE=server`）**：面向多用户部署，所有写操作须携带 `X-Texlate-Key`，任务访问经租户校验；仅知晓 `task_id` 不授予访问权。渠道管理 API 与 settings 写路径在 `server` 模式下整面关闭，公开 settings 读面仅返回白名单字段。

请求头传入的一次性 BYOK 凭据仅用于当前请求或任务，不以明文落盘至事件、日志或产物。上传接口（`server/upload.py`）按流式体积上限落盘并按文件魔数分类；源码解包与产物下载分别执行路径安全检查与白名单 `urlKind` 映射，禁止任意路径拼接。

## 渠道持久化与凭据（L1 `channels/`）

渠道数据层位于 L1 `src/texlate/channels/`（`schema.py`、`store.py`、`routing.py`、`probe.py`），打破原先 L3 `cli` 反向依赖 `server` 的跨层耦合，由 HTTP 路由、CLI `texlate channels` 与任务运行器统一消费。

- `channels.json` 采用版本 2 schema，原子写入且权限为 0600，包含渠道列表、模型条目与单一 `route` 选择；`settings.json` 仅保存任务策略键，不再承载 BYOK 端点/密钥字段。
- 渠道 `id` 创建后保持稳定。模型条目区分本地展示名 `model` 与上游请求名 `redirect_model`（空串时直发 `model`），`wire_model` 为实际发往上游的模型名；可选 `reasoning_effort`（`none|minimal|low|medium|high|max`）按协议和服务商的写法传给支持推理档的端点。对方不收低档时逐级往上换（`none`、`minimal`、`low`），换完仍不收，或者不认识这个参数，就不带它重发。
- `api_key` 与 `key_env` 互斥：前者为内联密钥，后者仅存环境变量名。更新同 `id` 渠道时留空密钥保留旧值，切换凭据形式时清除另一种形态。探测摘要 `last_probe` 由服务端探针维护，客户端提交不得伪造。
- 凭据依次取内联密钥、`key_env` 指向的环境变量、按地址匹配的服务商环境变量。都没有时看这个服务要不要密钥：空着密钥测试过的，以结果为准；没测过的，本机与内网地址当作不要密钥，内建网关预设和填了 `key_env` 的除外。不要密钥的渠道带一个占位值，照常参与路由和翻译。`GET /api/channels` 的 `needs_key` 给出结论，界面据此提示填写，不自己推断。
- 保存时改了地址、协议或密钥，`last_probe` 整份作废；只改某个模型的请求名或推理强度，只丢掉这个模型的结果；改名、排序和停用不影响。密钥以指纹比对，文件里不留第二份。

### 模型测试和近期任务

`GET /api/channels/runtime` 仅在本机模式开放，按实际端点和上游模型归集最近 20 篇可归因的任务。默认路由记录缺少渠道 ID 时，端点和模型组合必须唯一。可读要求有双语索引和译文 PDF 或 HTML。任务的 `fault` 计入失败，`retries` 只统计翻译修复阶段的请求。任务平均用时按启动至结束的墙钟时间计算。

`POST /api/channels/probe` 分开报告清单和模型短测。清单等待上限 8 秒，每个模型的短测等待上限 25 秒，最多并发 4 个。试译文本只随本次响应返回。按 ID 探测时，若地址、凭据或模型在请求期间改变，服务端拒绝回写并返回 409 `channel_changed`，改名和排序不算。刷新目录或仅测试部分模型时，其他模型保留上次的判定和时间。完整的模型目录只随响应返回，`last_probe` 最多存 50 个名字。

## 路由、并发与冷却

本机模式下，新建 arXiv 和上传任务时可同时传入 `options.channel_id` 和顶层 `model`（上游请求名）。服务端只接受已启用的渠道和模型，按渠道、端点和协议隔离缓存。任务记录保存绑定信息，重启恢复、重试和单块重译时重新读取该渠道的凭据。指定渠道的任务不参与自动回退，重试时不能修改渠道。请求携带 BYOK 头或部署环境指定了端点、模型或协议时，显式指定渠道会返回 400。

自动路由按渠道优先级降序选择，过滤停用与冷却中的（渠道，模型）组合；没有可用密钥的渠道先跳过，全都没有时仍取第一个，由任务提示缺密钥。指定模型时优先匹配显式包含该本地名或请求名的渠道。显式钉选渠道时限定候选范围。

`local-agent` 预设仅在指定该渠道时生效，排除在自动路由和备用渠道之外。将其设为默认渠道时，任务也会保存渠道绑定。选定模型不可用时，服务端不会换用同一渠道的其他命令行工具。

渠道级故障（认证、计费、传输失败）与模型级故障（404、限流、服务错误）分别记录进程内单调时钟冷却期（`Cooldowns`），重启清空，不等于永久禁用；内容审查拒答不触发冷却。模型测试通过后，它和所在渠道的冷却立即解除；改过地址、凭据、模型或开关的渠道也不再计较之前的失败。`GET /api/channels` 的 `cooling` 列出整条渠道都在冷却的。并发控制由全局、渠道级与模型级三层信号量共同约束。

## 本机助手、术语表与存储

这几组端点读写本机的程序和数据目录，`server` 模式下一律返回 403。

精读、提问和今日由本机装着的命令行助手撰写，用哪一个由设置项 `explore_agent` 决定，与翻译渠道无关。`GET /api/health` 的 `agents` 列出装了的。装了不等于能用，有没有登录、还有没有额度，真的问一句才知道：`POST /api/agents/{name}/trial` 问一句极短的话，最多等 60 秒，返回用时 `seconds` 和原因 `error`，空串表示能用，否则是可以直接显示的一句话。这会用掉用户的额度，只在用户点击时调用。`GET /api/agents/trials` 返回每个助手最近一次的结果和时间，不会去问它们。

`GET /api/glossary` 读取数据目录的 `glossary.yaml`，`PUT` 整表替换，`target` 留空表示保留原文，新开始的翻译按它来译。这个文件可能是手写的，读不懂时两个方法都返回 409 并指出哪一行，不当作空表，以免保存时把它盖掉。它与其他词表的先后见[翻译](translate.md)。

`GET /api/storage` 按论文库、最近删除、下载的 arXiv 源文件和其他四类返回字节数。硬链接共用的内容只算一次，归论文库，所以后面几类的数字就是清理后真正腾出的空间。`DELETE /api/storage/downloads` 清掉能重新下载的源文件，有论文正在翻译时返回 409。

## 产物与清理

`files` 表按规范 `kind` 登记产物路径、字节数与 `sha256` 摘要，客户端按 OpenAPI 生成的 `KIND_URL`/`URL_KIND` 映射请求与校验。中文 PDF 缺失时仍可能保留译后源码或编译日志，客户端不得仅凭终态假定全部文件齐备。

`server/sweep.py` 基于 `retention_days` 与 `retention_max_gb` 对终态任务执行过期与容量清理。用户文献收藏存储在 SQLite `kept_refs` 表中并保存条目快照，不受任务工作目录清理影响。任务删除同步清理数据库记录与产物目录；取消、恢复与清理流程均先停止新任务再等待活跃工作退出后释放资源。

## 验证入口

`tests/server/` 覆盖租户隔离、上传校验、路由与冷却、SSE 事件与单块重译；`scripts/export_openapi.py` 导出并校验后端 OpenAPI 与 `web/`、`zotero/` 生成契约零漂移；`scripts/server-smoke.sh` 验证真实 HTTP、SSE、产物清单与下载摘要。
