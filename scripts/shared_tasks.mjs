#!/usr/bin/env node
/**
 * workbuddy-shared-tasks
 *
 * Shares local WorkBuddy sidebar tasks (sessions) across all local accounts on the same PC.
 *
 * How it works:
 *   WorkBuddy's local conversation list filters with:
 *     (user_id = ? OR user_id = '')
 *   Rows with an empty user_id are treated as shared legacy rows and shown to every account.
 *   This tool:
 *     1. Backs up workbuddy.db with SQLite's online backup API before making changes.
 *     2. Sets user_id = '' ONLY on local sessions (never touches transport='cloud' rows).
 *     3. Creates two tiny SQLite triggers so future inserts/updates also keep local user_id = ''.
 *     4. Saves original owners in a sidecar state file so `uninstall` can restore them exactly.
 *
 * What it never touches:
 *   - transport='cloud' sessions (cloud sync requires strict user_id ownership)
 *   - spaces / space_folders (strictly isolated per user_id AND device_id in 5.12+)
 *   - automations / automations_runs (owner-scoped by design)
 *   - WorkBuddy application binaries or app.asar
 *
 * Requires Node.js >= 22.5 (built-in node:sqlite). Zero npm dependencies.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';

export const TOOL_VERSION = '1.0.1';
export const STATE_FILENAME = 'workbuddy-shared-tasks.state.json';
export const BACKUP_ROOT_DIRNAME = 'backup-shared-tasks';
export const TRIGGER_NAMES = ['wb_shared_tasks_insert', 'wb_shared_tasks_update'];
export const LEGACY_TRIGGER_NAMES = [
  'sessions_force_shared_user_insert',
  'sessions_force_shared_user_update',
];
const ALL_TRIGGER_NAMES = [...TRIGGER_NAMES, ...LEGACY_TRIGGER_NAMES];

function escapeIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function candidateConfigDirs(env = process.env, home = os.homedir()) {
  const dirs = [];
  if (env.WORKBUDDY_HOME) dirs.push(env.WORKBUDDY_HOME);
  dirs.push(path.join(home, '.workbuddy-ai'), path.join(home, '.workbuddy'));
  const seen = new Set();
  const out = [];
  for (const d of dirs) {
    if (!d) continue;
    const abs = path.resolve(d);
    if (!seen.has(abs)) {
      seen.add(abs);
      out.push(abs);
    }
  }
  return out;
}

export function resolveTargets(opts = {}) {
  const targets = [];
  const seenDb = new Set();
  const addDb = (configDir, dbPath) => {
    const abs = path.resolve(dbPath);
    if (seenDb.has(abs)) return;
    if (!fs.existsSync(abs)) return;
    seenDb.add(abs);
    targets.push({ configDir: path.resolve(configDir), dbPath: abs });
  };
  for (const dbPath of opts.dbPaths || []) {
    if (!fs.existsSync(dbPath)) {
      throw new Error(`Database not found: ${dbPath}`);
    }
    addDb(path.dirname(dbPath), dbPath);
  }
  const explicitDb = (opts.dbPaths && opts.dbPaths.length > 0) ||
    (opts.configDirs && opts.configDirs.length > 0);
  const configDirs = explicitDb ? (opts.configDirs || []) : candidateConfigDirs();
  for (const dir of configDirs) {
    addDb(dir, path.join(dir, 'workbuddy.db'));
  }
  return targets;
}

function hasTable(db, table) {
  return Boolean(
    db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)
  );
}

function columnSet(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${escapeIdent(table)})`).all().map((r) => r.name));
}

function inspectOpenDb(db, dbPath) {
  if (!hasTable(db, 'sessions')) {
    throw new Error(`Table "sessions" not found in ${dbPath}`);
  }
  const cols = columnSet(db, 'sessions');
  if (!cols.has('id') || !cols.has('user_id')) {
    throw new Error(`Table "sessions" lacks required id/user_id columns in ${dbPath}`);
  }
  const hasTransport = cols.has('transport');
  const hasDeletedAt = cols.has('deleted_at');
  const localCond = hasTransport ? "COALESCE(transport, 'local') = 'local'" : '1 = 1';
  const activeCond = hasDeletedAt ? '(deleted_at IS NULL OR deleted_at < 0)' : '1 = 1';
  const localActiveCond = `${localCond} AND ${activeCond}`;

  const one = (sql) => db.prepare(sql).get();
  const triggers = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%shared_user_%' OR (type = 'trigger' AND name LIKE 'wb_shared_tasks_%')")
    .all()
    .map((r) => r.name);
  const hasCanonical = TRIGGER_NAMES.every((t) => triggers.includes(t));
  const hasLegacy = LEGACY_TRIGGER_NAMES.some((t) => triggers.includes(t));

  const stats = {
    dbPath,
    totalSessions: one('SELECT COUNT(*) AS n FROM sessions').n,
    localActiveTotal: one(`SELECT COUNT(*) AS n FROM sessions WHERE ${localActiveCond}`).n,
    localActiveShared: one(`SELECT COUNT(*) AS n FROM sessions WHERE ${localActiveCond} AND user_id = ''`).n,
    localActiveOwned: one(`SELECT COUNT(*) AS n FROM sessions WHERE ${localActiveCond} AND user_id <> ''`).n,
    localAllOwned: one(`SELECT COUNT(*) AS n FROM sessions WHERE ${localCond} AND user_id <> ''`).n,
    cloudTotal: hasTransport
      ? one("SELECT COUNT(*) AS n FROM sessions WHERE COALESCE(transport, 'local') <> 'local'").n
      : 0,
    hasTransport,
    hasSpaces: hasTable(db, 'spaces'),
    triggers,
    hasCanonical,
    hasLegacy,
  };
  stats.healthy = stats.hasCanonical && !stats.hasLegacy && stats.localAllOwned === 0;
  return stats;
}

export function inspectDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 10000;');
    return inspectOpenDb(db, dbPath);
  } finally {
    db.close();
  }
}

function readState(configDir) {
  const statePath = path.join(configDir, STATE_FILENAME);
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return {
      version: 1,
      originalOwners: {},
      backups: [],
      ...(raw && typeof raw === 'object' ? raw : {}),
      originalOwners: {
        ...(raw && raw.originalOwners && typeof raw.originalOwners === 'object'
          ? raw.originalOwners
          : {}),
      },
      backups: Array.isArray(raw?.backups) ? raw.backups : [],
    };
  } catch {
    return { version: 1, originalOwners: {}, backups: [] };
  }
}

function writeStateAtomic(configDir, state) {
  fs.mkdirSync(configDir, { recursive: true });
  const statePath = path.join(configDir, STATE_FILENAME);
  const tmpPath = `${statePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  try {
    fs.renameSync(tmpPath, statePath);
  } catch {
    fs.rmSync(statePath, { force: true });
    fs.renameSync(tmpPath, statePath);
  }
  return statePath;
}

function timestampForPath(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function pruneOldBackups(configDir, keepBackups) {
  const root = path.join(configDir, BACKUP_ROOT_DIRNAME);
  if (!fs.existsSync(root)) return;
  try {
    const entries = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d{8}-\d{6}/.test(e.name))
      .map((e) => ({
        name: e.name,
        mtime: fs.statSync(path.join(root, e.name)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of entries.slice(Math.max(1, keepBackups))) {
      fs.rmSync(path.join(root, old.name), { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup only; never fail apply because of pruning.
  }
}

function dropAllTriggersSql(db) {
  for (const name of ALL_TRIGGER_NAMES) {
    db.exec(`DROP TRIGGER IF EXISTS ${escapeIdent(name)}`);
  }
}

function createTriggersSql(db) {
  const cols = columnSet(db, 'sessions');
  const hasTransport = cols.has('transport');
  const newLocalCond = hasTransport ? "COALESCE(NEW.transport, 'local') = 'local'" : '1 = 1';
  const updateCols = hasTransport ? 'user_id, transport' : 'user_id';
  db.exec(`
CREATE TRIGGER ${TRIGGER_NAMES[0]}
AFTER INSERT ON sessions
FOR EACH ROW
WHEN NEW.user_id <> '' AND ${newLocalCond}
BEGIN
  UPDATE sessions SET user_id = '' WHERE id = NEW.id;
END;

CREATE TRIGGER ${TRIGGER_NAMES[1]}
AFTER UPDATE OF ${updateCols} ON sessions
FOR EACH ROW
WHEN NEW.user_id <> '' AND ${newLocalCond}
BEGIN
  UPDATE sessions SET user_id = '' WHERE id = NEW.id;
END;
`);
}

export async function applySharing(target, options = {}) {
  const { dbPath, configDir } = target;
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Database not found (refusing to create empty DB): ${dbPath}`);
  }
  const opts = {
    noBackup: false,
    keepBackups: 20,
    seedOriginalFrom: null,
    ...options,
  };
  const db = new DatabaseSync(dbPath);
  const isBusy = (err) => /locked|busy/i.test(String(err?.message || err));

  try {
    db.exec('PRAGMA busy_timeout = 15000;');
    const before = inspectOpenDb(db, dbPath);
    if (opts.mode === 'ensure' && before.healthy) {
      return { dbPath, changed: false, backupPath: null, before, after: before };
    }

    let backupPath = null;
    if (!opts.noBackup && !before.healthy) {
      const dir = path.join(configDir, BACKUP_ROOT_DIRNAME, `${timestampForPath()}-${process.pid}`);
      fs.mkdirSync(dir, { recursive: true });
      backupPath = path.join(dir, 'workbuddy.db');
      await backup(db, backupPath);
    }

    const state = readState(configDir);
    // Optional one-time seed from an earlier external backup DB (used for precise rollback).
    if (opts.seedOriginalFrom && fs.existsSync(opts.seedOriginalFrom)) {
      const seedDb = new DatabaseSync(opts.seedOriginalFrom, { readOnly: true });
      try {
        for (const row of seedDb
          .prepare("SELECT id, user_id FROM sessions WHERE user_id IS NOT NULL AND user_id <> ''")
          .all()) {
          if (!state.originalOwners[row.id]) state.originalOwners[row.id] = String(row.user_id);
        }
      } finally {
        seedDb.close();
      }
    }

    db.exec('BEGIN IMMEDIATE;');
    try {
      const cols = columnSet(db, 'sessions');
      const localCond = cols.has('transport') ? "COALESCE(transport, 'local') = 'local'" : '1 = 1';
      const ownedRows = db
        .prepare(`SELECT id, user_id FROM sessions WHERE user_id <> '' AND ${localCond}`)
        .all();
      for (const r of ownedRows) {
        // Only non-empty owners overwrite: shared rows never erase known original ownership.
        state.originalOwners[r.id] = String(r.user_id);
      }

      dropAllTriggersSql(db);
      const info = db
        .prepare(`UPDATE sessions SET user_id = '' WHERE user_id <> '' AND ${localCond}`)
        .run();
      createTriggersSql(db);
      db.exec('COMMIT;');

      const changedRows = Number(info.changes || 0);
      const now = new Date().toISOString();
      if (!state.installedAt) state.installedAt = now;
      state.lastAppliedAt = now;
      state.toolVersion = TOOL_VERSION;
      if (backupPath) {
        state.backups.push(backupPath);
        state.lastBackup = backupPath;
      }
      writeStateAtomic(configDir, state);
      pruneOldBackups(configDir, opts.keepBackups);

      const after = inspectOpenDb(db, dbPath);
      return {
        dbPath,
        changed: changedRows > 0 || !before.healthy,
        updatedSessions: changedRows,
        backupPath,
        before,
        after,
      };
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {}
      throw err;
    }
  } catch (err) {
    if (opts.mode === 'ensure' && isBusy(err)) {
      return { dbPath, changed: false, skippedBusy: true, backupPath: null };
    }
    throw err;
  } finally {
    db.close();
  }
}

export function uninstallSharing(target, options = {}) {
  const { dbPath, configDir } = target;
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 15000;');
    const state = readState(configDir);
    let restored = 0;
    db.exec('BEGIN IMMEDIATE;');
    try {
      dropAllTriggersSql(db);
      const cols = columnSet(db, 'sessions');
      const localCond = cols.has('transport') ? "COALESCE(transport, 'local') = 'local'" : '1 = 1';
      const stmt = db.prepare(
        `UPDATE sessions SET user_id = ? WHERE id = ? AND user_id = '' AND ${localCond}`
      );
      for (const [id, owner] of Object.entries(state.originalOwners)) {
        if (typeof owner === 'string' && owner !== '') {
          restored += Number(stmt.run(owner, id).changes || 0);
        }
      }
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {}
      throw err;
    }
    state.lastUninstalledAt = new Date().toISOString();
    writeStateAtomic(configDir, state);
    return {
      dbPath,
      droppedTriggers: true,
      restoredRows: restored,
      lastBackup: state.lastBackup || state.backups[state.backups.length - 1] || null,
    };
  } finally {
    db.close();
  }
}

function parseArgs(argv) {
  const opts = {
    command: null,
    dbPaths: [],
    configDirs: [],
    noBackup: false,
    keepBackups: 20,
    seedOriginalFrom: null,
    json: false,
    quiet: false,
    interval: 30,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      return argv[++i];
    };
    if (a === 'apply' || a === 'ensure' || a === 'status' || a === 'uninstall' || a === 'watch') {
      opts.command = a;
    } else if (a === '--db') opts.dbPaths.push(next());
    else if (a === '--config-dir') opts.configDirs.push(next());
    else if (a === '--no-backup') opts.noBackup = true;
    else if (a === '--keep-backups') opts.keepBackups = Number(next());
    else if (a === '--seed-original-from') opts.seedOriginalFrom = next();
    else if (a === '--interval') opts.interval = Number(next());
    else if (a === '--json') opts.json = true;
    else if (a === '--quiet' || a === '-q') opts.quiet = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.command) opts.command = 'status';
  return opts;
}

const HELP_TEXT = `workbuddy-shared-tasks v${TOOL_VERSION}
Cross-account task sharing for WorkBuddy AI / WorkBuddy (local sidebar tasks).

Usage:
  node shared_tasks.mjs <command> [options]

Commands:
  apply       Backup DB, share all local sessions (user_id=''), install triggers, save state
  ensure      Same as apply, but a fast no-op when already healthy (ideal for hooks/automation)
  status      Show sharing status and session counts per database
  uninstall   Remove triggers and restore original user_id values recorded in state file
  watch       Run ensure repeatedly in foreground (Ctrl+C to stop)

Options:
  --db <path>                 Target a specific workbuddy.db (repeatable)
  --config-dir <path>         Target a specific ~/.workbuddy-ai or ~/.workbuddy dir (repeatable)
  --no-backup                 Skip online DB backup before applying
  --keep-backups <n>          Keep at most n tool-created backups per DB (default 20)
  --seed-original-from <path> Seed original user_id mapping from an earlier backup DB
  --interval <seconds>        Polling interval for watch (default 30)
  --json                      Print JSON output
  --quiet, -q                 Suppress normal stdout output (errors still reported on stderr)
  -h, --help                  Show this help
`;

export async function runCli(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    if (!opts.quiet) process.stdout.write(HELP_TEXT);
    return 0;
  }
  const targets = resolveTargets(opts);
  if (targets.length === 0) {
    const msg =
      'No workbuddy.db found. Specify --db <path> or --config-dir <path> explicitly.';
    if (!opts.quiet) process.stderr.write(msg + '\n');
    return 1;
  }

  const applyOne = (t) =>
    applySharing(t, {
      noBackup: opts.noBackup,
      keepBackups: opts.keepBackups,
      seedOriginalFrom: opts.seedOriginalFrom,
      mode: opts.command === 'ensure' ? 'ensure' : 'apply',
    });

  if (opts.command === 'watch') {
    const tick = async () => {
      for (const t of targets) {
        try {
          const res = await applySharing(t, {
            noBackup: opts.noBackup,
            keepBackups: opts.keepBackups,
            seedOriginalFrom: opts.seedOriginalFrom,
            mode: 'ensure',
          });
          if (res.changed && !opts.quiet) {
            process.stdout.write(`[${new Date().toISOString()}] ensured sharing on ${res.dbPath}\n`);
          }
        } catch (err) {
          process.stderr.write(`watch error on ${t.dbPath}: ${err.message}\n`);
        }
      }
    };
    await tick();
    await new Promise((resolve) => {
      const timer = setInterval(tick, Math.max(5, opts.interval) * 1000);
      const stop = () => {
        clearInterval(timer);
        resolve();
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  }

  const results = [];
  let exitCode = 0;
  for (const t of targets) {
    try {
      if (opts.command === 'status') {
        results.push(inspectDatabase(t.dbPath));
      } else if (opts.command === 'uninstall') {
        results.push(uninstallSharing(t));
      } else {
        results.push(await applyOne(t));
      }
    } catch (err) {
      results.push({ dbPath: t.dbPath, error: String(err.message || err) });
      exitCode = 1;
    }
  }

  if (!opts.quiet) {
    if (opts.json) {
      process.stdout.write(JSON.stringify(results.length === 1 ? results[0] : results, null, 2) + '\n');
    } else {
      for (const r of results) {
        if (r.error) {
          process.stdout.write(`ERROR ${r.dbPath}: ${r.error}\n`);
        } else if (opts.command === 'status') {
          process.stdout.write(
            `${r.dbPath}\n` +
              `  local active tasks: ${r.localActiveTotal} (shared ${r.localActiveShared}, account-bound ${r.localActiveOwned})\n` +
              `  cloud sessions (untouched): ${r.cloudTotal} | spaces table present (untouched): ${r.hasSpaces}\n` +
              `  triggers healthy: ${r.healthy} (canonical=${r.hasCanonical}, legacy=${r.hasLegacy})\n`
          );
        } else if (opts.command === 'uninstall') {
          process.stdout.write(
            `${r.dbPath}: triggers removed, restored ${r.restoredRows} original owner(s).` +
              (r.lastBackup ? ` Latest backup: ${r.lastBackup}` : '') + '\n'
          );
        } else {
          process.stdout.write(
            `${r.dbPath}: ${r.skippedBusy ? 'skipped (database busy)' : r.changed ? 'sharing ensured' : 'already healthy, no changes'}` +
              (r.backupPath ? `\n  backup: ${r.backupPath}` : '') +
              (r.after ? `\n  local active tasks: ${r.after.localActiveTotal} all shared` : '') +
              '\n'
          );
        }
      }
    }
  }
  return exitCode;
}

const isDirectRun =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  runCli()
    .then((code) => process.exit(code))
    .catch((err) => {
      process.stderr.write(String(err?.stack || err) + '\n');
      process.exit(1);
    });
}
