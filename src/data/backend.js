// DATA_BACKEND / VITE_DATA_BACKEND.
// Supabase is the default. A saved sheet value still selects the Google Sheet
// when this function is asked directly. The phone rewrites a saved sheet
// choice to Supabase before it asks, unless the address is ?backend=sheet.

export function resolveDataBackend({ vite, stored } = {}) {
  const fromPhone = String(stored || '').trim().toLowerCase();
  if (fromPhone === 'supabase' || fromPhone === 'sheet') return fromPhone;
  const fromEnv = String(vite || '').trim().toLowerCase();
  if (fromEnv === 'sheet') return 'sheet';
  return 'supabase';
}
