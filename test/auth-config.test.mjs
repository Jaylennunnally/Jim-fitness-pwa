import assert from 'node:assert/strict';
import test from 'node:test';
import { friendlyAuthError } from '../src/data/authErrors.js';
import { resolveSupabasePublicConfig, usablePublishableKey } from '../src/data/supabaseConfig.js';

test('the built-in project URL is used and a placeholder key is ignored', () => {
  const config = resolveSupabasePublicConfig({
    storedUrl: 'https://example.supabase.co/rest/v1/',
    storedKey: 'sb_publishable_fromphone',
    envKey: 'sb_publishable_fromenv'
  });
  assert.equal(config.url, 'https://qrvreqperijwgxvltaoz.supabase.co');
  assert.equal(config.anonKey, 'sb_publishable_fromenv');
  assert.equal(usablePublishableKey('sb_publishable_UNSET'), '');
  assert.equal(usablePublishableKey('your-publishable-or-anon-key'), '');
});

test('a key saved on the phone is used when no other key is set', () => {
  const config = resolveSupabasePublicConfig({ storedKey: 'sb_publishable_fromphone', envKey: '' });
  assert.equal(config.anonKey, 'sb_publishable_fromphone');
});

test('auth errors stay friendly and do not echo a key', () => {
  const key = 'sb_publishable_fromphone';
  assert.equal(friendlyAuthError({ message: 'Invalid login credentials', code: 'invalid_credentials' }), 'That email and password don’t match.');
  assert.equal(friendlyAuthError({ message: 'Email not confirmed' }), 'Confirm your email first, then sign in. The link is in your inbox.');
  assert.match(friendlyAuthError({ message: 'User already registered' }), /Sign in instead/);
  assert.match(friendlyAuthError({ code: 'over_request_rate_limit', message: 'rate limit' }), /Wait a minute/);
  assert.equal(friendlyAuthError({ message: 'Email not confirmed ' + key }).includes(key), false);
});
