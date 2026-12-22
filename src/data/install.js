// Runs in the browser before the app finishes booting.
// The sheet client stays in app.js. This file loads Supabase unless the
// address is the unexposed ?backend=sheet escape.
import { resolveDataBackend } from './backend.js';

function pageBackend() {
  try {
    const q = new URLSearchParams(location.search).get('backend');
    if (q === 'sheet' || q === 'supabase') return q;
  } catch {
    return '';
  }
  return '';
}

function storedFlag() {
  const query = pageBackend();
  try {
    let stored = localStorage.getItem('jim_data_backend');
    if (query !== 'sheet' && stored === 'sheet') {
      localStorage.setItem('jim_data_backend', 'supabase');
      stored = 'supabase';
    }
    if (query === 'sheet') return 'sheet';
    return stored;
  } catch {
    return query === 'sheet' ? 'sheet' : null;
  }
}

function viteFlag(name) {
  try {
    const env = import.meta.env;
    return env && env[name];
  } catch {
    return undefined;
  }
}

const query = pageBackend();
const viteBackend = String(viteFlag('VITE_DATA_BACKEND') || '').toLowerCase();
const backend = resolveDataBackend({
  stored: storedFlag(),
  vite: query === 'sheet' ? 'sheet' : (viteBackend === 'sheet' ? '' : viteBackend)
});
window.JIM_DATA_BACKEND = backend;

async function install() {
  if (backend !== 'supabase') return;
  const useSource = Boolean(viteFlag('DEV'));
  const mod = await import(useSource ? './browser-entry.js' : './jim-data.js');
  window.jimSupabase = {
    signIn: mod.signIn,
    signUp: mod.signUp,
    resetPassword: mod.resetPassword,
    updatePassword: mod.updatePassword,
    signOut: mod.signOut,
    deleteAccount: mod.deleteAccount,
    hasSession: mod.hasSession,
    userId: mod.userId,
    searchFoods: mod.searchFoods
  };
  window.jimSupabaseApi = (extra, _conn, signal) => mod.query(extra, { signal });
}

install().catch(err => {
  window.JIM_DATA_ERROR = err;
}).finally(() => {
  if (typeof window.JIM_DATA_RESOLVE === 'function') window.JIM_DATA_RESOLVE();
});
