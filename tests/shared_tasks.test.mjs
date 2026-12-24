import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import {
  applySharing,
  uninstallSharing,
  inspectDatabase,
  LEGACY_TRIGGER_NAMES,
  TRIGGER_NAMES,
} from '../scripts/shared_tasks.mjs';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-shared-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function createDb(dir, { withTransport = false } = {}) {
  const dbPath = path.join(dir, 'workbuddy.db');
  const db = new DatabaseSync(dbPath);
  const transportCol = withTransport
    ? ", transport TEXT NOT NULL DEFAULT 'local', space_id TEXT"
    : '';
  db.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      cwd TEXT NOT NULL,
      user_id TEXT NOT NULL,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL DEFAULT 1,
      deleted_at INTEGER${transportCol}
    );
  `);
  if (withTransport) {
    db.exec(`
      CREATE TABLE spaces (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        deleted_at INTEGER NOT NULL DEFAULT -1
      );
      INSERT INTO spaces (id, user_id, device_id, name) VALUES
        ('sp1', 'uidA', 'dev1', 'Space A'),
        ('sp2', 'uidB', 'dev1', 'Space B');
    `);
  }
  db.close();
  return dbPath;
}

function seedLocal(dbPath, rows) {
  const db = new DatabaseSync(dbPath);
  try {
    const cols = columnNames(db);
    const stmt = cols.includes('transport')
      ? db.prepare('INSERT INTO sessions (id, cwd, user_id, status, transport, space_id) VALUES (?, ?, ?, ?, ?, ?)')
      : db.prepare('INSERT INTO sessions (id, cwd, user_id, status) VALUES (?, ?, ?, ?)');
    for (const [id, uid, transport = 'local'] of rows) {
      if (cols.includes('transport')) stmt.run(id, 'C:/proj', uid, 'active', transport, null);
      else stmt.run(id, 'C:/proj', uid, 'active');
    }
  } finally {
    db.close();
  }
}

function columnNames(db) {
  return db.prepare('PRAGMA table_info(sessions)').all().map((r) => r.name);
}

function queryAll(dbPath, sql, ...params) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(sql).all(...params).map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

test('old schema: shares all local rows, trigger catches future writes even with recursive_triggers ON, uninstall restores exact owners', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = createDb(dir, { withTransport: false });
  seedLocal(dbPath, [
    ['s1', 'uidA'],
    ['s2', 'uidB'],
    ['s3', ''],
  ]);

  const target = { dbPath, configDir: dir };
  const r1 = await applySharing(target);
  assert.equal(r1.changed, true);
  assert.equal(r1.updatedSessions, 2);
  assert.ok(r1.backupPath && fs.existsSync(r1.backupPath), 'backup DB must exist');
  assert.equal(r1.after.healthy, true);
  assert.deepEqual(
    queryAll(dbPath, 'SELECT id, user_id FROM sessions ORDER BY id').map((r) => r.user_id),
    ['', '', '']
  );

  // Verify pre-change backup preserves original owners
  const bakDb = new DatabaseSync(r1.backupPath, { readOnly: true });
  try {
    assert.deepEqual(
      bakDb.prepare('SELECT user_id FROM sessions ORDER BY id').all().map((r) => r.user_id),
      ['uidA', 'uidB', '']
    );
  } finally {
    bakDb.close();
  }

  // Trigger tests on an external connection with recursive_triggers ON
  const live = new DatabaseSync(dbPath);
  try {
    live.exec('PRAGMA recursive_triggers = ON;');
    live.prepare("INSERT INTO sessions (id, cwd, user_id) VALUES ('s4', '/x', 'uidC')").run();
    live.prepare("UPDATE sessions SET user_id = 'uidD' WHERE id = 's1'").run();
    // Soft-delete then touch user_id on deleted row too
    live.prepare("UPDATE sessions SET deleted_at = 123, user_id = 'uidE' WHERE id = 's2'").run();
  } finally {
    live.close();
  }
  const rows = queryAll(dbPath, 'SELECT user_id FROM sessions ORDER BY id');
  assert.ok(rows.every((r) => r.user_id === ''), 'all rows forced back to shared empty uid');

  // Idempotent ensure: no changes, no second backup directory
  const r2 = await applySharing(target, { mode: 'ensure' });
  assert.equal(r2.changed, false);
  assert.equal(r2.backupPath, null);

  // Simulate a legacy manual trigger existing, apply should clean it up
  const w = new DatabaseSync(dbPath);
  w.exec(`CREATE TRIGGER "${LEGACY_TRIGGER_NAMES[0]}" AFTER INSERT ON sessions BEGIN SELECT 1; END;`);
  w.close();
  const r3 = await applySharing(target);
  assert.equal(r3.after.hasLegacy, false);
  assert.equal(r3.after.hasCanonical, true);

  // Uninstall restores exact original owners (s1->uidA, s2->uidB, s3 stays '')
  const u = uninstallSharing(target);
  assert.equal(u.droppedTriggers, true);
  assert.equal(u.restoredRows, 2);
  assert.deepEqual(
    queryAll(dbPath, 'SELECT id, user_id FROM sessions WHERE id IN (\'s1\',\'s2\',\'s3\') ORDER BY id').map((r) => r.user_id),
    ['uidA', 'uidB', '']
  );
  const afterUn = inspectDatabase(dbPath);
  assert.equal(afterUn.triggers.length, 0);
  assert.equal(afterUn.hasCanonical, false);
});

test('5.12 schema: only local sessions are shared; cloud sessions and spaces are strictly untouched', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = createDb(dir, { withTransport: true });
  seedLocal(dbPath, [
    ['l1', 'uidA', 'local'],
    ['l2', 'uidB', 'local'],
    ['c1', 'cloudUserA', 'cloud'],
    ['c2', 'cloudUserB', 'cloud'],
  ]);

  const target = { dbPath, configDir: dir };
  const res = await applySharing(target);
  assert.equal(res.updatedSessions, 2);
  assert.equal(res.after.localActiveTotal, 2);
  assert.equal(res.after.cloudTotal, 2);

  const byId = Object.fromEntries(
    queryAll(dbPath, 'SELECT id, user_id FROM sessions').map((r) => [r.id, r.user_id])
  );
  assert.deepEqual(byId, {
    l1: '',
    l2: '',
    c1: 'cloudUserA',
    c2: 'cloudUserB',
  });

  // Triggers must not touch future cloud inserts or updates either
  const live = new DatabaseSync(dbPath);
  live.prepare("INSERT INTO sessions (id, cwd, user_id, transport) VALUES ('c3', '/c', 'cloudUserC', 'cloud')").run();
  live.prepare("UPDATE sessions SET user_id = 'cloudOwnerNew' WHERE id = 'c1'").run();
  live.close();

  const afterLive = Object.fromEntries(
    queryAll(dbPath, 'SELECT id, user_id FROM sessions ORDER BY id').map((r) => [r.id, r.user_id])
  );
  assert.equal(afterLive.c1, 'cloudOwnerNew');
  assert.equal(afterLive.c3, 'cloudUserC');
  assert.equal(afterLive.l1, '');

  // Spaces rows untouched
  const spaces = queryAll(dbPath, 'SELECT id, user_id FROM spaces ORDER BY id');
  assert.deepEqual(spaces, [
    { id: 'sp1', user_id: 'uidA' },
    { id: 'sp2', user_id: 'uidB' },
  ]);

  // Uninstall restores local owners, cloud unchanged
  uninstallSharing(target);
  const restored = Object.fromEntries(
    queryAll(dbPath, 'SELECT id, user_id FROM sessions WHERE id IN (\'l1\',\'l2\')').map((r) => [r.id, r.user_id])
  );
  assert.deepEqual(restored, { l1: 'uidA', l2: 'uidB' });
});

test('deleted and archived local sessions are also shared, and table-rebuild losing triggers is auto-healed by ensure', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = createDb(dir, { withTransport: true });
  seedLocal(dbPath, [
    ['a1', 'uidA'],
    ['a2', 'uidB'],
  ]);
  const w = new DatabaseSync(dbPath);
  w.prepare("UPDATE sessions SET deleted_at = 999 WHERE id = 'a2'").run();
  w.close();

  const target = { dbPath, configDir: dir };
  await applySharing(target);
  assert.equal(queryAll(dbPath, 'SELECT COUNT(*) AS n FROM sessions WHERE user_id <> \'\'')[0].n, 0);

  // Simulate app upgrade DROP TABLE + recreate (triggers lost, new rows written with uid)
  const m = new DatabaseSync(dbPath);
  m.exec(`
    ALTER TABLE sessions RENAME TO sessions_old;
    CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT NOT NULL, user_id TEXT NOT NULL, transport TEXT NOT NULL DEFAULT 'local', deleted_at INTEGER);
    INSERT INTO sessions (id, cwd, user_id) SELECT id, cwd, 'uidC' FROM sessions_old;
    DROP TABLE sessions_old;
  `);
  m.close();
  assert.equal(inspectDatabase(dbPath).healthy, false);

  const healed = await applySharing(target, { mode: 'ensure' });
  assert.equal(healed.changed, true);
  assert.equal(inspectDatabase(dbPath).healthy, true);
});

test('CLI: status --json, apply, uninstall via spawned node process and --db flag', async (t) => {
  const dir = makeTempDir(t);
  const dbPath = createDb(dir, { withTransport: true });
  seedLocal(dbPath, [
    ['x1', 'uidA'],
    ['x2', 'uidB'],
  ]);
  const cli = path.resolve('scripts/shared_tasks.mjs');

  const status1 = JSON.parse(
    execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'status', '--json', '--db', dbPath], { encoding: 'utf8' })
  );
  assert.equal(status1.localActiveOwned, 2);
  assert.equal(status1.healthy, false);

  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'apply', '--quiet', '--db', dbPath]);
  assert.equal(inspectDatabase(dbPath).healthy, true);

  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cli, 'uninstall', '--quiet', '--db', dbPath]);
  assert.equal(inspectDatabase(dbPath).healthy, false);
});
