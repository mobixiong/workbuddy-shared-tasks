---
name: workbuddy-shared-tasks
description: 让 WorkBuddy 左侧任务（本地会话）跨账号共享，切换任何账号都看到同一份任务列表，新建任务也自动共享。用于用户提到“切换账号后左侧任务不见了/任务按账号隔离/想共享所有账号的任务/跨账号任务同步显示”或需要安装、检查、卸载跨账号任务共享时。Local WorkBuddy tasks shared across accounts.
---

# WorkBuddy 跨账号任务共享（workbuddy-shared-tasks）

通过本仓库的 `shared_tasks.mjs` 脚本，让同一台电脑上所有账号共享左侧本地任务列表，而不必复制任务。

## 原理与边界（执行前向用户简要说明）

- WorkBuddy 查询本地任务时包含条件 `(user_id = ? OR user_id = '')`，`user_id` 为空的本地会话对所有账号可见。
- 脚本会：
  1. 用 SQLite 在线备份 API 把 `workbuddy.db` 备份到 `<数据目录>/backup-shared-tasks/`；
  2. **仅对本地会话**（有 `transport` 列时限定 `transport = 'local'`）把非空 `user_id` 改为 `''`；
  3. 创建 2 个数据库触发器，保证以后在任意账号下新建任务也自动共享；
  4. 把原始 `user_id` 归属记录到 `<数据目录>/workbuddy-shared-tasks.state.json`，卸载时可精确还原。
- 脚本**不会**修改：`transport='cloud'` 云端会话、`spaces` / `space_folders` 分组表、`automations` 自动化任务，也不修改任何 WorkBuddy 程序文件（`app.asar`）。
- 已知小限制：在 5.12+ 版本中，`spaces` 自定义空间/分组本身按“账号 + 设备”严格隔离。共享任务在切换到其他账号后会出现在任务列表里，但原账号自定义空间的分组内计数/归属展示以原账号为准，非归属账号看到的可能位于未分组或按目录聚合区域。
- 运行要求：Node.js >= 22.5（内置 `node:sqlite`）。WorkBuddy 自带或系统 Node 均满足。若默认 `node` 太旧，优先使用 WorkBuddy 自带 Node：`~/.workbuddy-ai/binaries/node/versions/*/node.exe`（Windows）或 `~/.workbuddy-ai/binaries/node/versions/*/bin/node`（macOS/Linux），以及 `~/.workbuddy` 下对应路径。

## 如何定位 `shared_tasks.mjs`

按以下顺序查找，找到第一个存在的路径：
1. 环境变量 `CODEBUDDY_PLUGIN_ROOT` 存在时：`$CODEBUDDY_PLUGIN_ROOT/scripts/shared_tasks.mjs`（原生插件模式）。
2. 与本 `SKILL.md` 同目录下的 `scripts/shared_tasks.mjs`（独立 Skill 安装模式）。
3. 本 `SKILL.md` 所在目录向上 3 级的 `scripts/shared_tasks.mjs`（插件包内 `skills/workbuddy-shared-tasks/SKILL.md` 布局）。

执行命令时建议加 `--disable-warning=ExperimentalWarning` 以屏蔽 Node 22 的 `node:sqlite` 实验警告。

## 标准操作流程

### 1. 查看状态（只读，先跑这个）
```bash
node --disable-warning=ExperimentalWarning "<路径>/scripts/shared_tasks.mjs" status
```
脚本会自动探测 `~/.workbuddy-ai/workbuddy.db` 和 `~/.workbuddy/workbuddy.db`。若用户数据库在自定义位置，加 `--db "D:\path\to\workbuddy.db"` 或 `--config-dir "D:\path\to\.workbuddy-ai"`。

### 2. 开启共享（apply / ensure）
用户确认开启后执行：
```bash
node --disable-warning=ExperimentalWarning "<路径>/scripts/shared_tasks.mjs" apply
```
- 脚本幂等：已处于健康共享状态时不写入、不重复备份。
- 完成后告诉用户：切换一次账号或重启 WorkBuddy 即可看到全部本地任务；以后新建的任务也会自动共享。
- 检查触发器并输出备份路径给用户。

### 3. 安装为独立 Skill（让本对话以外也能通过自然语言触发）
```bash
node --disable-warning=ExperimentalWarning "<仓库根>/scripts/install-skill.mjs"
```

### 4. 卸载并还原原始归属
用户明确要求关闭共享时：
```bash
node --disable-warning=ExperimentalWarning "<路径>/scripts/shared_tasks.mjs" uninstall
```
该命令删除共享触发器，并把 `state.json` 中记录的原始 `user_id` 写回对应任务（原本就为空 `user_id` 的历史遗留行保持为空）。数据库备份不会被自动删除。
