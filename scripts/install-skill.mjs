#!/usr/bin/env node
/**
 * Installs or uninstalls the standalone WorkBuddy Skill bundle for workbuddy-shared-tasks.
 *
 * Copies SKILL.md + scripts/shared_tasks.mjs into:
 *   ~/.workbuddy-ai/skills/workbuddy-shared-tasks   (WorkBuddy AI)
 *   ~/.workbuddy/skills/workbuddy-shared-tasks      (WorkBuddy CN, when ~/.workbuddy exists)
 *
 * Usage:
 *   node scripts/install-skill.mjs [--apply] [--target-dir <skillsRoot>]... [--uninstall]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySharing } from './shared_tasks.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const SKILL_NAME = 'workbuddy-shared-tasks';

function parse(argv) {
  const o = { apply: false, uninstall: false, targetDirs: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') o.apply = true;
    else if (a === '--uninstall') o.uninstall = true;
    else if (a === '--target-dir') o.targetDirs.push(path.resolve(argv[++i]));
    else throw new Error(`Unknown argument: ${a}`);
  }
  return o;
}

async function main() {
  const o = parse(process.argv.slice(2));
  let roots = o.targetDirs;
  if (roots.length === 0) {
    const home = os.homedir();
    roots = [path.join(home, '.workbuddy-ai', 'skills')];
    if (fs.existsSync(path.join(home, '.workbuddy'))) {
      roots.push(path.join(home, '.workbuddy', 'skills'));
    }
  }

  for (const skillsRoot of roots) {
    const dest = path.join(skillsRoot, SKILL_NAME);
    if (o.uninstall) {
      fs.rmSync(dest, { recursive: true, force: true });
      console.log(`Removed skill: ${dest}`);
      continue;
    }
    fs.mkdirSync(path.join(dest, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, 'SKILL.md'), path.join(dest, 'SKILL.md'));
    fs.copyFileSync(
      path.join(REPO_ROOT, 'scripts', 'shared_tasks.mjs'),
      path.join(dest, 'scripts', 'shared_tasks.mjs')
    );
    console.log(`Installed skill: ${dest}`);
    if (o.apply) {
      const configDir = path.dirname(path.resolve(skillsRoot));
      const dbPath = path.join(configDir, 'workbuddy.db');
      if (!fs.existsSync(dbPath)) {
        console.log(`Skipped apply: workbuddy.db not found at ${dbPath}`);
        continue;
      }
      const res = await applySharing({ configDir, dbPath });
      console.log(`Sharing apply on ${res.dbPath}: changed=${res.changed}, backup=${res.backupPath || 'none'}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
