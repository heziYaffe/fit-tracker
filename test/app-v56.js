// v56: day totals computed from the log + eaten meals + a manual adjustment;
// safe migration of old running-sum rows; one row per date across devices;
// undo of an addition reverses the library; starter foods linked to the table.
global.window = global;
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
require('../js/config.js'); require('../js/engine.js'); require('../js/food.js'); require('../js/store.js'); require('../js/sync.js');
const F = global.FitFood, S = global.FitStore, Sync = global.FitSync;
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
const clone = o => JSON.parse(JSON.stringify(o));
const log = (date, name, p, k, id) => ({ id: id || ('l_' + Math.random().toString(36).slice(2)), date, at: date + 'T08:00:00.000Z', name, label: name, grams: 100, protein: p, calories: k, carbs: 0, fat: 0, updatedAt: date + 'T08:00:00.000Z' });

// 1) migration: more than the logs → adjustment; total unchanged
S.importJSON({ data: { settings: {}, foods: [], foodLog: [log('2026-11-01', 'a', 30, 400)], nutrition: [{ id: 'id_old1', date: '2026-11-01', protein: 50, calories: 600, carbs: 0, fat: 0, water: 500, updatedAt: '2026-11-01T09:00:00Z' }] } });
let r = S.getNutrition('2026-11-01');
assert(r.id === 'nut_2026-11-01' && r.calc === 1, 'one stable row id, migrated');
assert(r.protein === 50 && r.calories === 600 && r.water === 500, 'total unchanged: ' + JSON.stringify(r));
assert(r.adj.protein === 20 && r.adj.calories === 200, 'extra kept as adjustment');
assert(r.legacy && r.legacy.protein === 50, 'old values kept for reference');
assert(S.getState().nutritionDrop.some(x => x.id === 'id_old1'), 'old id sent as a delete');
// 2) migration: less than the logs (lost increment) → the logs win, nothing negative
S.importJSON({ data: { settings: {}, foods: [], foodLog: [log('2026-11-02', 'a', 30, 400), log('2026-11-02', 'b', 10, 100)], nutrition: [{ id: 'x2', date: '2026-11-02', protein: 30, calories: 400, water: 0 }] } });
r = S.getNutrition('2026-11-02');
assert(r.protein === 40 && r.calories === 500 && !Object.keys(r.adj).length, 'logs win when the old sum was short');
// 3) two devices' legacy rows for one date → one row, water max, adjustments not added twice
S.importJSON({ data: { settings: {}, foods: [], foodLog: [log('2026-11-03', 'a', 30, 400)], nutrition: [
  { id: 'devA', date: '2026-11-03', protein: 55, calories: 400, water: 500, updatedAt: '2026-11-03T10:00:00Z' },
  { id: 'devB', date: '2026-11-03', protein: 55, calories: 400, water: 750, updatedAt: '2026-11-03T11:00:00Z' }] } });
let st = S.getState();
assert(st.nutrition.filter(x => x.date === '2026-11-03').length === 1, 'one row per date');
r = S.getNutrition('2026-11-03');
assert(r.water === 750 && r.protein === 55 && r.adj.protein === 25, 'merged without doubling: ' + JSON.stringify(r));
const packed = Sync.packCollections(st);
const keys = packed.map(x => x.collection + '/' + x.record_id);
assert(new Set(keys).size === keys.length, 'no duplicate records in a push');
assert(packed.some(x => x.record_id === 'devA' && x.deleted_at) && packed.some(x => x.record_id === 'devB' && x.deleted_at), 'merged-away rows pushed as deletes');
S.clearNutritionDrops(['devA', 'devB', 'id_old1', 'x2']);
assert(!S.getState().nutritionDrop.length, 'drop list cleared after a push');
// 4) live: logs, manual bump, eaten meal, undo meal, menu replaced after eating
S.importJSON({ data: { settings: {}, foods: [], foodLog: [], nutrition: [] } });
const D = '2026-12-02';
S.addFoodLog(D, [{ name: 'x', protein: 20, calories: 200, grams: 100 }]);
assert(S.getNutrition(D).protein === 20, 'log adds');
S.upsertNutrition(D, { protein: 45 });                       // «+25»
assert(S.getNutrition(D).protein === 45 && S.nutritionAdjust(D).protein === 25, 'bump → adjustment');
S.addFoodLog(D, [{ name: 'y', protein: 10, calories: 100, grams: 100 }]);
assert(S.getNutrition(D).protein === 55, 'log after a bump adds on top');
const menu = S.addMenu({ name: 'm', meals: [{ name: 'בוקר', foods: [{ name: 'ביצה', protein: 12, calories: 150 }] }, { name: 'ערב', foods: [{ name: 'עוף', protein: 40, calories: 300 }] }] });
const day = S.applyMenuToDate(menu.id, D);
S.setMealStatus(D, day.meals[0].id, 'eaten');
assert(S.getNutrition(D).protein === 67, 'eaten meal counts');
S.setMealStatus(D, day.meals[0].id, 'pending');
assert(S.getNutrition(D).protein === 55, 'undo meal');
S.setMealStatus(D, day.meals[0].id, 'eaten');
S.applyMenuToDate(menu.id, D);                                // new menu for a day already eaten from
assert(S.getNutrition(D).protein === 67, 'eaten meals stay counted when the day menu is replaced');
const prevAdj = S.clearNutritionAdjust(D);
assert(S.getNutrition(D).protein === 30 && prevAdj.protein === 37, 'clearing the manual part leaves log + meals');
S.restoreNutritionAdjust(D, prevAdj);
assert(S.getNutrition(D).protein === 67, 'restored');
// 5) two devices log on the same day → both count after sync (was: last write wins)
const base = clone(S.getState());
S.importJSON({ data: clone(base) }); S.addFoodLog('2026-12-03', [{ name: 'A', protein: 10, calories: 100, grams: 100 }]); const A = clone(S.getState());
S.importJSON({ data: clone(base) }); S.addFoodLog('2026-12-03', [{ name: 'B', protein: 7, calories: 70, grams: 100 }]); const B = clone(S.getState());
const remote = Sync.unpackCollections(Sync.packCollections(A));
const merged = Sync.mergeStates(B, remote);
S.importJSON({ data: Object.assign({}, B, merged) });
assert(S.getNutrition('2026-12-03').protein === 17 && S.getState().nutrition.filter(x => x.date === '2026-12-03').length === 1, 'both devices\' logs count: ' + S.getNutrition('2026-12-03').protein);
// 6) undo an addition puts the library back
S.importJSON({ data: { settings: {}, foods: [{ id: 'food_x', name: 'x', protein: 1, calories: 1 }], foodLog: [], nutrition: [] } });
const egg = F.parse('2 ביצים')[0];
S.addFoodLog('2026-12-01', [egg]);
const rows2 = S.addFoodLog('2026-12-02', [egg]);
let lib = S.listFoods().filter(f => f.dbId === 'egg');
assert(lib.length === 1 && lib[0].uses === 2, 'auto-saved on the 2nd log');
S.undoFoodLogAdd(rows2.map(x => x.id));
assert(!S.listFoods().some(f => f.dbId === 'egg'), 'undo removes the auto-saved row');
assert(S.getNutrition('2026-12-02').protein === 0, 'undo removes the amounts');
S.addFoodLog('2026-12-02', [egg]);
lib = S.listFoods().filter(f => f.dbId === 'egg');
assert(lib.length === 1 && lib[0].uses === 2, 'saved again after an undo (not treated as deleted by the user)');
const rows3 = S.addFoodLog('2026-12-02', [F.parse('3 ביצים')[0]]);
assert(S.getFood(lib[0].id).uses === 3 && S.getFood(lib[0].id).grams === 150, 'use counted');
S.undoFoodLogAdd(rows3.map(x => x.id));
assert(S.getFood(lib[0].id).uses === 2 && S.getFood(lib[0].id).grams === 100, 'undo restores uses + amount');
// 7) starter foods are linked to the table and merge with log-saved rows
S.importJSON({ data: { settings: {}, foodLog: [], nutrition: [], foods: [{ id: 'food_eggs', name: '3 ביצים', protein: 18, calories: 210, carbs: 1, fat: 15, uses: 0, starter: true }] } });
assert(S.tidyLibrary() >= 1, 'linked');
let eg = S.getFood('food_eggs');
assert(eg.dbId === 'egg' && eg.grams === 150, 'starter → egg 150 g');
S.addFoodLog('2026-12-01', [egg]);
eg = S.listFoods().filter(f => f.dbId === 'egg');
assert(eg.length === 1 && eg[0].uses === 1 && eg[0].name === 'ביצה' && eg[0].grams === 100, 'one row; renamed when the amount changes: ' + JSON.stringify(eg.map(x => [x.name, x.grams, x.uses])));
S.importJSON({ data: { settings: {}, foodLog: [], nutrition: [], foods: [{ id: 'food_eggs', name: '3 ביצים', protein: 21, calories: 210, uses: 0, starter: true }] } });
S.tidyLibrary();
assert(!S.getFood('food_eggs').dbId, 'a starter changed by the user is left alone');
console.log('app-v56: ' + n + ' checks ok');
