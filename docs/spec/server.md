# 服务端与渠道契约

FastAPI 应用由 `server/app.py` 装配，路由（`server/routers/`）、Pydantic DTO（`server/schemas/`）、SQLite 持久化层（`server/store/`）与任务运行器（`server/runner/`）职责分层；渠道配置与路由数据层位于 L1 `channels/`，供服务端、CLI 与翻译装配共享。HTTP 接口字段以运行服务的 `/openapi.json` 及自动生成的 TypeScript 契约为准，本文说明跨模块语义与不变量。用户配置见 [BYOK](../guide/byok.md)，阅读器契约见 [reader.md](reader.md)。

## 任务与事件

任务输入涵盖 arXiv LaTeX 源码、arXiv HTML、上传 LaTeX 工程、上传 PDF、DOCX/EPUB 文档与 `.share.zip` 共享包；`server/runner/` 按任务 `kind` 分发至 L2 `pipeline/`（`pipeline/tex.py`、`html.py`、`pdf.py`、`doc.py`、`share.py`），避免 API、CLI 与评测各自维护分叉的翻译与修复策略。

任务生命周期状态分为活跃态（`queued`、`fetching`、`parsing`、`translating`、`compiling`）与终态（`done`、`partial`、`fault`、`cancelled`、`interrupted`、`needs_auth`）。`partial` 表示带降级交付，不能当作完整译文或无缺陷 PDF 的证明；重试可将可重试终态（除 `done` 外的所有终态）重新迁回执行态，客户端不得假定首次终态即永久结束。

任务快照与 SSE 事件（`server/events.py`）共享 `task_id` 与递增事件序号用于断线重放；终态重试保留原 `task_id`。进度展示须结合阶段与轮次解读计数，不得把单阶段 `done/total` 当作全流程单调百分比。单块重译（`pipeline/retranslate.py`）保留原块跨度，更新译文并重编对齐后刷新产物登记。

同缓存键的活跃任务通过数据库去重索引避免重复执行；冲突时返回 HTTP 409 与现存 `task_id`，客户端可收养并继续跟踪。任务级缓存键与共享包指纹统一由 `pipeline/share.py` 定义。`task_usage` 聚合真实调用次数、输入/输出/缓存命中 token 与 API 延迟。

提交时没有可用密钥的任务直接停在 `needs_auth`，从没跑过。之后有了密钥，`POST /api/task/{task_id}/retry` 与重新提交同一篇都接着这一条：模型、端点与缓存键换成那时的缺省渠道，点名要的模型和指定的渠道不变；仍没有密钥时，前者返回 401，后者返回 200 与原来那条。用请求头密钥建的任务重试时必须重带密钥。

### 论文库与发现

`GET /api/tasks` 通过文件登记表判断是否同时存在 `dual_json` 和 `zh_pdf` 或 `zh_html`，结果写入 `readable`。执行状态仍由 `status` 表示。可读行有已保存的阅读位置时，`last_read_at` 返回 `reading.json` 的修改时间，单位为 Unix 秒。取源成功后，任务标题优先使用对应 arXiv 版本的元数据，查询失败时保留已有标题。

`GET /api/library` 返回当前租户的分组及按任务 ID 索引的论文。arXiv 按去版本号的论文 ID 共享分组选择，上传文件按任务区分。建议按不同论文的共同关键词计算，优先使用已确认的分组，不改写用户选择。章节位置 `seq` 供阅读器深链使用，缺失时为 `null`，不能用章节序号代替。

单篇精读只在本机模式提供，依据本机已发布的 `en_pdf`；没有原文时退回摘要，并以 `abstract_only` 标明。`GET /api/task/{task_id}/insight` 返回 `reading`（最近一次写完的）、`previous`（重写时换下来的那份是谁、什么时候写的，只留最近的一份）、`draft`（正在写、停下或失败的那次）、`thread`（追问）和 `papers`（块里提到的论文名片）。正文是 `sections`，节名固定为 `claim`、`numbers`、`method`、`evidence`、`formula`、`trust`、`related`，每节装一到几块统一的可视化块；没有内容的节不出现。

同路径 POST 的 `action` 有六种：`analyze` 接着写停下或失败的，重写到一半的也算，已写完时直接返回；`refresh` 从头重写，写完之前保留旧稿；`restore` 换成 `finished_at` 那时写成的一份，换下来的照样留着，两份都不是它时返回 404；`ask` 追问，要求 `question`；`stop` 与 `stop_answer` 停止并保留已写出的部分，重写停下或没写成又不想要了则退回旧稿。同一篇的精读和追问各自最多一个在途，已有追问在回答时返回 409。跨任务最多三篇精读、两个追问同时运行，`ahead` 是前面还排着几篇。模型每写出一块就核对、落盘并可读取，客户端轮询 GET。`GET /api/insights` 返回各篇的一句话结论与状态，`POST /api/insights` 批量补写（`analyze`）、重写（`refresh`）或停止（`stop`）。

助手的输出以 `part` 为 `next` 的一行结尾，没有收到这一行就按没写完处理，状态是 `error`，已写出的部分留着，不会换掉完整的旧稿。重写时，`claim`、`numbers`、`method`、`evidence`、`trust` 五节里旧稿有的，新稿缺一节也按没写完处理，`error` 说明缺哪几节，可以接着补写。从头重写半份精读，或重问停下的问题时，上次的半份留到新的写出第一块为止。存不进磁盘时不开始，返回 507。

块里的引文按原文逐字核对，`page` 是 `en_pdf` 从 1 开始的物理页号。对不上的引文被去掉；关键数字与图表里的数值在原文找不到时，整块去掉并计入 `dropped`。服务重启后，进行中的请求变为已停止，写好的部分仍在；写到一半的重写记为失败，可以接着写。

精读存在任务目录的 `insight.json`，瘦身时保留，删除任务时随之删除。它是否有效看原文，不看译文：文件里的 `original` 是原文的指纹，取 `revision.json` 里入口、正文计划和配套文件三项的摘要，没有这份快照的（如上传的 PDF）取 `en_pdf` 的 sha256。编译出的 PDF 每次重编字节都不同，所以不能只看它。重译一段、换引擎重编后指纹不变，精读和追问照旧；一句话随重编挪到邻页时，下次打开按引文把页码改对，`rev` 是页码所对应的修订。原文换了就不再显示，下次写入前改名为 `insight.rev-N.json` 留着；内容损坏的当作没有，写入前改名为 `insight.damaged.json`，瘦身都不删。文件还在、只是一时读不出来时返回 503，不当作没有，也不写入。

早先的存档没有指纹：修订号相同，或那一版的 `en.pdf` 还在而且原文相同，就算有效，读到时补记指纹。没有 `version` 的早期格式在读取时转换成块，下次写入才换成新格式。`version` 比程序认识的更高时，`source` 返回 `newer`，精读和追问都返回 409，文件不动。

`GET /api/task/{task_id}/passage?page=&quote=` 在原文的这一页上找这句话，返回每行的位置（占页宽、页高的比例）；同路径加 `/image` 返回这一处的截图，是一张自带白底、标好引文的 SVG，表格会一直带到表头。这一页上找不到时返回 404。

`GET /api/task/{task_id}/cover?rev={published_rev}` 返回当前发布版本的首页 JPEG，优先使用原文，长边 560 像素。`side=en` 或 `side=zh` 指定原文或译文，没有这一份时返回 404，不用另一份代替；`px` 指定长边像素，200 到 2400，按屏幕像素取图才清楚。修订号匹配时允许浏览器私有缓存。无 PDF、未安装 `pdftoppm` 或无法渲染时返回 404，界面使用标题封面。

`POST /api/library` 按 `action` 编辑并返回更新后的库。`create` 可随 `task_id` 将论文归入新组，`rename` 和 `delete` 按 `group_id` 操作，解散组不删除任务。`move` 须显式提供 `group_id`，传 `null` 或执行 `dismiss` 都会记录用户保留该论文在「未分组」的选择，停止对它的推荐。

论文库的编辑操作中仅 `enrich` 会请求模型，限本机模式。按 `task_id` 读取标题、原文摘要和章节名，使用当前渠道生成概述与关键词。结果和精读一样认原文：重译、换引擎重编后照旧，原文换了就不再返回。模型失败或输出无效返回 502，生成期间换了原文返回 409，均不覆盖原索引。

`GET /api/discover/topics` 返回 alphaXiv 的计算机与 AI 方向目录。每项使用 `value` 查询、`label` 显示。榜单从第 1 页开始，转发时减 1 对齐上游，每页最多 30 篇。重复 `topic` 参数表示并集，如 `/api/discover/feed?topic=cs.CL&topic=cs.CV`。省略时取计算机科学与统计机器学习。

`GET /api/discover/feed` 按名次返回论文名片，撤下的条目不收，所以一页可能不满 30 篇。只在 alphaXiv 发布的文章没有 `arxiv_id`，键是 `alphaxiv:` 加站内编号，不能翻译，也不能存进稍后读。本机模式下，已在库里的论文换成库里的名片，其余的在 `reasons` 里写明和哪篇论文、哪个方向有关，提到的论文按键附在 `library`，`themes` 是拿来比对的方向，`hues` 给出各属于哪个方向的颜色，算法与今日的书架相同，不改变名次；多租户部署只有名次。结果存进探索功能共用的本机缓存，十分钟内重复查看不再联网；alphaXiv 连不上时返回上一次的那份，`at` 是它的取得时刻，从没取到过时返回 502 `discover_upstream`。`GET /api/discover/search` 的条目原样转发，另附名片 `card`。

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
- 渠道 `id` 创建后保持稳定。模型条目区分本地展示名 `model` 与上游请求名 `redirect_model`（空串时直发 `model`），`wire_model` 为实际发往上游的模型名；可选 `reasoning_effort`（`low|medium|high|max`）透传至支持推理档的端点。
- `api_key` 与 `key_env` 互斥：前者为内联密钥，后者仅存环境变量名。更新同 `id` 渠道时留空密钥保留旧值，切换凭据形式时清除另一种形态。探测摘要 `last_probe` 由服务端探针维护，客户端提交不得伪造。

### 现在能不能译

`/api/channels` 的回答里有一项 `service`，由服务按提交任务时的同一套规则判断：`ready` 是提交了就能译；`resting` 是渠道或模型刚出过错、正在冷却，密钥是好的，过几分钟就能用；`missing` 是还没有填密钥。界面只看这一项，不从 `active_id` 或 `cooling` 推断：选中的渠道可能还没有密钥，环境变量里也可能有，单个模型冷却时 `cooling` 里没有它。

因为没有密钥而停在 `needs_auth` 的任务，重试时换上现在的渠道、模型和密钥，接着排队；仍然译不了时回 401，说明是要等冷却结束，还是要去填密钥。用一次性密钥提交的任务不换，必须重带 `X-Texlate-Key`。

### 模型测试和近期任务

`GET /api/channels/runtime` 仅在本机模式开放，按实际端点和上游模型归集最近 20 篇可归因的任务。默认路由记录缺少渠道 ID 时，端点和模型组合必须唯一。可读要求有双语索引和译文 PDF 或 HTML。任务的 `fault` 计入失败，`retries` 只统计翻译修复阶段的请求。任务平均用时按启动至结束的墙钟时间计算。

`POST /api/channels/probe` 分开报告清单和模型短测。清单等待上限 8 秒，每个模型的短测等待上限 25 秒，最多并发 4 个。试译文本只随本次响应返回。按 ID 探测时，若配置在请求期间改变，服务端拒绝回写并返回 409。刷新目录或仅测试部分模型时，其他模型保留上次的判定和时间。

## 路由、并发与冷却

本机模式下，新建 arXiv 和上传任务时可同时传入 `options.channel_id` 和顶层 `model`（上游请求名）。服务端只接受已启用的渠道和模型，按渠道、端点和协议隔离缓存。任务记录保存绑定信息，重启恢复、重试和单块重译时重新读取该渠道的凭据。指定渠道的任务不参与自动回退，重试时不能修改渠道。请求携带 BYOK 头或部署环境指定了端点、模型或协议时，显式指定渠道会返回 400。

自动路由按渠道优先级降序选择，过滤停用与冷却中的（渠道，模型）组合；指定模型时优先匹配显式包含该本地名的渠道。显式钉选渠道时限定候选范围。

`local-agent` 预设仅在指定该渠道时生效，排除在自动路由和备用渠道之外。将其设为默认渠道时，任务也会保存渠道绑定。选定模型不可用时，服务端不会换用同一渠道的其他命令行工具。

渠道级故障（认证、计费、传输失败）与模型级故障（404、限流、服务错误）分别记录进程内单调时钟冷却期（`Cooldowns`），重启清空，不等于永久禁用；内容审查拒答不触发冷却。并发控制由全局、渠道级与模型级三层信号量共同约束。

## 产物与清理

`files` 表按规范 `kind` 登记产物路径、字节数与 `sha256` 摘要，客户端按 OpenAPI 生成的 `KIND_URL`/`URL_KIND` 映射请求与校验。中文 PDF 缺失时仍可能保留译后源码或编译日志，客户端不得仅凭终态假定全部文件齐备。

`server/sweep.py` 基于 `retention_days` 与 `retention_max_gb` 对终态任务执行过期与容量清理。用户文献收藏存储在 SQLite `kept_refs` 表中并保存条目快照，不受任务工作目录清理影响。PDF 上的高亮存在 `highlights` 表，也不受工作目录清理影响，随任务一起删除：`GET /api/task/{task_id}/highlights` 返回两侧的全部，`PUT` 同一路径只交 `put` 和 `drop` 里有变化的，每处不超过 256 KB。任务删除同步清理数据库记录与产物目录；取消、恢复与清理流程均先停止新任务再等待活跃工作退出后释放资源。

## 验证入口

`tests/server/` 覆盖租户隔离、上传校验、路由与冷却、SSE 事件与单块重译；`scripts/export_openapi.py` 导出并校验后端 OpenAPI 与 `web/`、`zotero/` 生成契约零漂移；`scripts/server-smoke.sh` 验证真实 HTTP、SSE、产物清单与下载摘要。
