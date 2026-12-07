#!/usr/bin/env node
// Writes the publishable key into the quoted placeholder in the app files.
// Reads VITE_SUPABASE_PUBLISHABLE_KEY or VITE_SUPABASE_ANON_KEY from the
// environment or from .env.local. Never prints the key. Refuses a secret key.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyKind } from '../src/data/keys.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SLOT = 'sb_publishable_UNSET';
const targets = [
  'src/data/supabaseConfig.js',
  'src/data/jim-data.js'
];

loadEnvFile(join(root, '.env.local'));
loadEnvFile(join(root, '.env'));

const key = String(process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
const kind = keyKind(key);
if (!key || kind === 'placeholder') {
  console.error('Set VITE_SUPABASE_PUBLISHABLE_KEY in .env.local to the publishable key (sb_publishable_…).');
  process.exit(1);
}
if (kind === 'secret' || kind === 'service_role') {
  console.error('Refusing to stamp a secret key. Use the publishable key.');
  process.exit(1);
}
if (kind !== 'publishable' && kind !== 'anon') {
  console.error('That value does not look like a Supabase publishable or anon key.');
  process.exit(1);
}
if (key.endsWith('_UNSET')) {
  console.error('That value is the empty placeholder.');
  process.exit(1);
}

const destRoot = resolve(process.argv[2] || root);
let stamped = 0;
for (const rel of targets) {
  const file = join(destRoot, rel);
  if (!existsSync(file)) continue;
  const before = readFileSync(file, 'utf8');
  const markerSingle = `'${SLOT}'`;
  const markerDouble = `"${SLOT}"`;
  if (!before.includes(markerSingle) && !before.includes(markerDouble)) continue;
  const quote = before.includes(markerSingle) ? "'" : '"';
  const after = before.split(`${quote}${SLOT}${quote}`).join(`${quote}${key}${quote}`);
  if (after === before) continue;
  writeFileSync(file, after);
  stamped += 1;
}
if (!stamped) {
  console.error(`No ${SLOT} placeholder found under ${destRoot}.`);
  process.exit(1);
}
console.log(`Stamped the publishable key into ${stamped} file${stamped === 1 ? '' : 's'}.`);

function loadEnvFile(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!match || process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[match[1]] = value;
  }
}
