import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { resolveDataBackend } from '../src/data/backend.js';
import { assertBrowserKey, assertSecretKey, jwtPayload, keyKind, scrub } from '../src/data/keys.js';
import { validSupabaseUrl } from '../src/data/supabaseClient.js';

function jwt(role) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ role, ref: 'test' })).toString('base64url');
  return header + '.' + body + '.sig';
}

test('the data backend defaults to Supabase', () => {
  assert.equal(resolveDataBackend({}), 'supabase');
  assert.equal(resolveDataBackend({ vite: '', stored: '' }), 'supabase');
  assert.equal(resolveDataBackend({ vite: 'nope' }), 'supabase');
  assert.equal(resolveDataBackend({ vite: 'sheet' }), 'sheet');
});

test('a stored phone choice wins over the env flag', () => {
  assert.equal(resolveDataBackend({ vite: 'supabase', stored: 'sheet' }), 'sheet');
  assert.equal(resolveDataBackend({ vite: 'sheet', stored: 'supabase' }), 'supabase');
  assert.equal(resolveDataBackend({ vite: 'supabase' }), 'supabase');
});

test('browser keys and secret keys stay on their own sides', () => {
  const anon = jwt('anon');
  const secret = jwt('service_role');
  assert.equal(jwtPayload(anon).role, 'anon');
  assert.equal(keyKind('sb_publishable_example'), 'publishable');
  assert.equal(keyKind('sb_secret_example'), 'secret');
  assert.equal(keyKind('your-publishable-or-anon-key'), 'placeholder');
  assert.equal(assertBrowserKey(anon), 'anon');
  assert.equal(assertBrowserKey('sb_publishable_example'), 'publishable');
  assert.throws(() => assertBrowserKey(secret), /secret key/);
  assert.throws(() => assertSecretKey(anon), /public key/);
  assert.equal(assertSecretKey(secret), 'service_role');
  const failure = () => assertBrowserKey(secret);
  assert.throws(failure, err => !err.message.includes(secret) && !err.message.includes('service_role key value'));
  assert.equal(scrub('failed ' + secret + ' ' + anon, [secret, anon]).includes(secret), false);
});

test('project URLs are https, plus localhost for the CLI', () => {
  assert.equal(validSupabaseUrl('https://abcdefgh.supabase.co'), true);
  assert.equal(validSupabaseUrl('https://abcdefgh.supabase.co/'), true);
  assert.equal(validSupabaseUrl('http://localhost:54321'), true);
  assert.equal(validSupabaseUrl('http://example.com'), false);
  assert.equal(validSupabaseUrl('not a url'), false);
});

test('the published app still contains the sheet client and the demo guard', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(app, /Demo mode does not contact a sheet/);
  assert.match(app, /script\.google\.com/);
  assert.match(app, /jimBackend\(\)==='supabase'/);
  assert.match(app, /jim_data:supabase:/);
  assert.match(app, /account-changed/);
  assert.match(html, /id="sheetConnect" hidden/);
  assert.match(html, /id="supaConnect"/);
  assert.match(html, /id="backendSeg" hidden/);
  assert.match(html, /id="pickSheet" aria-pressed="true">Google Sheet/);
  assert.match(html, /id="pickSupabase" aria-pressed="false">Supabase/);
  assert.match(html, /id="authForm"/);
  assert.match(html, /id="sEmail"/);
  assert.match(html, /id="signOut">Sign out/);
  assert.match(html, /src="src\/data\/install\.js"/);
  assert.doesNotMatch(html, /removeItem/);
  assert.doesNotMatch(html, /Open this app with <code>\?backend=sheet<\/code>/);
  assert.doesNotMatch(html, /id="sSupaUrl"|id="sSupaKey"/);
});

test('the connect screen can switch backends without an address bar', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(app, /function chooseBackend\(next\)/);
  assert.match(app, /LS\.setItem\('jim_data_backend',next\)/);
  assert.match(app, /url\.searchParams\.set\('backend',next\)/);
  assert.match(app, /location\.reload\(\)/);
  assert.match(app, /if\(q==='supabase'\|\|q==='sheet'\)LS\.setItem\('jim_data_backend',q\)/);
  assert.match(app, /if\(q==='sheet'\)return/);
  assert.match(app, /LS\.setItem\('jim_data_backend','supabase'\)/);
  assert.match(app, /return window\.JIM_DATA_BACKEND;return 'supabase'\}/);
  assert.match(app, /if\(DEMO\)return 'sheet'/);
  assert.match(app, /function submitAuth\(\)/);
  assert.match(app, /signInWithPassword|api\.signIn\(/);
  assert.match(app, /api\.signUp\(/);
  assert.match(app, /api\.resetPassword\(/);
  assert.match(app, /id="signOut"|\$\('signOut'\)/);
  const choose = app.slice(app.indexOf('function chooseBackend'), app.indexOf('function supabaseApi'));
  assert.doesNotMatch(choose, /removeItem\('jim_url'\)|removeItem\('jim_key'\)/);
  const migrate = app.slice(app.indexOf('function migrateOffSheet'), app.indexOf('function persistBackendFlag'));
  assert.doesNotMatch(migrate, /removeItem\('jim_url'\)|removeItem\('jim_key'\)|removeItem\('jim_data'\)/);
});
