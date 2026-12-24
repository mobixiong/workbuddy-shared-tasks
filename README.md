# WorkBuddy 跨账号任务共享（workbuddy-shared-tasks）

[![CI](https://github.com/mobixiong/workbuddy-shared-tasks/actions/workflows/ci.yml/badge.svg)](https://github.com/mobixiong/workbuddy-shared-tasks/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/mobixiong/workbuddy-shared-tasks)](https://github.com/mobixiong/workbuddy-shared-tasks/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node >= 22.5](https://img.shields.io/badge/Node-%3E%3D22.5-brightgreen)](https://nodejs.org/)

> 让 WorkBuddy / WorkBuddy AI 左侧的任务列表**不再随账号切换而变化**：同一台电脑上，不管登录哪个账号，看到的都是同一份本地任务；新建的任务也会自动共享。

简体中文 · [English](README.en.md)

![使用前 vs 使用后对比示意图](docs/images/comparison.svg)

**你可能正在搜这些问题，都是本工具要解决的：**
- “WorkBuddy 切换账号后左侧任务不见了 / 历史任务消失”
- “怎么让多个账号共享任务、多账号任务互通显示？”
- “不想把另一个账号的任务复制过来生成一堆副本，只想看同一份”
- “换号以后新建的任务也想两边都能看到”

---

## 为什么切换账号后任务就变了？

WorkBuddy 把本机任务存在 `~/.workbuddy-ai/workbuddy.db`（部分国内版为 `~/.workbuddy/workbuddy.db`）的 `sessions` 表里，每行带有 `user_id`。

软件查询左侧本地任务时的 SQL 条件包含：

```sql
(user_id = ? OR user_id = '')
```

也就是说：
- `user_id` 等于当前登录账号的任务可见；
- **`user_id` 为空字符串 `''` 的任务，对所有账号都可见**（官方留给历史迁移数据的设计）；
- `user_id` 属于其他账号的任务会被隐藏。

本工具正是利用这一官方内置规则，把**本地会话**统一置为 `''`，并用 **SQLite 触发器**让以后新建的任务也自动保持共享——**不复制任务、不修改软件程序文件（`app.asar`）、不触碰云端数据**。

## 与 GitHub 上现有方案的区别

调研了目前 GitHub 上几个相关开源项目，它们各有用途，但没有一个做“同机跨账号实时共享同一份任务列表”：

| 项目 | 解决的问题 | 与本项目的区别 |
| --- | --- | --- |
| **[mobixiong/workbuddy-shared-tasks](https://github.com/mobixiong/workbuddy-shared-tasks)**（本项目） | 同一台电脑上，多账号共享**同一份**本地任务列表，新建任务自动共享 | 不复制、不生成新任务 ID；靠 `user_id=''` + 触发器实时生效；可精确卸载还原；支持插件 hook 自动修复 |
| [sbf0124/workbuddy-account-data-merge](https://github.com/sbf0124/workbuddy-account-data-merge) | 把账号 A 的分组和任务**复制合并**到账号 B | 一次性迁移/复制（生成新 UUID），原账号任务保留一份副本，之后新任务仍不互通 |
| [iushiyou/workbuddy-sync](https://github.com/iushiyou/workbuddy-sync) | 通过网盘/共享目录在**多台电脑**间同步个人资产 | 解决跨机器同步，不解决同一台电脑切号隔离 |
| [Harvey-Will/workbuddy-tools](https://github.com/Harvey-Will/workbuddy-tools) | 桌面端多账号管理、一键切号、选择性数据迁移 | 是独立桌面管理器，主打切号和按需迁移，而非免迁移实时共享 |

如果你只是想“把另一个账号的历史任务搬到现在这个账号”，上面的合并工具很合适；如果你想要“以后随便换账号，左边永远是同一套任务”，用本项目。

## 支持的形态

本仓库同时提供三种用法，可以任选其一（也可叠加）：

1. **原生 WorkBuddy 插件（推荐）**：含 `SessionStart` 钩子，每次开会话自动巡检自愈（即使大版本升级重建了表也能自动恢复共享）。
2. **独立 Skill**：装进 `~/.workbuddy-ai/skills/`，在任意对话里用中文直接让 WorkBuddy 开启、检查或还原共享。
3. **纯命令行 / 一键脚本**：不安装任何插件或技能，双击/运行一次即可生效。

## 安装与使用

环境要求：**Node.js >= 22.5**（自带内置模块 `node:sqlite`，无需 npm install 任何依赖）。WorkBuddy 自带和主流的 Node 22/24 均满足。

> **不想敲命令 / 没有 git？** 直接从 Release 下载打包好的独立 Skill 压缩包（解压到技能目录即可，内附 `SKILL.md` 和脚本）：
> **[⬇️ 下载最新版 workbuddy-shared-tasks-skill.zip](https://github.com/mobixiong/workbuddy-shared-tasks/releases/latest/download/workbuddy-shared-tasks-skill.zip)**，解压到 `~/.workbuddy-ai/skills/` 目录（得到 `~/.workbuddy-ai/skills/workbuddy-shared-tasks/`），重启 WorkBuddy 后对它说“开启跨账号任务共享”即可。

### 方式一：作为原生插件安装（推荐）

在 WorkBuddy / CodeBuddy 对话框中输入斜杠命令：

```text
/plugin marketplace add mobixiong/workbuddy-shared-tasks
/plugin install workbuddy-shared-tasks@mobixiong-plugins
```

安装后执行一次开启（任选一种）：
- 直接在对话框里对 WorkBuddy 说：**“帮我开启跨账号任务共享”**（会触发本插件自带的 Skill）；
- 或在终端运行 `node <插件目录>/scripts/shared_tasks.mjs apply`。

之后插件的 `SessionStart` 钩子会自动保持共享状态。

### 方式二：作为独立 Skill 安装

最简单的方式是在 WorkBuddy 对话框里发送：

> 请帮我安装这个 GitHub 仓库里的 WorkBuddy skill：https://github.com/mobixiong/workbuddy-shared-tasks ，安装后用 scripts/shared_tasks.mjs apply 帮我开启跨账号任务共享。

或者手动运行一键安装脚本：

```bash
git clone https://github.com/mobixiong/workbuddy-shared-tasks.git
cd workbuddy-shared-tasks
node scripts/install-skill.mjs --apply
```

安装后，在任何新对话里说“帮我开启/关闭跨账号任务共享”即可。

### 方式三：不装插件，直接命令行开启

```bash
# 查看当前各账号绑定情况（只读）
node --disable-warning=ExperimentalWarning scripts/shared_tasks.mjs status

# 备份并开启共享
node --disable-warning=ExperimentalWarning scripts/shared_tasks.mjs apply
```

Windows 用户也可以直接**双击 `scripts/apply.cmd`**（会自动查找系统 Node 或 WorkBuddy 自带 Node）。

如果数据库不在默认目录（例如自定义了 `~/.workbuddy-ai` 位置）：

```bash
node scripts/shared_tasks.mjs apply --db "D:\custom\workbuddy.db"
```

## 查看状态与卸载还原

### 查看状态
```bash
node scripts/shared_tasks.mjs status
```
会显示每个数据库的：本地活跃任务总数、已共享数、仍绑定账号数、未触碰的云端会话数、触发器是否健康。

### 卸载并还原
```bash
node scripts/shared_tasks.mjs uninstall
```

卸载逻辑：
1. 删除本工具创建（以及早期手动版）的全部触发器；
2. 根据 `<数据目录>/workbuddy-shared-tasks.state.json` 里保存的 `originalOwners` 映射，把每个任务的原始 `user_id` **精确写回**（原本就是空 `user_id` 的历史行保持为空）；
3. 之前的数据库备份保留在 `<数据目录>/backup-shared-tasks/` 中，不会自动删除，随时可手动恢复整库。

如果你只想要一份静态 SQL 脚本自己执行（例如极端环境手工修复），`status --json` 也提供了完整机器可读状态。

## 安全设计

- **在线一致性备份**：写入前使用 SQLite 官方 Backup API 生成完整备份（包含 WAL 中未落盘数据），不是粗暴复制主文件。默认最多保留最近 20 份本工具创建的备份，超出自动清理旧备份目录。
- **事务写入 + 幂等**：所有修改在 `BEGIN IMMEDIATE` 事务内完成；重复执行健康检查不会重复备份或报错。
- **原始归属可追溯**：`state.json` 只在看到非空 `user_id` 时记录归属，绝不用空字符串覆盖已知原归属，因此多次运行后依然能精确卸载还原。
- **数据库忙时优雅跳过**：hook 中的 `ensure` 遇到其他进程写锁占用会自动跳过本次巡检，不会打断对话启动。

## 兼容性说明与已知边界

已实测环境：
- WorkBuddy AI **国际版早期版本**（Windows，`sessions` 无 `transport` 列）。
- WorkBuddy AI **5.12.5**（Windows，含 `transport`、`spaces` 表）。

特别说明（重要）：

1. **只共享本地会话（`transport='local'` 或无 `transport` 列的行）**：
   云端会话（`transport='cloud'`）的增删改查 SQL 严格依赖 `user_id = ?`，改动 `user_id` 会导致云端同步失效。因此本工具**绝不修改云端会话的 `user_id`**，触发器也只作用于本地会话。切换账号后，其他账号的云端任务仍按官方逻辑隔离，本地任务全部共享。
2. **`spaces` 自定义空间/分组不共享**：
   在 5.12+ 中，`spaces` 列表按 **`user_id` + `device_id`** 严格过滤（`listSpacesWithCounts` 要求两者同时匹配），没有 `OR user_id = ''` 分支，因此把 `spaces.user_id` 清空反而会让任何账号都看不到该分组。
   本工具保持 `spaces` 原封不动，带来的表现是：
   - 所有本地任务通过 `visibleRows` 在所有账号下可见；
   - 原归属账号的空间分组和里面看到的内容保持正常（分组计数 SQL 按 `J.userId = 当前uid` 统计共享后的任务时可能不把这些共享任务计入徽标，但不影响列表与打开会话）；
   - 非归属账号下，原本放在某账号自定义空间里的任务会出现在任务列表的未分组/目录聚合区域，而不会出现在该账号看不到的空间标题下。
3. **`automations`（自动化/定时任务）不共享**：
   自动化有 `owner_user_id` / `owner_status` 归属执行权限模型（issue #95177 后官方明确 fail-closed），跨账号共享可能导致定时任务以错误账号凭证运行，故刻意保持隔离。
4. **多机之间不会自动同步**：
   本项目解决的是“同一台电脑内换账号共享”。如果你想在 PC1 和 PC2 之间同步任务内容，请配合 [workbuddy-sync](https://github.com/iushiyou/workbuddy-sync) 等跨机同步方案使用。本项目的脚本本身可以直接拷到 PC2 独立运行。

## 开发与测试

```bash
npm run sync   # 将根目录 SKILL.md / scripts / hooks 同步到 plugins/ 插件包内
npm run check  # 检查插件包内文件与根目录是否同步（CI 用）
npm test       # 运行 node:test 单元测试（零第三方依赖）
```

仓库结构：

```text
.
├── .codebuddy-plugin/marketplace.json   # 插件市场清单（市场名 mobixiong-plugins）
├── plugins/workbuddy-shared-tasks/      # 自包含的原生插件包（Skill + hooks + 脚本）
├── hooks/hooks.json                     # SessionStart 自动巡检钩子
├── scripts/shared_tasks.mjs             # 核心 CLI（apply/ensure/status/uninstall/watch）
├── scripts/install-skill.mjs            # 独立 Skill 安装/卸载脚本
├── scripts/apply.cmd                    # Windows 双击一键脚本
├── SKILL.md                             # 根 Skill 入口（支持从 GitHub URL 直接安装）
└── tests/shared_tasks.test.mjs          # 单元测试
```

## 免责声明

本项目是非官方社区开源工具，与腾讯、CodeBuddy 或 WorkBuddy 官方无关。工具会直接修改本地 SQLite 数据库中的 `user_id` 字段，虽然每次修改前都自动备份并支持精确卸载，仍建议在重要数据场景下先自行备份。使用即表示理解并接受上述风险。

## License

[MIT](LICENSE) © mobixiong
