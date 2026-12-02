// v55: OFF ranking, serving sizes, library edit, one row per table food,
// tombstone pruning and remote deletes in sync.
global.window = global;
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
require('../js/config.js'); require('../js/engine.js'); require('../js/food.js'); require('../js/store.js'); require('../js/sync.js');
const F = global.FitFood, S = global.FitStore, Sync = global.FitSync;
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }

// ranking
const r = F.rankOff([{ name: 'Chips', code: '0001' }, { name: 'צ׳יפס אחר', code: '8000' }, { name: 'תפוציפס קלאסי', code: '7290000' }, { name: 'במבה', code: '7290001' }], 'תפוציפס');
assert(r[0].name === 'תפוציפס קלאסי', 'name match first');
assert(r[1].name === 'במבה', 'then Israeli');
// serving parsing
assert(F.servingUnit('1 שקית (30 גרם)') === 'שקית', 'hebrew unit');
assert(F.servingUnit('1 bar (40 g)') === 'חטיף', 'english unit');
assert(F.servingUnit('30 g') === '', 'grams only → no unit');
assert(F.packGrams('50 גרם') === 50 && F.packGrams('4 x 125 g') === 0 && F.packGrams('1 kg') === 1000, 'pack grams');
const it = F.offItem({ code: '7290010119240', product_name: 'תפוצ׳יפס', nutriments: { 'energy-kcal_100g': 548, proteins_100g: 6, carbohydrates_100g: 50, fat_100g: 35 }, serving_quantity: 25, serving_size: '1 שקית (25 g)', quantity: '75 g' });
assert(it.grams === 25 && it.unit === 'שקית' && it.packG === 75, 'off item serving');
const opts = F.servingOptions(it);
assert(opts[0].g === 25 && opts[0].label === '1 שקית' && opts.some(o => o.g === 75 && o.label === 'כל האריזה') && opts.some(o => o.g === 100), 'serving options');
const noSrv = F.offItem({ code: '123', product_name: 'x', nutriments: { 'energy-kcal_100g': 400, proteins_100g: 10, carbohydrates_100g: 80, fat_100g: 4 } });
assert(noSrv.grams === 100 && !noSrv.unit && F.servingOptions(noSrv).length === 1, 'no serving → 100 g only');
assert(F.rescale(it, 75).calories === Math.round(548 * 0.75) && F.rescale(it, 75).unit === 'שקית', 'rescale keeps unit');

// library: one row per table food
S.load();
const st = S.getState();
st.foods = []; st.foodLog = [];
const egg = F.parse('2 ביצים')[0];
const egg3 = F.parse('3 ביצים')[0];
assert(egg.dbId && egg.dbId === egg3.dbId && egg.grams !== egg3.grams, 'eggs parse');
S.addFoodLog('2026-12-01', [egg]);
S.addFoodLog('2026-12-02', [egg3]);
let eggs = S.listFoods().filter(f => f.dbId === egg.dbId);
assert(eggs.length === 1, 'auto-saved once for 2 + 3 eggs');
assert(eggs[0].grams === egg3.grams, 'keeps the latest amount');
S.addFoodLog('2026-12-02', [egg]);
eggs = S.listFoods().filter(f => f.dbId === egg.dbId);
assert(eggs.length === 1 && eggs[0].uses === 3 && eggs[0].grams === egg.grams && eggs[0].calories === egg.calories, 'uses add up; serving follows');
// v54 duplicates merge
st.foods.push(Object.assign({}, eggs[0], { id: 'dup1', grams: 150, uses: 2, lastUsedAt: '2026-01-01T00:00:00Z' }));
assert(S.tidyLibrary() >= 1, 'merged');
eggs = S.listFoods().filter(f => f.dbId === egg.dbId);
assert(eggs.length === 1 && eggs[0].uses === 5, 'merge sums uses');
assert(st.foods.find(f => f.id === 'dup1').deletedAt, 'duplicate tombstoned');
assert(S.tidyLibrary() === 0, 'idempotent');

// edit per 100 g + serving
const row = S.saveToLibrary({ name: 'חטיף בדיקה', grams: 30, per100: { k: 400, p: 20, c: 50, f: 10 }, code: '7290000000015', source: 'Open Food Facts' }, { revive: true });
const ed = S.editLibraryFood(row.id, { name: 'חטיף בדיקה 2', unit: 'חטיף', grams: 40, per100: { k: 350, p: 25, c: 40, f: 9 } });
assert(ed.name === 'חטיף בדיקה 2' && ed.unit === 'חטיף' && ed.grams === 40 && ed.calories === 140 && ed.protein === 10, 'edit recomputes serving');
assert(ed.fid, 'edited row stays in chat catalog');
const li = S.libraryItem(ed);
assert(li.unit === 'חטיף' && li.servingG === 40 && F.servingOptions(li)[0].label === '1 חטיף', 'library item serving');

// tombstones: pruning
const old = new Date(Date.now() - 100 * 86400000).toISOString();
st.foods.push({ id: 'oldtomb', name: 'x', deletedAt: old, updatedAt: old });
st.foods.push({ id: 'newtomb', name: 'y', deletedAt: new Date().toISOString() });
st.foods.push({ id: 'starttomb', name: 'z', starter: true, deletedAt: old });
st.foodLog.push({ id: 'oldlog', date: '2026-01-01', deletedAt: old });
assert(S.pruneTombstones(90) === 2, 'prunes 2 old');
assert(!st.foods.find(f => f.id === 'oldtomb') && st.foods.find(f => f.id === 'newtomb') && st.foods.find(f => f.id === 'starttomb'), 'keeps new + starter tombstones');

// sync: a delete on another device removes the older local copy
const t0 = '2026-12-01T10:00:00.000Z', t1 = '2026-12-01T11:00:00.000Z', t2 = '2026-12-01T12:00:00.000Z';
const remote = Sync.unpackCollections([
  { collection: 'foods', record_id: 'a', data: { id: 'a', name: 'a' }, updated_at: t1, deleted_at: t1 },
  { collection: 'foods', record_id: 'b', data: { id: 'b', name: 'b' }, updated_at: t1, deleted_at: t1 },
  { collection: 'foods', record_id: 'c', data: { id: 'c', name: 'c' }, updated_at: t1, deleted_at: null }
]);
const merged = Sync.mergeStates({ foods: [{ id: 'a', name: 'a', updatedAt: t0 }, { id: 'b', name: 'b2', updatedAt: t2 }] }, remote);
const ids = merged.foods.map(f => f.id).sort().join(',');
assert(ids === 'b,c', 'older local copy of a remote delete goes; newer edit stays: ' + ids);
// day menus survive a sync (they had no id → dropped by every merge)
st.menus = st.menus || [];
const menu = S.addMenu ? S.addMenu({ name: 'בדיקה', meals: [{ name: 'בוקר', foods: [{ name: 'ביצה', protein: 12, calories: 150 }] }] }) : null;
if (menu) {
  const day = S.applyMenuToDate(menu.id, '2026-12-02');
  assert(day.id === 'day_2026-12-02' && day.updatedAt, 'day menu has a stable id');
  S.setMealStatus('2026-12-02', day.meals[0].id, 'eaten');
  const m2 = Sync.mergeStates(S.getState(), { dayMenus: [] });
  assert(m2.dayMenus.length === 1 && m2.dayMenus[0].meals[0].status === 'eaten', 'sync keeps the day menu + eaten mark');
  const packed = Sync.unpackCollections(Sync.packCollections ? Sync.packCollections(S.getState()).map(r => Object.assign({}, r)) : []);
  if (Sync.packCollections) assert(packed.dayMenus.length === 1, 'day menu is pushed');
  S.clearDayMenu('2026-12-02');
  assert(!S.getDayMenu('2026-12-02'), 'cleared day menu is gone');
  const again = S.applyMenuToDate(menu.id, '2026-12-02');
  assert(S.getDayMenu('2026-12-02') === again && S.getState().dayMenus.filter(d => d.date === '2026-12-02').length === 1, 'reapplied once');
}
// grams edit: a re-render in the middle (lost focus → «change» again) must not add twice
const D9 = '2026-11-20';
const egg9 = F.parse('2 ביצים')[0];
const r9 = S.addFoodLog(D9, [egg9])[0];
let nested = 0;
const unsub = S.subscribe(() => { if (nested++ < 3) S.updateFoodLogGrams(r9.id, 150); });
S.updateFoodLogGrams(r9.id, 150);
if (typeof unsub === 'function') unsub();
const n9 = S.getNutrition(D9);
assert(Math.round(n9.calories) === Math.round(S.getState().foodLog.find(r => r.id === r9.id).calories), 'grams edit counted once: ' + n9.calories);
console.log('app-v55: ' + n + ' checks ok');
