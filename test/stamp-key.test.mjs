import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));

function run(dir, key) {
  return spawnSync(process.execPath, ['scripts/stamp-publishable-key.mjs', dir], {
    cwd: repo,
    env: { ...process.env, VITE_SUPABASE_PUBLISHABLE_KEY: key, VITE_SUPABASE_ANON_KEY: '' },
    encoding: 'utf8'
  });
}

test('the stamp script writes a publishable key and does not print it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jim-stamp-'));
  mkdirSync(join(dir, 'src/data'), { recursive: true });
  const file = join(dir, 'src/data/supabaseConfig.js');
  writeFileSync(file, "export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UNSET';\nconst marker = '_UNSET';\n");
  const key = 'sb_publishable_examplekey';
  const result = run(dir, key);
  assert.equal(result.status, 0, result.stderr);
  assert.equal((result.stdout + result.stderr).includes(key), false);
  const text = readFileSync(file, 'utf8');
  assert.match(text, /sb_publishable_examplekey/);
  assert.match(text, /const marker = '_UNSET'/);
});

test('the stamp script refuses a secret key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jim-stamp-'));
  const result = run(dir, 'sb_secret_example');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /secret key/);
  assert.equal(result.stderr.includes('sb_secret_example'), false);
});
