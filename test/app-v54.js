// v54: one food library (auto-save, «נבחרו בעבר», v53 products migrated),
// Open Food Facts parsing/plausibility, barcodes, the chat catalog from the
// library, the scanner module.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite, Promise, setTimeout, clearTimeout,
  localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: {}
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
function run(f) { vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }); }
['js/config.js', 'js/engine.js', 'js/store.js', 'js/food.js', 'js/menu-chat.js', 'js/scan.js'].forEach(run);
const Store = ctx.FitStore, MC = ctx.FitMenuChat, F = ctx.FitFood, E = ctx.FitEngine;
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const sw = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
const day = E.todayISO();

// ---- Open Food Facts parsing ----
assert(F.validBarcode('7290110560317') && F.validBarcode('7290010119240') && !F.validBarcode('7290110560318') && !F.validBarcode('12345'), 'EAN check digit');
assert(F.plausible({ k: 444, p: 14.9, c: 65, f: 12.1 }) && !F.plausible({ k: 540, p: 6, c: 0.5, f: 35 }) && !F.plausible({ k: 50, p: 60, c: 60, f: 0 }), 'kcal vs 4p+4c+9f');
const it = F.offItem({ code: '123', product_name_he: 'במבה', brands: ['xx:אסם'], serving_quantity: 25, nutriments: { energy_100g: 2243, proteins_100g: 17.2, carbohydrates_100g: 40, fat_100g: 35 } });
assert(it && it.name === 'במבה (אסם)' && it.per100.k === 536 && it.grams === 25 && it.calories === 134, 'kJ → kcal, brand from the search index: ' + JSON.stringify(it));
assert(F.offItem({ product_name: 'x', nutriments: { 'energy-kcal_100g': 100 } }) === null, 'no protein value → not used');
assert(F.offItem({ product_name: 'x', nutriments: { 'energy-kcal_100g': 900, proteins_100g: 1, carbohydrates_100g: 1, fat_100g: 1 } }) === null, 'implausible label rejected');
assert(F.tagsFromName('יוגורט פרו').includes('dairy') && !F.tagsFromName('חלב סויה').length && !F.tagsFromName('אבקת חלבון').includes('dairy') && F.tagsFromName('נקניק הודו').includes('meat'), 'kashrut guess');
assert(F.foodByCode('7290110560317').dbId === 'energytri', 'the Energy barcode is the table product');
assert(F.searchLocal('קוטג')[0].dbId === 'cottage' && F.searchLocal('ק').length === 0, 'local search');

// ---- the library ----
const starters = Store.listFoods().length;
// a table food logged once → not saved; twice → saved (auto)
Store.addFoodLog(day, F.parse('קוטג׳'));
assert(Store.listFoods().length === starters, 'once: not in the library');
Store.addFoodLog(day, F.parse('קוטג׳'));
const cot = Store.listFoods().find(f => f.dbId === 'cottage');
assert(cot && cot.uses === 2 && cot.grams > 0 && cot.lastUsedAt && cot.auto, 'twice: saved automatically: ' + JSON.stringify(cot));
Store.addFoodLog(day, F.parse('קוטג׳'));
assert(Store.listFoods().find(f => f.dbId === 'cottage').uses === 3 && Store.listFoods().filter(f => f.dbId === 'cottage').length === 1, 'third: uses+1, no duplicate');
assert(Store.listFoods()[0].dbId === 'cottage', 'most used + recent first');
// a product (barcode) → saved at once, with per-100 g, chat id
Store.addFoodLog(day, [it]);
const bam = Store.listFoods().find(f => f.code === '123');
assert(bam && bam.per100.k === 536 && bam.grams === 25 && /^lib:/.test(bam.fid) && bam.uses === 1, 'product saved at once: ' + JSON.stringify(bam));
// deleted by the user → not brought back automatically
Store.deleteFood(bam.id);
Store.addFoodLog(day, [it]);
assert(!Store.listFoods().some(f => f.code === '123') && Store.getState().foods.some(f => f.code === '123' && f.deletedAt), 'tombstone respected');
// one tap in the library → a log row (visible, deletable)
const shake = Store.listFoods().find(f => f.name === 'שייק חלבון');
const nLog = Store.listFoodLog(day).length;
const before = E.nutritionOn(Store.getState(), day).protein;
Store.useFood(shake.id, day);
assert(Store.listFoodLog(day).length === nLog + 1 && E.nutritionOn(Store.getState(), day).protein - before === 25, 'library tap → a log row');
assert(Store.getFood(shake.id).uses === 1 && Store.getFood(shake.id).lastUsedAt, 'library tap counts');
// «נבחרו בעבר»: library + log, query, starters never picked are left out
const picks = Store.pastPicks('', 10).map(p => p.name);
assert(picks[0] === 'קוטג׳ 5%' && picks.includes('שייק חלבון') && !picks.includes('3 ביצים'), 'past picks: ' + picks);
assert(Store.pastPicks('קוט', 5).length === 1 && Store.pastPicks('קוט', 5)[0].item.dbId === 'cottage', 'past picks by query');
Store.addFoodLog(day, [{ name: 'סלט של אמא', label: 'סלט של אמא', grams: 200, calories: 150, protein: 3, carbs: 10, fat: 11 }]);
assert(Store.pastPicks('סלט', 5).some(p => p.kind === 'log'), 'logged once → in «נבחרו בעבר» (from the log)');

// ---- v53 products → library (idempotent, keeps the chat id) ----
Store.updateSettings({ customFoods: [{ id: 'c_abc123', name: 'חטיף ישן', k: 400, p: 20, c: 50, f: 13, g: 40, un: 'חטיף', tags: [] }] });
assert(Store.migrateCustomFoods() === 1 && Store.migrateCustomFoods() === 0, 'migrated once');
const old = Store.listFoods().find(f => f.fid === 'c_abc123');
assert(old && old.grams === 40 && old.per100.k === 400 && old.calories === 160, 'migrated row: ' + JSON.stringify(old));

// ---- chat catalog from the library ----
MC.syncCustom();
const cat = MC.requestBody('x').catalog;
const mine = cat.filter(c => /^(lib:|c_)/.test(c.id));
assert(mine.some(c => c.id === 'c_abc123' && /\(שלי\)$/.test(c.name) && c.per100.kcal === 400), 'old product id kept in the catalog');
assert(!mine.some(c => /קוטג/.test(c.name)), 'table foods in the library are not duplicated');
for (let i = 0; i < 40; i++) Store.saveToLibrary({ name: 'מוצר ' + i, grams: 50, per100: { k: 100 + i, p: 5, c: 10, f: 3 }, code: String(1000 + i) }, { uses: 1 });
MC.syncCustom();
assert(MC.requestBody('x').catalog.filter(c => /^(lib:|c_)/.test(c.id)).length === 30, 'top 30 library foods in the catalog');
assert(F.parse('חטיף ישן')[0].dbId === 'c_abc123', 'log parsing knows library products');
// a library name that is a table alias stays the table food in the log
Store.saveToLibrary({ name: 'חזה עוף', grams: 200, per100: { k: 120, p: 25, c: 0, f: 2 } }, { uses: 50 });
MC.syncCustom();
assert(F.parse('חזה עוף')[0].dbId === 'chicken', 'table alias not shadowed');

// ---- scanner module + UI wiring ----
assert(ctx.FitScan && ctx.FitScan.errorKind({ name: 'NotAllowedError' }) === 'denied' && ctx.FitScan.errorKind({ name: 'NotFoundError' }) === 'nocamera', 'scanner error kinds');
assert(fs.existsSync(path.join(rootDir, 'js/vendor/zxing/zxing_reader.wasm')) && fs.existsSync(path.join(rootDir, 'js/vendor/zxing/LICENSE')), 'zxing vendored with its license');
assert(!/zxing/.test(sw) && /scan\.js/.test(sw), 'zxing not precached (cached lazily); scan.js precached');
['scan-open', 'scan-code-go', 'ql-off', 'ql-sugg-pick', 'ql-past-log', 'prod-new'].forEach(a => assert(ui.indexOf("action === '" + a + "'") >= 0, 'handler ' + a));
assert(/נתונים: Open Food Facts/.test(ui) && /אין גישה למצלמה/.test(ui) && /לא נמצא ב-Open Food Facts/.test(ui), 'attribution, denied, not found copy');
console.log('app-v54: ' + n + ' checks ok');
