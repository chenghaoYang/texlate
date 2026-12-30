# 接续材料

本分支只保存中断时的工作。应用开发请使用 [feat/explore-studio](https://github.com/chenghaoYang/texlate/tree/feat/explore-studio)。以下命令假定 `origin` 指向个人 fork。

## 两份未接线的草稿

从开发分支按需取其中一份。绘图草稿在函数中途截断，需补完后再导入。查找草稿还缺阅读器事件、样式和测试。

```sh
git fetch origin wip/explore-resume:refs/remotes/origin/wip/explore-resume
git show origin/wip/explore-resume:continuation/story-plot.patch | git apply
git show origin/wip/explore-resume:continuation/reading-find.patch | git apply
```

## 恢复上游迁移

`upstream.patch` 只记录 Git 初次合并后手工编辑过的 59 个路径。先从当时的提交复原合并，保留相同的引用名以匹配补丁上下文。不要把补丁直接应用到最新开发分支。

```sh
git fetch origin wip/explore-resume:refs/remotes/origin/wip/explore-resume
git fetch https://github.com/WncFht/texlate.git 984acd4688b9b30aabb0053f3953765d2b9c8091:refs/upstream/main
git worktree add -b resume/upstream ../texlate-port a0d7181e
cd ../texlate-port
git merge --no-commit --no-ff refs/upstream/main
```

上一步会按预期停在冲突处。确认 `git rev-parse --short MERGE_HEAD` 指向 `984acd46` 后，执行以下命令。

```sh
git show origin/wip/explore-resume:continuation/upstream.patch | git apply
git status --short
```

已在独立工作树回放。补丁恢复了编辑内容，索引仍保留合并状态。原现场有 123 个未确认路径，其中 67 个文件仍含冲突标记。核对改动及删除项，分别暂存。后端沿用上游模块布局，保留本分支的探索、精读、分组和高亮。前端保留 Studio 交互，逐项移植上游阅读器能力。用生成脚本统一更新接口契约，完成这轮合并后再整合最新的 `feat/explore-studio`。
