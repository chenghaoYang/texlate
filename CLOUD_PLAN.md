# Explore Studio 发版前计划

Explore Studio 的开发已并入 `main`，版本仍是 0.5.0 开发版。今日图表、重排正文查找和上游到 `984acd46` 的合并都已完成，有自动测试覆盖。上游 PR #54 保持独立。剩下的是在 Mac 上看一遍，再决定是否发布 0.5.0。

## Mac 验收

云端没有浏览器，下面这些只有真机看得出来。升级和回退只在库的副本上做。

- [ ] **空库**：删掉副本里的数据后启动，今日、星图、提问、论文库和设置都能打开，提示说得清下一步。
- [ ] **大库**：用现有的库的副本，看论文库滚动、搜索和分组，以及连着换十几篇论文后的内存。
- [ ] **升级与回退**：用 0.4.1 的库副本启动，核对分组、高亮、书签、阅读位置和译本；再用旧版打开同一份副本。新版发布过的译文，旧版能读，单段重译会被拒绝。
- [ ] **深浅色与窄窗口**：每页看一次。今日封面看台阶图的入场、长方法名和窄窗口。
- [ ] **PDF**：触控板捏合时手指下的位置不动，松手不跳；双击图放大，按 Esc 回来；拖动侧栏；换纸色后照片保持原样。
- [ ] **查找**：PDF、对照和重排各试一次，用中文输入法选字；看各种纸色下的高亮，关闭后不留痕迹。
- [ ] **复制**：从 PDF 复制一段，再按住 ⇧ 复制一次；复制一个公式的 LaTeX。
- [ ] **本机助手**：各跑一次今日、提问、精读和翻译。
- [ ] **系统版本**：在 macOS 26 之前的系统上打开一篇 PDF。PDF.js 6 用到较新的浏览器功能，旧系统上打不开的话，改用它的兼容版本，或者提高最低系统要求。
- [ ] **真实编译**：用 hjfy-pdflatex 或 XeLaTeX 译完一篇 arXiv 论文。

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
