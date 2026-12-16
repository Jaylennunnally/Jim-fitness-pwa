// Public Supabase project settings for the phone.
// The publishable key is safe to ship in the app. Never put a secret key,
// service_role key, or database password in this file.

export const SUPABASE_URL = 'https://qrvreqperijwgxvltaoz.supabase.co';

// Placeholder until a real sb_publishable_… key is stamped in.
// scripts/stamp-publishable-key.mjs replaces this quoted literal only.
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_UNSET';

// Password-reset and confirmation links open the public site. Mail cannot
// finish a session inside the Capacitor webview, which does not share storage
// with Safari. The free plan's built-in email is enough. No custom SMTP.
export const AUTH_REDIRECT_URL = 'https://jaylennunnally.github.io/Jim-fitness-pwa/';

export function cleanSupabaseUrl(url) {
  return String(url || '').trim().replace(/\/rest\/v1\/?$/i, '').replace(/\/$/, '');
}

export function usablePublishableKey(key) {
  const value = String(key || '').trim();
  if (!value || /your-|YOUR_|CHANGE-ME|placeholder/i.test(value)) return '';
  if (value.endsWith('_UNSET')) return '';
  return value;
}

// Built-in key, then a build-time VITE_ value, then the key already saved on the phone.
export function resolveSupabasePublicConfig({ storedUrl = '', storedKey = '', envUrl = '', envKey = '' } = {}) {
  const url = cleanSupabaseUrl(SUPABASE_URL || storedUrl || envUrl);
  const anonKey = usablePublishableKey(SUPABASE_PUBLISHABLE_KEY)
    || usablePublishableKey(envKey)
    || usablePublishableKey(storedKey);
  return { url, anonKey };
}
