import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  canonicalName,
  duplicateGroups,
  filterFoods,
  needsFatSecretAttribution,
  normalizeFatSecret,
  normalizeOpenFoodFacts,
  normalizeUsda,
  rankAndDedupe,
  recentFoods,
  scoreHit
} from '../src/data/foodSearch.js';
import { collectFoodSearch, searchOpenFoodFacts, sourcePlan } from '../supabase/functions/food-search/providers.js';

const offServing = {
  product_name: 'Oikos Pro Shake',
  brands: 'Oikos, Danone',
  code: '123',
  serving_size: '1 bottle',
  serving_quantity: 207,
  nutriments: { 'energy-kcal_serving': 140, proteins_serving: 25, carbohydrates_serving: 5, fat_serving: 2 },
  states_tags: ['en:nutrition-facts-completed', 'en:checked'],
  completeness: 0.95,
  url: 'https://world.openfoodfacts.org/product/123'
};

const offPer100 = {
  product_name: 'Rolled oats',
  brands: 'Bulk',
  code: '456',
  nutriments: { 'energy-kcal_100g': 379, proteins_100g: 13, carbohydrates_100g: 67, fat_100g: 7 }
};

test('Open Food Facts normalizes a serving, and 100 g when the label has no serving', () => {
  const hit = normalizeOpenFoodFacts(offServing);
  assert.equal(hit.name, 'Oikos Pro Shake');
  assert.equal(hit.brand, 'Oikos');
  assert.equal(hit.calories, 140);
  assert.equal(hit.protein, 25);
  assert.equal(hit.serving, '1 bottle');
  assert.equal(hit.grams, 207);
  assert.equal(hit.source, 'openfoodfacts');
  assert.equal(hit.sourceId, '123');
  assert.equal(hit.verified, true);
  const oats = normalizeOpenFoodFacts(offPer100);
  assert.equal(oats.serving, '100 g');
  assert.equal(oats.grams, 100);
  assert.equal(oats.calories, 379);
  assert.equal(oats.verified, false);
  assert.equal(normalizeOpenFoodFacts({ brands: 'Nope' }), null);
});

test('USDA branded food is per serving and Foundation food is verified per 100 g', () => {
  const branded = normalizeUsda({
    fdcId: 99,
    description: 'OIKOS PRO SHAKE',
    dataType: 'Branded',
    brandOwner: 'DANONE',
    brandName: 'Oikos',
    servingSize: 207,
    servingSizeUnit: 'ml',
    householdServingFullText: '1 BOTTLE',
    foodNutrients: [
      { nutrientId: 1008, value: 140, unitName: 'KCAL' },
      { nutrientId: 1003, value: 25 },
      { nutrientId: 1005, value: 5 },
      { nutrientId: 1004, value: 2 }
    ]
  });
  assert.equal(branded.calories, 140);
  assert.equal(branded.serving, '1 BOTTLE');
  assert.equal(branded.verified, false);
  assert.equal(branded.source, 'usda');
  assert.equal(branded.sourceId, '99');
  const foundation = normalizeUsda({
    fdcId: 7,
    description: 'Egg, whole, raw',
    dataType: 'Foundation',
    foodNutrients: [
      { nutrientNumber: '268', value: 598 },
      { nutrientId: 1003, value: 12.6 },
      { nutrientId: 1005, value: 0.7 },
      { nutrientId: 1004, value: 9.5 }
    ]
  });
  assert.equal(foundation.verified, true);
  assert.equal(foundation.serving, '100 g');
  assert.equal(foundation.grams, 100);
  assert.ok(Math.abs(foundation.calories - 143) < 1);
  const legacy = normalizeUsda({
    fdcId: 8,
    description: 'Chicken, breast, raw',
    dataType: 'SR Legacy',
    foodNutrients: [{ nutrientId: 1008, value: 120 }, { nutrientId: 1003, value: 22 }, { nutrientId: 1005, value: 0 }, { nutrientId: 1004, value: 2.6 }]
  });
  assert.equal(legacy.verified, true);
});

test('fatsecret accepts one serving object or a list and keeps the default first', () => {
  const single = normalizeFatSecret({
    food_id: '55',
    food_name: 'Egg',
    food_type: 'Generic',
    food_url: 'https://foods.fatsecret.com/calories-nutrition/egg',
    servings: { serving: { serving_id: '9', serving_description: '1 large', metric_serving_amount: '50', metric_serving_unit: 'g', calories: '72', protein: '6.3', carbohydrate: '0.4', fat: '4.8' } }
  });
  assert.equal(single.source, 'fatsecret');
  assert.equal(single.sourceId, '55');
  assert.equal(single.servingId, '9');
  assert.equal(single.calories, 72);
  assert.equal(single.grams, 50);
  assert.equal(single.verified, false);
  const many = normalizeFatSecret({
    food_id: '56',
    food_name: 'Milk',
    servings: { serving: [
      { serving_id: '1', serving_description: '100 g', calories: '60', protein: '3', carbohydrate: '5', fat: '3' },
      { serving_id: '2', serving_description: '1 cup', calories: '150', protein: '8', carbohydrate: '12', fat: '8', is_default: '1' }
    ] }
  });
  assert.equal(many.serving, '1 cup');
  assert.equal(many.servings[1].description, '100 g');
  assert.equal(many.calories, 150);
});

test('exact and prefix names rank above a loose match, with brand and history boosts', () => {
  const hits = [
    { name: 'Chocolate shake', brand: '', calories: 200, protein: 10, carbs: 20, fat: 8, source: 'usda', sourceId: '1' },
    { name: 'Oikos Pro Shake', brand: 'Oikos', calories: 140, protein: 25, carbs: 5, fat: 2, source: 'openfoodfacts', sourceId: '2' },
    { name: 'Oikos', brand: 'Oikos', calories: 90, protein: 15, carbs: 4, fat: 0, source: 'usda', sourceId: '3' }
  ];
  const ranked = rankAndDedupe(hits, 'Oikos Pro Shake', []);
  assert.equal(ranked[0].name, 'Oikos Pro Shake');
  assert.ok(scoreHit(ranked[0], 'Oikos Pro Shake', []) > scoreHit(ranked[1], 'Oikos Pro Shake', []));
  const withHistory = rankAndDedupe(hits, 'shake', [{ name: 'Chocolate shake', brand: '' }]);
  assert.equal(withHistory[0].name, 'Chocolate shake');
  const brand = rankAndDedupe([
    { name: 'Protein shake', brand: '', calories: 160, protein: 30, carbs: 5, fat: 3, source: 'usda', sourceId: 'a' },
    { name: 'Protein shake', brand: 'Oikos', calories: 140, protein: 25, carbs: 5, fat: 2, source: 'fatsecret', sourceId: 'b' }
  ], 'oikos', []);
  assert.equal(brand[0].brand, 'Oikos');
});

test('the same food from two sources collapses, and a different calorie amount stays', () => {
  const hits = [
    { name: 'Oikos Pro Shake', brand: 'Oikos', calories: 140, protein: 25, carbs: 5, fat: 2, source: 'openfoodfacts', sourceId: 'off' },
    { name: 'Oikos Pro Shake', brand: 'Oikos', calories: 140, protein: 25, carbs: 5, fat: 2, source: 'usda', sourceId: 'usda', verified: true },
    { name: 'Oikos Pro Shake', brand: 'Oikos', calories: 230, protein: 20, carbs: 18, fat: 4, source: 'fatsecret', sourceId: 'fs' }
  ];
  const ranked = rankAndDedupe(hits, 'Oikos Pro Shake', []);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].source, 'usda');
  assert.equal(ranked[0].verified, true);
  assert.equal(ranked[1].source, 'fatsecret');
  assert.equal(needsFatSecretAttribution(ranked), true);
});

test('recent foods are newest first and one row per food', () => {
  const meals = [
    { id: '1', date: '2026-12-01', loggedAt: '2026-12-01T08:00:00Z', item: 'Oats', brand: '', foodId: 'oats', servings: 1, cal: 150, p: 5, c: 27, f: 3 },
    { id: '2', date: '2026-12-02', loggedAt: '2026-12-02T08:00:00Z', item: 'Oats', brand: '', foodId: 'oats', servings: 2, cal: 300, p: 10, c: 54, f: 6 },
    { id: '3', date: '2026-12-02', loggedAt: '2026-12-02T12:00:00Z', item: 'Banana', brand: '', servings: 1, cal: 105, p: 1, c: 27, f: 0 }
  ];
  const library = [{ id: 'oats', name: 'Steel oats', brand: 'Bulk', serving: '40 g', calories: 150, protein: 5, carbs: 27, fat: 3, source: 'manual' }];
  const recent = recentFoods(meals, library);
  assert.deepEqual(recent.map(food => food.name), ['Banana', 'Steel oats']);
  assert.equal(recent[1].calories, 150);
  assert.equal(recent[1].serving, '40 g');
  assert.equal(filterFoods(recent, 'steel').length, 1);
  assert.equal(filterFoods(recent, 'zzz').length, 0);
});

test('duplicate foods match the logged variants and leave different foods alone', () => {
  const foods = [
    { id: 'a', name: 'Oikos Pro Shake', brand: 'Oikos', calories: 140 },
    { id: 'b', name: 'Oikos Pro Shake 14oz', brand: 'Oikos', calories: 140 },
    { id: 'c', name: 'Oikos Pro Shake (vanilla)', brand: 'Oikos', calories: 150 },
    { id: 'd', name: 'Oikos Pro Shake Vanilla', brand: 'Oikos', calories: 150 },
    { id: 'e', name: 'Monster Energy Original 16oz', brand: 'Monster', calories: 160 },
    { id: 'f', name: 'Monster Energy Original 16oz', brand: 'Monster', calories: 160 },
    { id: 'g', name: 'Diet Coke', brand: 'Coca-Cola', calories: 0 },
    { id: 'h', name: 'Diet Coke (medium)', brand: '', calories: 0 },
    { id: 'i', name: 'Eggs (large)', brand: '', calories: 72 },
    { id: 'j', name: 'Eggs (large) x2', brand: '', calories: 144 },
    { id: 'k', name: 'Sticky rice bowl', brand: '', calories: 640 },
    { id: 'l', name: 'Sticky rice bowl (chicken)', brand: '', calories: 690 },
    { id: 'm', name: 'Chicken breast', brand: '', calories: 165 },
    { id: 'n', name: 'Chicken thigh', brand: '', calories: 209 }
  ];
  const meals = [
    { foodId: 'f' }, { foodId: 'f' }, { foodId: 'e' }
  ];
  const groups = duplicateGroups(foods, meals);
  const names = group => [group.canonical.name, ...group.duplicates.map(food => food.name)].sort();
  const oikos = groups.find(group => group.canonical.name.startsWith('Oikos'));
  assert.ok(oikos);
  assert.equal(oikos.canonical.name, 'Oikos Pro Shake');
  assert.equal(oikos.duplicates.length, 3);
  const monster = groups.find(group => canonicalName(group.canonical.name) === 'monster energy');
  assert.equal(monster.canonical.id, 'f');
  assert.equal(monster.canonical.logs, 2);
  const coke = groups.find(group => group.key === 'diet coke');
  assert.deepEqual(names(coke), ['Diet Coke', 'Diet Coke (medium)']);
  assert.equal(coke.canonical.name, 'Diet Coke');
  const eggs = groups.find(group => group.key === 'eggs');
  assert.equal(eggs.canonical.name, 'Eggs (large)');
  assert.equal(eggs.duplicates[0].name, 'Eggs (large) x2');
  const rice = groups.find(group => group.key === 'sticky rice bowl');
  assert.equal(rice.canonical.name, 'Sticky rice bowl');
  assert.equal(groups.some(group => canonicalName(group.canonical.name) === 'chicken breast'), false);
  assert.equal(groups.some(group => canonicalName(group.canonical.name) === 'chicken thigh'), false);
});

test('a missing key skips that source and a failed source does not hide the others', async () => {
  assert.deepEqual(sourcePlan({}), { openfoodfacts: 'ok', usda: 'skipped', fatsecret: 'skipped' });
  assert.equal(sourcePlan({ USDA_API_KEY: 'usda-key' }).usda, 'ok');
  assert.equal(sourcePlan({ FATSECRET_CLIENT_ID: 'id' }).fatsecret, 'skipped');
  assert.equal(sourcePlan({ FATSECRET_CLIENT_ID: 'id', FATSECRET_CLIENT_SECRET: 'secret' }).fatsecret, 'ok');
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(String(url));
    assert.equal(options.headers['User-Agent'].includes('JIM-Fitness'), true);
    if (String(url).includes('openfoodfacts')) {
      const product = { ...offServing, states_tags: [], completeness: 0.4 };
      return { ok: true, status: 200, text: async () => JSON.stringify({ products: [product] }) };
    }
    if (String(url).includes('nal.usda.gov')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ foods: [{ fdcId: 1, description: 'Oikos Pro Shake', dataType: 'Branded', brandName: 'Oikos', householdServingFullText: '1 bottle', foodNutrients: [{ nutrientId: 1008, value: 140 }, { nutrientId: 1003, value: 25 }, { nutrientId: 1005, value: 5 }, { nutrientId: 1004, value: 2 }] }] }) };
    }
    if (String(url).includes('oauth.fatsecret.com')) {
      return { ok: false, status: 401, text: async () => '{"error":"bad"}' };
    }
    throw new Error('unexpected ' + url);
  };
  const result = await collectFoodSearch({
    query: 'Oikos Pro Shake',
    history: [{ name: 'Oikos Pro Shake', brand: 'Oikos' }],
    env: { USDA_API_KEY: 'usda-secret-key', FATSECRET_CLIENT_ID: 'fs-id', FATSECRET_CLIENT_SECRET: 'fs-secret' },
    fetchImpl
  });
  assert.equal(result.sources.openfoodfacts, 'ok');
  assert.equal(result.sources.usda, 'ok');
  assert.equal(result.sources.fatsecret, 'error');
  assert.equal(result.results[0].source, 'usda');
  assert.equal(JSON.stringify(result).includes('usda-secret-key'), false);
  assert.equal(JSON.stringify(result).includes('fs-secret'), false);
  assert.equal(calls.some(url => url.includes('api_key=usda-secret-key')), true);
  assert.equal(calls.some(url => url.includes('oauth.fatsecret.com')), true);
  const offOnly = [];
  await searchOpenFoodFacts('oats', async (url, options) => {
    offOnly.push(options.headers['User-Agent']);
    return { ok: true, status: 200, text: async () => JSON.stringify({ products: [] }) };
  });
  assert.match(offOnly[0], /JIM-Fitness/);
});

test('search code and the migration do not contain API keys or hard-delete foods', () => {
  const files = [
    'src/data/foodSearch.js',
    'supabase/functions/food-search/index.js',
    'supabase/functions/food-search/providers.js',
    'supabase/migrations/0004_food_search_and_merge.sql',
    'app.js'
  ];
  for (const file of files) {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /USDA_API_KEY\s*=\s*['"][A-Za-z0-9]/);
    assert.doesNotMatch(text, /FATSECRET_CLIENT_SECRET\s*=\s*['"][A-Za-z0-9]/);
    assert.doesNotMatch(text, /sb_secret_[A-Za-z0-9]/);
    assert.doesNotMatch(text, /eyJ[A-Za-z0-9_-]{20,}/);
  }
  const sql = readFileSync(new URL('../supabase/migrations/0004_food_search_and_merge.sql', import.meta.url), 'utf8');
  assert.match(sql, /archived_at/);
  assert.match(sql, /food_merges/);
  assert.match(sql, /merge_foods/);
  assert.match(sql, /undo_food_merge/);
  assert.match(sql, /security invoker/);
  assert.match(sql, /set search_path = ''/);
  assert.match(sql, /force row level security/);
  assert.doesNotMatch(sql, /delete from public\.foods/i);
  assert.match(sql, /Powered by|fatsecret/);
  const edge = readFileSync(new URL('../supabase/functions/food-search/index.js', import.meta.url), 'utf8');
  assert.match(edge, /Deno\.env\.get\('USDA_API_KEY'\)/);
  assert.match(edge, /auth\/v1\/user/);
  const providers = readFileSync(new URL('../supabase/functions/food-search/providers.js', import.meta.url), 'utf8');
  assert.match(providers, /scope=basic/);
  assert.match(providers, /JIM-Fitness/);
  assert.doesNotMatch(providers, /premier/i);
});
