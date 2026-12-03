// v58: meal actions on today's menu: eaten as planned / skip / replace (food logged for the slot),
// undo, merge safety (a replaced meal never counts twice), re-applying a menu, sheet + swipe wiring.
global.window = global;
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
require('../js/config.js'); require('../js/engine.js'); require('../js/food.js'); require('../js/store.js');
const fs = require('fs'), path = require('path');
const S = global.FitStore;
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
const D = '2026-11-10';
function fresh() {
  S.importJSON({ data: { settings: {}, foods: [], foodLog: [], nutrition: [], menus: [], dayMenus: [] } });
  const m = S.addMenu({ name: 'בדיקה', meals: [
    { name: 'בוקר', foods: [{ name: 'ביצה', protein: 12, calories: 150, carbs: 1, fat: 10 }] },
    { name: 'ערב', foods: [{ name: 'עוף', protein: 40, calories: 300, carbs: 0, fat: 8 }] }] });
  return S.applyMenuToDate(m.id, D);
}
const prot = () => S.getNutrition(D).protein;
const item = { name: 'פיתה', label: 'פיתה', grams: 60, calories: 160, protein: 5, carbs: 32, fat: 1 };
// 1) eaten: counts the planned meal; undo
let day = fresh();
S.setMealStatus(D, day.meals[0].id, 'eaten');
assert(prot() === 12, 'eaten counts the plan: ' + prot());
S.setMealStatus(D, day.meals[0].id, 'pending');
assert(prot() === 0, 'back to pending: nothing counted');
// 2) skip: not counted; from eaten → skipped removes it
S.setMealStatus(D, day.meals[0].id, 'eaten'); S.setMealStatus(D, day.meals[0].id, 'skipped');
assert(prot() === 0 && S.getDayMenu(D).meals[0].status === 'skipped', 'skip not counted (also after eaten)');
S.setMealStatus(D, day.meals[0].id, 'pending');
// 3) replace: chosen food logged for the slot, planned meal not counted
let res = S.replaceMeal(D, day.meals[1].id, [item]);
assert(res && res.rows.length === 1 && res.rows[0].forMeal === day.meals[1].id && res.rows[0].forMealName === 'ערב', 'rows tagged with the meal');
assert(S.getDayMenu(D).meals[1].status === 'replaced' && S.getDayMenu(D).meals[1].replacedBy[0] === res.rows[0].id, 'status + replacedBy');
assert(prot() === 5 && S.listFoodLog(D).length === 1, 'only the chosen food counts: ' + prot());
// replacedBy survives normalize (reload)
S.importJSON({ data: S.getState() });
assert(S.getDayMenu(D).meals[1].replacedBy && S.getDayMenu(D).meals[1].replacedBy.length === 1 && prot() === 5, 'survives export/import');
// 4) undo replace: rows gone, meal pending, total back
S.setMealStatus(D, day.meals[1].id, 'pending');
assert(prot() === 0 && S.listFoodLog(D).length === 0 && S.getDayMenu(D).meals[1].status === 'pending' && !S.getDayMenu(D).meals[1].replacedBy, 'undo replace');
// 5) replace twice → the first replacement is dropped (no double)
S.replaceMeal(D, day.meals[1].id, [item]); S.replaceMeal(D, day.meals[1].id, [Object.assign({}, item, { name: 'לחם', label: 'לחם', protein: 7 })]);
assert(prot() === 7 && S.listFoodLog(D).length === 1, 'replace again swaps the food: ' + prot());
// 6) merge safety: another device (stale) says «eaten» for a replaced meal → not counted twice
const st = S.getState();
const dm = st.dayMenus.find(d => d.date === D); dm.meals[1].status = 'eaten';
S.importJSON({ data: st });
assert(prot() === 7 && S.dayBase(D).protein === 7, 'stale eaten + replacement rows ≠ double: ' + prot());
S.setMealStatus(D, day.meals[1].id, 'pending');
assert(prot() === 0 && S.listFoodLog(D).length === 0, 'undo from the stale state removes the rows too');
// 7) re-applying the menu keeps logged food but unlinks it, so eating the new meal counts
day = S.getDayMenu(D);
S.replaceMeal(D, day.meals[0].id, [item]);
const menuId = S.getDayMenu(D).menuId;
S.applyMenuToDate(menuId, D);
assert(prot() === 5 && S.listFoodLog(D).every(r => !r.forMeal), 'menu re-applied: food stays, link removed');
const nd = S.getDayMenu(D);
S.setMealStatus(D, nd.meals[0].id, 'eaten');
assert(prot() === 5 + 12, 'eating the re-applied meal counts it: ' + prot());
// 8) empty / unknown input
assert(S.replaceMeal(D, nd.meals[0].id, []) === null && S.replaceMeal(D, 'nope', [item]) === null, 'nothing to replace with → null');
// 9) wiring in the UI source
const ui = fs.readFileSync(path.join(__dirname, '../js/ui.js'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
['eat-meal', 'skip-meal', 'replace-meal'].forEach(a => assert(new RegExp('class="btn[^"]*" data-action="' + a + '"').test(ui), 'visible button for ' + a));
assert(/touch-action: pan-y/.test(css) && /\.meal-actions \.btn \{ min-height: 44px/.test(css), 'swipe layer does not block scrolling; 44px buttons');
assert(/aria-hidden="true"><button type="button" tabindex="-1" data-action="eat-meal"/.test(ui), 'swipe layers are decoration only');
assert(/toastUndo\(name \+ ' נרשמה כמתוכנן'/.test(ui) && /toastUndo\(name \+ ' דולגה'/.test(ui) && /הוחלפה ב' \+ what/.test(ui), 'undo toast per action');
assert(/type === 'meal-replace'\) overlay\.innerHTML = renderMealReplaceSheet/.test(ui), 'bottom sheet registered');
assert(/menuFirst \? mealsHtml : ''/.test(ui), 'with a menu, the meals lead the nutrition page');
assert(/eaten \+ ' מתוך ' \+ total/.test(ui) && /eaten \+ ' מתוך ' \+ dayMenu\.meals\.length/.test(ui), 'meals use «N מתוך M», not 3 / 5');
assert(!/ltr\(eaten \+ ' מתוך '/.test(ui) && !/ltr\(eaten \+ ' \/ '/.test(ui), '«מתוך» stays in the RTL flow; old «N / M» is gone');
assert(/data-action="toggle-done-meal"/.test(ui) && /meal-done-row/.test(ui) && /mealExpanded/.test(ui), 'finished meals collapse and expand');
assert(/class="food-add" data-action="use-food"/.test(ui) && !/btn primary food-add/.test(ui), 'library add is a quiet text button');
assert(/display: grid/.test(css) && /\.food-actions \.linkish \{ min-height: 44px/.test(css), 'library rows are a compact grid with 44px actions');
assert(/function workoutMoreMenu/.test(ui) && /data-action="wo-delete"/.test(ui) && /wo-sum/.test(ui), 'workout history: summary + ⋯ delete');
assert(/למחוק את האימון\?/.test(ui), 'workout delete asks for confirmation');
assert(/\.meal-done-main \{/.test(css) && /min-height: 44px/.test(css), 'collapsed meal row is a 44px target');
console.log('app-v58: ' + n + ' checks passed');
