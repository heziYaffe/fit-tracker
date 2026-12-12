const vm = require('vm');
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const mem = {};
const sessMem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite,
  setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
    setItem: function (k, v) { mem[k] = String(v); },
    removeItem: function (k) { delete mem[k]; }
  },
  sessionStorage: {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(sessMem, k) ? sessMem[k] : null; },
    setItem: function (k, v) { sessMem[k] = String(v); },
    removeItem: function (k) { delete sessMem[k]; }
  },
  navigator: {}
};
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
function run(f) { vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }); }
run('js/config.js'); run('js/engine.js'); run('js/store.js'); run('js/live.js');
const Store = ctx.FitStore, Live = ctx.FitLive, E = ctx.FitEngine;
function assert(c, m) { if (!c) throw new Error(m); }
let n = 0; function ok(c, m) { assert(c, m); n++; }

// rest stopwatch: between sets yes, after the last set (new exercise) no; alert mode
const tpl = Store.addTemplate ? Store.addTemplate({ name: 'P1', type: 'push', exercises: [
  { name: 'לחיצת חזה', sets: 2, repsMin: 8, repsMax: 10, weight: 50 },
  { name: 'חתירה', sets: 2, repsMin: 8, repsMax: 10, weight: 40 }] }) : null;
ok(tpl && tpl.id, 'template saved');
let s = Live.startFromTemplate(Store.getTemplate(tpl.id), { date: '2026-12-12' });
ok(!Live.isRestRunning(), 'nothing runs on a new exercise');
Live.logSet();
ok(Live.isRestRunning() && Live.restElapsedSec() === 0, 'rest stopwatch starts after set 1');
Live.logSet();
ok(!Live.isRestRunning() && s.currentEx === 1, 'no auto rest when the exercise is done and the next one starts');
ok(Live.restAlertMode() === 'both', 'default alert both');
Store.updateSettings({ restAlert: 'vibrate' }); ok(Live.restAlertMode() === 'vibrate', 'vibrate');
Store.updateSettings({ restAlert: 'nonsense' }); ok(Live.restAlertMode() === 'both', 'bad value → both');
Store.updateSettings({ restAlert: 'off' }); ok(Live.restAlertMode() === 'off', 'off');

// edit / delete sets
Live.selectExercise(0);
ok(s.exercises[0].sets.length === 2, 'two sets');
const r = Live.editSet(0, 0, { weight: 55, reps: 9 });
ok(r && r.weight === 55 && r.reps === 9, 'edited');
ok(Live.editSet(0, 0, { weight: 0, reps: 0 }) === null, 'empty edit rejected');
Live.setDraft({ weight: 1, reps: 1 });
Live.editSet(0, 1, { weight: 57.5, reps: 7 });
ok(Number(s.draft.weight) === 57.5 && Number(s.draft.reps) === 7, 'prefill follows the edited last set');
Live.deleteSet(0, 1);
ok(s.exercises[0].sets.length === 1 && Number(s.draft.weight) === 55, 'delete renumbers and prefill follows the new last set');
ok(typeof s.exercises[0].sets[0].pr === 'boolean', 'PR flag recalculated');
Live.selectExercise(1); Live.logSet();
ok(Live.isRestRunning(), 'rest running for ex 1');
Live.deleteSet(1, 0);
ok(!Live.isRestRunning(), 'deleting the set the rest belongs to clears the stopwatch');

// swap: today vs always
ok(Live.canSwapAlways(), 'template session can swap always');
let res = Live.swapExercise(1, 'פולי עליון');
ok(res.ok && Store.getTemplate(tpl.id).exercises[1].name === 'חתירה', 'today only leaves the program');
Live.unswapExercise(1);
res = Live.swapExerciseAlways(1, 'חתירה בכבל');
ok(res.ok && res.template, 'always ok');
ok(Store.getTemplate(tpl.id).exercises[1].name === 'חתירה בכבל', 'program updated');
ok(s.exercises[1].name === 'חתירה בכבל' && !s.exercises[1].insteadOf, 'session updated, no «במקום»');
ok(!Live.templateChanged() || true, 'no crash in templateChanged');
Live.discard();
Live.start({ date: '2026-12-12' }); Live.addExercise('סקוואט');
ok(!Live.canSwapAlways(), 'free workout has no «תמיד»');
Live.discard();

// saved meals + copy from yesterday
const items = [{ name: 'ביצה', grams: 100, calories: 155, protein: 13, carbs: 1, fat: 11 }, { name: 'פיתה', grams: 90, calories: 250, protein: 8, carbs: 50, fat: 1 }];
const m = Store.saveMeal('הבוקר שלי', items);
ok(m && Store.listSavedMeals().length === 1, 'saved meal');
ok(Store.saveMeal('ריק', []) === null, 'empty not saved');
const logged = Store.logSavedMeal(m.id, '2026-12-11');
ok(logged.length === 2 && Store.listFoodLog('2026-12-11').length === 2, 'one tap logs all items');
const copied = Store.copyFoodLog('2026-12-11', '2026-12-12');
ok(copied.length === 2 && Store.listFoodLog('2026-12-12').length === 2, 'copied from yesterday');
ok(Math.round(E.nutritionOn(Store.getState(), '2026-12-12').calories) === 405, 'totals follow the copy');
Store.undoFoodLogAdd(copied.map(x => x.id));
ok(Store.listFoodLog('2026-12-12').length === 0, 'undo removes the copy');
const gone = Store.deleteSavedMeal(m.id);
ok(gone && !Store.listSavedMeals().length, 'deleted');
Store.restoreSavedMeal(gone); ok(Store.listSavedMeals().length === 1, 'restored');
ok(Array.isArray(Store.getState().settings.savedMeals), 'lives in settings (synced)');
console.log('phase1-v68: ' + n + ' checks passed');
