// Authenticated food search. Deploy with the Supabase CLI from the repo root
// so this file keeps its import of providers.js and src/data/foodSearch.js.
// USDA_API_KEY, FATSECRET_CLIENT_ID, and FATSECRET_CLIENT_SECRET are Supabase
// secrets. They are not in this file. A missing secret skips that source.
// Open Food Facts needs no key. Only the free Basic fatsecret scope is used.

import { collectFoodSearch } from './providers.js';

const tokenCache = { value: '', expires: 0 };
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
  'content-type': 'application/json; charset=utf-8'
};

function json(body, status) {
  return new Response(JSON.stringify(body), { status: status || 200, headers: cors });
}

async function requireUser(req) {
  const header = req.headers.get('Authorization') || '';
  const token = header.slice(0, 7).toLowerCase() === 'bearer ' ? header.slice(7).trim() : '';
  if (!token || token.split('.').length < 3) return { error: 'Sign in required', status: 401 };
  const url = String(Deno.env.get('SUPABASE_URL') || '').replace(/\/$/, '');
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!url || !anon) return { error: 'Food search is not configured on this project', status: 500 };
  const response = await fetch(url + '/auth/v1/user', {
    headers: { Authorization: 'Bearer ' + token, apikey: anon }
  });
  if (!response.ok) return { error: 'Sign in required', status: 401 };
  const body = await response.json();
  if (!body || !body.id) return { error: 'Sign in required', status: 401 };
  return { user: { id: body.id } };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const auth = await requireUser(req);
  if (auth.error) return json({ error: auth.error }, auth.status);
  let payload = null;
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Type a food name first' }, 400);
  }
  const query = String((payload && payload.query) || '').trim();
  if (query.length < 1 || query.length > 80) return json({ error: 'Type a food name first' }, 400);
  const history = Array.isArray(payload && payload.history) ? payload.history.slice(0, 40).map(item => ({
    name: String((item && item.name) || '').slice(0, 200),
    brand: String((item && item.brand) || '').slice(0, 200)
  })) : [];
  try {
    const result = await collectFoodSearch({
      query,
      history,
      tokenCache,
      env: {
        USDA_API_KEY: Deno.env.get('USDA_API_KEY') || '',
        FATSECRET_CLIENT_ID: Deno.env.get('FATSECRET_CLIENT_ID') || '',
        FATSECRET_CLIENT_SECRET: Deno.env.get('FATSECRET_CLIENT_SECRET') || ''
      }
    });
    return json(result);
  } catch {
    return json({ error: 'Food search failed' }, 500);
  }
});
