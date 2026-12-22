import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const privacy = readFileSync(new URL('../privacy.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const sql = readFileSync(new URL('../supabase/migrations/0005_jim_logging_and_account.sql', import.meta.url), 'utf8');
const entry = readFileSync(new URL('../src/data/browser-entry.js', import.meta.url), 'utf8');

test('sign-in and Profile link to the privacy policy', () => {
  assert.match(html, /href="privacy.html">Privacy policy/);
  assert.match(html, /id="privacyLink" href="privacy.html"/);
  assert.match(privacy, /Supabase Auth/);
  assert.match(privacy, /does not sell personal data/);
  assert.match(privacy, /Delete account/);
  assert.match(privacy, /workout and nutrition data/);
});

test('Delete account is a two-step confirmation on Profile', () => {
  assert.match(html, /id="deleteAccount"/);
  assert.match(html, /id="deleteAccountConfirm"/);
  assert.match(html, /Delete forever/);
  assert.match(app, /deleteArmed/);
  assert.match(app, /deleteAccount/);
  assert.match(entry, /rpc\('delete_own_account'\)/);
  assert.match(sql, /security definer/);
  assert.match(sql, /delete from auth.users where id = me/);
  assert.doesNotMatch(sql, /sb_secret_/);
  assert.doesNotMatch(entry, /service_role/);
});
