// Server-side lookups. The browser never imports this file.
// USDA and fatsecret keys are arguments from the edge function's environment.
// A missing key skips that source. Nothing here is a paid API.

import {
  normalizeFatSecret,
  normalizeOpenFoodFacts,
  normalizeUsda,
  rankAndDedupe
} from '../../../src/data/foodSearch.js';

export const FOOD_SEARCH_UA = 'JIM-Fitness/1.0 (personal food log; +https://github.com/Jaylennunnally/Jim-fitness-pwa)';

function publicError(error) {
  let text = String((error && error.message) || 'failed');
  text = text.replace(/api_key=[^&\s]+/gi, 'api_key=***');
  text = text.replace(/client_secret=[^&\s]+/gi, 'client_secret=***');
  text = text.replace(/bearer\s+[a-z0-9._~+/-]+=*/gi, 'bearer ***');
  if (text.length > 160) text = text.slice(0, 160);
  return text;
}

async function readJson(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function searchOpenFoodFacts(query, fetchImpl = fetch) {
  const url = 'https://world.openfoodfacts.org/cgi/search.pl?search_terms='
    + encodeURIComponent(query)
    + '&search_simple=1&action=process&json=1&page_size=12&fields=product_name,brands,code,nutriments,serving_size,serving_quantity,completeness,states_tags,url';
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': FOOD_SEARCH_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Open Food Facts returned ' + response.status);
  const body = await readJson(response);
  const products = (body && body.products) || [];
  return products.map(normalizeOpenFoodFacts).filter(Boolean);
}

export async function searchUsda(query, apiKey, fetchImpl = fetch) {
  const url = 'https://api.nal.usda.gov/fdc/v1/foods/search?query='
    + encodeURIComponent(query)
    + '&pageSize=12&api_key=' + encodeURIComponent(apiKey);
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': FOOD_SEARCH_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000)
  });
  if (response.status === 401 || response.status === 403) throw new Error('USDA declined the key');
  if (!response.ok) throw new Error('USDA returned ' + response.status);
  const body = await readJson(response);
  return ((body && body.foods) || []).map(normalizeUsda).filter(Boolean);
}

async function fatSecretToken(clientId, clientSecret, fetchImpl, cache) {
  const now = Date.now();
  if (cache && cache.value && cache.expires > now + 30000) return cache.value;
  const basic = btoa(clientId + ':' + clientSecret);
  const response = await fetchImpl('https://oauth.fatsecret.com/connect/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + basic,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': FOOD_SEARCH_UA
    },
    body: 'grant_type=client_credentials&scope=basic',
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('fatsecret declined the client credentials');
  const body = await readJson(response);
  const token = body && body.access_token;
  if (!token) throw new Error('fatsecret did not return a token');
  if (cache) {
    cache.value = token;
    cache.expires = now + (Number(body.expires_in) || 3600) * 1000;
  }
  return token;
}

export async function searchFatSecret(query, clientId, clientSecret, fetchImpl = fetch, cache = null) {
  const token = await fatSecretToken(clientId, clientSecret, fetchImpl, cache);
  const url = 'https://platform.fatsecret.com/rest/foods/search/v2?search_expression='
    + encodeURIComponent(query)
    + '&max_results=12&format=json&region=US';
  const response = await fetchImpl(url, {
    headers: {
      Authorization: 'Bearer ' + token,
      'User-Agent': FOOD_SEARCH_UA,
      Accept: 'application/json'
    },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('fatsecret returned ' + response.status);
  const body = await readJson(response);
  const food = body && body.foods_search && body.foods_search.results && body.foods_search.results.food;
  const list = !food ? [] : (Array.isArray(food) ? food : [food]);
  return list.map(normalizeFatSecret).filter(Boolean);
}

export function sourcePlan(env) {
  const config = env || {};
  return {
    openfoodfacts: 'ok',
    usda: config.USDA_API_KEY ? 'ok' : 'skipped',
    fatsecret: config.FATSECRET_CLIENT_ID && config.FATSECRET_CLIENT_SECRET ? 'ok' : 'skipped'
  };
}

export async function collectFoodSearch({ query, history, env, fetchImpl = fetch, tokenCache = null }) {
  const sources = sourcePlan(env);
  const jobs = [
    searchOpenFoodFacts(query, fetchImpl).then(hits => ({ source: 'openfoodfacts', hits })).catch(error => {
      sources.openfoodfacts = 'error';
      return { source: 'openfoodfacts', hits: [], error: publicError(error) };
    })
  ];
  if (sources.usda === 'ok') {
    jobs.push(searchUsda(query, env.USDA_API_KEY, fetchImpl).then(hits => ({ source: 'usda', hits })).catch(error => {
      sources.usda = 'error';
      return { source: 'usda', hits: [], error: publicError(error) };
    }));
  }
  if (sources.fatsecret === 'ok') {
    jobs.push(searchFatSecret(query, env.FATSECRET_CLIENT_ID, env.FATSECRET_CLIENT_SECRET, fetchImpl, tokenCache).then(hits => ({ source: 'fatsecret', hits })).catch(error => {
      sources.fatsecret = 'error';
      return { source: 'fatsecret', hits: [], error: publicError(error) };
    }));
  }
  const parts = await Promise.all(jobs);
  const errors = {};
  const hits = [];
  for (const part of parts) {
    hits.push(...(part.hits || []));
    if (part.error) errors[part.source] = part.error;
  }
  const results = rankAndDedupe(hits, query, history).slice(0, 25);
  return {
    results,
    sources,
    errors,
    attribution: {
      fatsecret: results.some(hit => hit.source === 'fatsecret'),
      openfoodfacts: results.some(hit => hit.source === 'openfoodfacts')
    }
  };
}
