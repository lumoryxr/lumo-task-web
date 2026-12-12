# 发布说明（release-notes）

每个桌面版 Release 正文最上面的「✨ 本版更新」来自这里。

## 约定

- 发版前，把本版说明写成 `release-notes/v<版本号>.md`，例如 `release-notes/v3.1.9.md`，合并到 `main`，再手动运行 **Release (Desktop)**（版本号填 `3.1.9` 或 `v3.1.9`）。
- 流程建 Release 时，把这个文件原样放在正文最上面，下面接着原来的安装说明。
- 没有这个文件时，正式版（`X.Y.Z`）会自动列出上一个正式版以来合并的 PR 和完整改动链接；预发布版本（如 `3.1.9-rc.1`）不加这一段。
- 文件写错或为空都不会让发版失败，最坏情况是退回 PR 清单。
- 想先看效果：用 `dry_run: true` 运行 Release (Desktop)，在 **Release notes (本版更新)** 这个任务的 Summary 里能看到会放进正文的内容，不会发布。

## 格式

参照 `v3.1.8.md`：

```markdown
## ✨ 本版更新（v3.1.9）

**核心变化**
- **一句话标题**：用户能感受到的变化。

**其他改进**
- 简短一条。

**本次合并的 PR（v3.1.8 → v3.1.9）**
- #603 一句话说明

完整改动：https://github.com/lumoryxr/lumo-task-web/compare/v3.1.8...v3.1.9
```

本地预览：`node scripts/release-notes.mjs --version 3.1.9`（打印用到的文件或生成的 PR 清单）。
