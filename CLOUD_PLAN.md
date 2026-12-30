# Explore Studio 云端接续计划

从 `chenghaoYang/texlate` 的 `feat/explore-studio` 继续。这里是 0.5.0 开发版，包含今日、星图、问答、论文库、精读、重排阅读、助手设置和 Mac 外壳。已安装的 0.4.1 和上游 PR #54 保持独立。

## 建议顺序

1. **先把论文里的数字接到今日图表。** 从 `src/texlate/server/explore/compose.py` 追到 `stories/series.py`，补完绘图草稿。核对同表同单位的数值，点图回到来源页。证据不足时只展示原句。用真实出版格式的测试样本覆盖表头、单位和缺项。
2. **接通重排正文查找。** 把查找草稿接到阅读器查找栏，补高亮样式、前后跳转和关闭清理。用中文输入法和双栏文档验证。两份草稿都在[接续材料](https://github.com/chenghaoYang/texlate/tree/wip/explore-resume/continuation)中。
3. **单独完成上游合并。** 上游 `7a9301d2..984acd46` 的 38 个提交仍在迁移。优先保留现有库的分组、高亮和旧稿读取，核对数据库版本 7、模块迁移、双语查找、缩放和引用跳转。完成后重生成契约，再回并到开发分支。
4. **发版前回到 Mac 验收。** 检查空库、大库、深浅色和窄窗口，在库副本上验证升级、回退和本机助手。补使用说明和变更记录，再决定是否发布 0.5.0。

## 云端预览

建议 Python 3.12 和 Node 24。在仓库根目录运行以下命令，第二个终端启动前端。

```sh
uv sync --frozen --python 3.12
TEXLATE_TRANSLATOR=mock .venv/bin/texlate web --host 127.0.0.1 -p 8765 --data-dir "$(mktemp -d)"
```

```sh
npm ci --prefix web
VITE_EXPLORE_FIXTURES=1 npm run dev --prefix web -- --host 127.0.0.1 --port 5199
```

在 5199 端口打开 `/#/discover`、`/#/atlas` 或 `/#/ask`。试试 `/?fx=empty#/discover`。这些探索示例无需模型登录，其他接口走本地后端。若 8765 已有真实服务，为测试后端另选端口，并把前端的 `VITE_API_TARGET` 指向测试地址。

验证用 `npm --prefix web run typecheck`、`npm --prefix web test`、`npm --prefix web run build` 和 `TEXLATE_SPA_DIR="$PWD/web/dist" .venv/bin/python -m pytest tests/server tests/channels`。接口有变更时执行 `bash scripts/gen-contracts.sh`。
