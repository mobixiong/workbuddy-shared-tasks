# WorkBuddy Shared Tasks (workbuddy-shared-tasks)

[![CI](https://github.com/mobixiong/workbuddy-shared-tasks/actions/workflows/ci.yml/badge.svg)](https://github.com/mobixiong/workbuddy-shared-tasks/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/mobixiong/workbuddy-shared-tasks)](https://github.com/mobixiong/workbuddy-shared-tasks/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Share the **left sidebar local tasks** across all accounts on the same PC in WorkBuddy AI / WorkBuddy. Switch accounts freely — the local task list stays identical, and newly created tasks are shared automatically.

![Before vs After comparison](docs/images/comparison.svg)

No git? Download the prebuilt Skill zip and unzip into `~/.workbuddy-ai/skills/`: **[workbuddy-shared-tasks-skill.zip](https://github.com/mobixiong/workbuddy-shared-tasks/releases/latest/download/workbuddy-shared-tasks-skill.zip)**.

[简体中文](README.md) · English

## Why do tasks change when switching accounts?

Local tasks live in `~/.workbuddy-ai/workbuddy.db` (`sessions` table). WorkBuddy's local list query filters with:

```sql
(user_id = ? OR user_id = '')
```

Rows whose `user_id` is empty (`''`) are visible to **every** logged-in account. Rows owned by another UID are hidden.

`workbuddy-shared-tasks` sets `user_id = ''` **only on local sessions** and installs **SQLite triggers** so future local inserts/updates stay shared too. It never copies tasks, never patches `app.asar`, and never touches cloud sessions, spaces, or automations.

## Comparison with existing community projects

| Project | Scope | Difference |
| --- | --- | --- |
| **This project** | Live cross-account sharing on one PC | No duplicated sessions; new tasks auto-shared via SQLite triggers; exact rollback via recorded `originalOwners`; SessionStart hook auto-heals after app upgrades |
| [sbf0124/workbuddy-account-data-merge](https://github.com/sbf0124/workbuddy-account-data-merge) | One-time copy/merge of tasks across accounts | Duplicates tasks with new UUIDs into a target account instead of sharing one live list |
| [iushiyou/workbuddy-sync](https://github.com/iushiyou/workbuddy-sync) | Multi-machine asset sync via shared/cloud folder | Syncs machines, not accounts on the same machine |
| [Harvey-Will/workbuddy-tools](https://github.com/Harvey-Will/workbuddy-tools) | Desktop multi-account manager & selective migration | External GUI for switching/migrating data |

## Requirements

Node.js **>= 22.5** (uses built-in `node:sqlite`; zero npm dependencies). WorkBuddy's bundled Node and Node 24 work out of the box.

## Install & Use

### Option 1 — Native plugin (recommended)

Inside WorkBuddy / CodeBuddy:

```text
/plugin marketplace add mobixiong/workbuddy-shared-tasks
/plugin install workbuddy-shared-tasks@mobixiong-plugins
```

Then ask WorkBuddy in chat: **"Enable cross-account task sharing"**, or run `shared_tasks.mjs apply` once. A `SessionStart` hook keeps triggers healthy.

### Option 2 — Standalone Skill

Ask WorkBuddy to install this GitHub skill from `https://github.com/mobixiong/workbuddy-shared-tasks`, or run:

```bash
git clone https://github.com/mobixiong/workbuddy-shared-tasks.git
cd workbuddy-shared-tasks
node scripts/install-skill.mjs --apply
```

### Option 3 — CLI only (nothing installed into WorkBuddy)

```bash
node scripts/shared_tasks.mjs status
node scripts/shared_tasks.mjs apply
# On Windows you can also double-click scripts/apply.cmd
# Custom DB path: node scripts/shared_tasks.mjs apply --db "D:\path\workbuddy.db"
```

## Status & Rollback

- `node scripts/shared_tasks.mjs status` — read-only report per database.
- `node scripts/shared_tasks.mjs uninstall` — drops triggers and restores exact original `user_id` values from `<configDir>/workbuddy-shared-tasks.state.json`. Online backups in `<configDir>/backup-shared-tasks/` are kept.

## Safety & Boundaries

- **Online backup** via SQLite's Backup API (includes WAL data) before any change; keeps at most 20 tool-created backups by default.
- **Transactional & idempotent**; healthy databases are not rewritten or backed up again.
- **Cloud sessions (`transport='cloud'`) are never modified** (their queries require strict `user_id = ?`).
- **`spaces` tables are never modified**: in 5.12+, spaces are filtered strictly by both `user_id` and `device_id`. Shared local tasks owned by other spaces still appear in the sidebar list for other accounts (typically under ungrouped/path-grouped areas), while the original owner's space grouping remains intact. Group badge counts on shared rows may not reflect all shared sessions.
- **`automations` are left per-account** by design to avoid running scheduled jobs under the wrong account credentials.
- Non-official community tool. Use at your own risk; backups are automatic, and pre-action backups are your friend.

## License

MIT © mobixiong
