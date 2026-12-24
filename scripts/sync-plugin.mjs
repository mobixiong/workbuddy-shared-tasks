#!/usr/bin/env node
/**
 * Syncs canonical skill/scripts/hooks into the self-contained plugin package directory
 * (plugins/workbuddy-shared-tasks/) so marketplace installations get everything.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const PLUGIN_DIR = path.join(ROOT, 'plugins', 'workbuddy-shared-tasks');

const pairs = [
  ['SKILL.md', 'skills/workbuddy-shared-tasks/SKILL.md'],
  ['scripts/shared_tasks.mjs', 'scripts/shared_tasks.mjs'],
  ['hooks/hooks.json', 'hooks/hooks.json'],
];

const checkOnly = process.argv.includes('--check');
let drift = false;

for (const [srcRel, dstRel] of pairs) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(PLUGIN_DIR, dstRel);
  const content = fs.readFileSync(src, 'utf8');
  const current = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null;
  if (checkOnly) {
    if (current !== content) {
      console.error(`Out of sync: ${dstRel} (run npm run sync)`);
      drift = true;
    }
  } else {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content, 'utf8');
  }
}

if (drift) process.exit(1);
console.log(checkOnly ? 'Plugin bundle is in sync.' : 'Plugin bundle synced.');
