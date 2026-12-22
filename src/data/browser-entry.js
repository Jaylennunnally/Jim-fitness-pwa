// Browser entry. Bundled to src/data/jim-data.js for the static site.
// The secret key is refused here. The phone only gets the publishable / anon key.
import { friendlyAuthError } from './authErrors.js';
import { scrub } from './keys.js';
import { createRepository } from './repository.js';
import { AUTH_REDIRECT_URL, resolveSupabasePublicConfig } from './supabaseConfig.js';
import { createSupabaseClient } from './supabaseClient.js';

let client = null;
let watching = false;

function vite(name) {
  try {
    const env = import.meta.env;
    return env && env[name] ? String(env[name]) : '';
  } catch {
    return '';
  }
}

export function readConfig() {
  let storedUrl = '';
  let storedKey = '';
  try {
    storedUrl = localStorage.getItem('jim_supabase_url') || '';
    storedKey = localStorage.getItem('jim_supabase_anon_key') || '';
  } catch {
    storedUrl = '';
    storedKey = '';
  }
  return resolveSupabasePublicConfig({
    storedUrl,
    storedKey,
    envUrl: vite('VITE_SUPABASE_URL'),
    envKey: vite('VITE_SUPABASE_PUBLISHABLE_KEY') || vite('VITE_SUPABASE_ANON_KEY')
  });
}

function missingKeyError() {
  return new Error('This phone doesn’t have the Supabase key yet. Update the app, or open it on a phone that already connected.');
}

function getClient() {
  if (client) return client;
  const config = readConfig();
  if (!config.url || !config.anonKey) return null;
  client = createSupabaseClient(config.url, config.anonKey, { role: 'browser' });
  watchAuth(client);
  return client;
}

function watchAuth(current) {
  if (!current || watching) return;
  watching = true;
  current.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') window.JIM_PASSWORD_RECOVERY = true;
  });
}

function remember(email) {
  const config = readConfig();
  if (!config.url || !config.anonKey) throw missingKeyError();
  try {
    localStorage.setItem('jim_supabase_url', config.url);
    localStorage.setItem('jim_supabase_anon_key', config.anonKey);
    if (email) localStorage.setItem('jim_supabase_email', String(email).trim());
  } catch {
    // Private mode can block storage. The client below still uses the values.
  }
  client = createSupabaseClient(config.url, config.anonKey, { role: 'browser' });
  watchAuth(client);
  return { client, config };
}

function authError(error, config) {
  return new Error(scrub(friendlyAuthError(error), [config && config.anonKey]));
}

export async function signIn({ email, password } = {}) {
  const { client: current, config } = remember(email);
  const { data, error } = await current.auth.signInWithPassword({
    email: String(email || '').trim(),
    password: String(password || '')
  });
  if (error) throw authError(error, config);
  return data.session;
}

export async function signUp({ email, password } = {}) {
  const { client: current, config } = remember(email);
  const { data, error } = await current.auth.signUp({
    email: String(email || '').trim(),
    password: String(password || ''),
    options: { emailRedirectTo: AUTH_REDIRECT_URL }
  });
  if (error) throw authError(error, config);
  if (data && data.session) return data.session;
  return { needsConfirmation: true, user: data && data.user || null };
}

export async function resetPassword(email) {
  const { client: current, config } = remember(email);
  const { error } = await current.auth.resetPasswordForEmail(String(email || '').trim(), {
    redirectTo: AUTH_REDIRECT_URL
  });
  if (error) throw authError(error, config);
}

export async function updatePassword(password) {
  const current = getClient();
  const config = readConfig();
  if (!current) throw missingKeyError();
  const { error } = await current.auth.updateUser({ password: String(password || '') });
  if (error) throw authError(error, config);
}

export async function signOut() {
  if (!client) getClient();
  if (client) await client.auth.signOut();
  client = null;
  watching = false;
}

export async function deleteAccount() {
  const current = getClient();
  if (!current) throw missingKeyError();
  const { error } = await current.rpc('delete_own_account');
  if (error) {
    const message = /function|schema cache|could not find|delete_own_account/i.test(error.message || '')
      ? 'Run migration 0005 in the Supabase SQL editor, then try again.'
      : error.message;
    throw new Error(scrub(message, [readConfig().anonKey]));
  }
  await signOut();
}

export async function userId() {
  const current = getClient();
  if (!current) return '';
  const { data, error } = await current.auth.getSession();
  if (error || !data.session || !data.session.user) return '';
  return data.session.user.id;
}

export async function hasSession() {
  const current = getClient();
  if (!current) return false;
  const { data, error } = await current.auth.getSession();
  if (error) return false;
  return !!(data.session && data.session.user);
}

export async function query(extra) {
  const current = getClient();
  if (!current) throw missingKeyError();
  const repo = createRepository(current);
  if (extra && typeof extra === 'object') return repo.mutate(extra);
  return repo.handle(extra);
}

export async function searchFoods(queryText, history) {
  const current = getClient();
  if (!current) throw missingKeyError();
  const { data, error } = await current.functions.invoke('food-search', {
    body: {
      query: String(queryText || '').slice(0, 80),
      history: Array.isArray(history) ? history.slice(0, 40) : []
    }
  });
  if (error) {
    let message = error.message || 'Food search failed';
    try {
      if (error.context && typeof error.context.json === 'function') {
        const body = await error.context.json();
        if (body && body.error) message = String(body.error);
      }
    } catch {
      // Keep the client message. It does not include API keys.
    }
    throw new Error(scrub(message, [readConfig().anonKey]));
  }
  if (!data || data.error) throw new Error((data && data.error) || 'Food search failed');
  return data;
}
