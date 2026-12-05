// v63: slim nutrition page — daily macro summary, library actions live in
// «מה אכלת?», protein/calorie/notes/metrics/recent-days and the library
// section are gone from this page. Body metrics stay editable from progress.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }

const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const start = ui.indexOf('  function renderNutrition()');
const end = ui.indexOf('  function renderMetricsPills', start);
assert(start >= 0 && end > start, 'renderNutrition found');
const fn = ui.slice(start, end);
const sumStart = ui.indexOf('  function renderNutritionSummary(');
assert(sumStart >= 0 && sumStart < start, 'daily summary helper exists and is used on the page');
assert(/renderNutritionSummary\(date\)/.test(fn), 'summary sits on the nutrition page');
assert(/pageHead\('<h1>תזונה<\/h1>'\)/.test(fn) && /day-nav/.test(fn) && /menuFirstRunCta/.test(fn), 'keeps head, day nav, first-run CTA');
assert(/renderTodayMeals/.test(fn) && /renderQuickLog/.test(fn) && /renderFoodLogList/.test(fn) && /bump-water/.test(fn), 'keeps menu, quick log, food log, water');
assert(!/renderFoodsLibrary/.test(fn) && !/food-lib/.test(fn) && !/function renderFoodsLibrary/.test(ui), 'food library section is gone from the nutrition page');
assert(!/bump-protein/.test(fn) && !/bump-calories/.test(fn) && !/nutrition-field/.test(fn), 'protein and calorie cards are gone');
assert(!/ימים אחרונים/.test(fn) && !/מדדי גוף/.test(fn) && !/מה אכלתם, איך הרגשתם/.test(fn), 'recent days, body metrics and notes are gone');

assert(/\+ מאכל משלי/.test(ui) && /data-action="edit-food" data-id=""/.test(ui), '«מה אכלת?» has + מאכל משלי');
assert(/function libEditBtn/.test(ui) && /ql-lib-edit/.test(ui), '✎ edit on past picks and log rows that map to a library food');
assert(/ql-fav/.test(ui) && /Store\.findLibrary\(r\) \? '' :/.test(ui), '⭐ לספרייה stays only for log rows not already in the library');

const sumFn = ui.slice(sumStart, start);
assert(/nutritionOn/.test(sumFn) && /nutritionTargets/.test(sumFn), 'summary uses day totals and nutritionTargets');
assert(/hasCal = !!\(nt\.manual\.calories \|\| nt\.hasProfile\)/.test(sumFn), 'calories show a target when typed or computed from a profile (v64)');
assert(/שומן ≈ 27%/.test(sumFn), 'derived fat/carb targets are explained');

assert(/function renderProgress[\s\S]*data-action="open-metrics"/.test(ui), 'body metrics are editable from the progress page');
assert(/if \(action === 'bump-protein'\)/.test(ui), 'home still has the protein bump');

const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
assert(/\.nut-sum-row/.test(css) && /ql-lib-edit/.test(css) && /min-width:\s*44px/.test(css.slice(css.indexOf('ql-lib-edit'))), 'summary and 44px edit controls');

// targets math stays the existing engine helper
const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite,
  localStorage: { getItem: k => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } },
  navigator: {}
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
['js/config.js', 'js/engine.js'].forEach(f => vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }));
const E = ctx.FitEngine;
const derived = E.nutritionTargets({ settings: { dailyProteinTarget: 150 }, weights: [{ date: '2026-12-01', weight: 80 }] });
assert(derived.protein === 150 && derived.auto.calories && derived.auto.fat && derived.auto.carbs, 'empty calorie target is marked auto');
assert(derived.calories === 2400, '80 kg × 30 → 2400 kcal: ' + derived.calories);
assert(derived.fat === 70, 'fat ≈ 27% of kcal: ' + derived.fat);
assert(derived.carbs === 295, 'carbs are the remainder: ' + derived.carbs);
const set = E.nutritionTargets({ settings: { dailyProteinTarget: 160, dailyCalorieTarget: 2000, dailyFatTarget: 60, dailyCarbTarget: 200 } });
assert(set.protein === 160 && set.calories === 2000 && set.fat === 60 && set.carbs === 200 && !set.auto.calories && !set.auto.fat && !set.auto.carbs, 'explicit settings win');

console.log('app-v63: ' + n + ' checks passed');
