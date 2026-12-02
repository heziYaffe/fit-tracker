// v51 whole-app pass: food-text parsing fixes, no hardcoded user name, one PR
// line per exercise in the workout summary, protein target never saved as 0,
// RTL fixes (chart axis direction, LTR numbers with latin units), input styling,
// home sleep ring falls back to hours.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, parseFloat, isFinite, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
  localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, navigator: {}
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
function run(f) { vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }); }
['js/config.js', 'js/engine.js', 'js/store.js', 'js/food.js', 'js/live.js'].forEach(run);
const F = ctx.FitFood, C = ctx.FitConfig || ctx.FitC, Live = ctx.FitLive;
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
const P = t => F.parse(t).map(i => i.unmatched ? '?' : i.dbId + ':' + i.grams).join(' ');

// 1. "X ו2 Y": the second item used to vanish into the first one's quantity
assert(P('אורז ו2 ביצים') === 'rice:150 egg:100', 'rice + 2 eggs: ' + P('אורז ו2 ביצים'));
assert(P('קוטג ו2 ביצים') === 'cottage:120 egg:100', 'cottage + 2 eggs: ' + P('קוטג ו2 ביצים'));
assert(P('2 ביצים ופרוסת לחם מלא') === 'egg:100 wbread:30', 'unchanged: eggs + bread');
assert(P('אורז וחצי') === 'rice:225', 'unchanged: "וחצי" is a quantity');
// 2. half/whole containers, not spoons
assert(P('חצי קוטג׳') === 'cottage:125', 'half a cottage container: ' + P('חצי קוטג׳'));
assert(P('2 קוטג') === 'cottage:500', 'two containers');
assert(P('2 כפות קוטג') === 'cottage:60', 'spoons when said');
assert(P('קוטג') === 'cottage:120', 'default portion unchanged');
assert(P('חצי גבינה לבנה') === 'whitecheese:125', 'half a white cheese tub');
// 3. counted pieces, not servings
assert(P('10 שקדים') === 'almonds:12', '10 almonds = 12g, not 280g: ' + P('10 שקדים'));
assert(P('10 תותים') === 'strawberries:120', '10 strawberries: ' + P('10 תותים'));
assert(P('5 ענבים') === 'grapes:25', '5 grapes');
assert(P('30 שקדים') === 'almonds:30' && P('שקדים') === 'almonds:28' && P('חופן שקדים') === 'almonds:28', 'grams / default / handful unchanged');
assert(P('200 גרם חזה עוף') === 'chicken:200' && P('2 חזה עוף') === 'chicken:300', 'other foods unchanged');

// 4. no hardcoded owner name for a new user
const cfg = fs.readFileSync(path.join(rootDir, 'js/config.js'), 'utf8');
assert(/displayName: ''/.test(cfg) && !/displayName: 'Hazi'/.test(cfg), 'default display name is empty');
assert(ctx.FitStore.getState().settings.displayName === '', 'fresh state has no name');
assert(ctx.FitEngine.homeGreeting ? !/Hazi/.test(JSON.stringify(ctx.FitEngine.homeGreeting(ctx.FitStore.getState(), new Date()))) : true, 'greeting has no name');

// 5. live summary: one PR line per exercise (the last record set), types merged
// (v52: a first-ever session is a baseline, so give both exercises a history)
ctx.FitStore.addWorkout({ date: '2026-11-28', exercises: [{ name: 'לחיצת חזה', weight: 55, reps: 8, sets: 3 }, { name: 'סקוואט', weight: 70, reps: 5, sets: 3 }] });
Live.start({ date: '2026-12-01' });
Live.addExercise('לחיצת חזה');
Live.setDraft({ weight: 60, reps: 8 }); Live.logSet();
Live.setDraft({ weight: 65, reps: 8 }); Live.logSet();
Live.addExercise('סקוואט');
Live.setDraft({ weight: 80, reps: 5 }); Live.logSet();
const sum = Live.finish();
assert(sum && sum.prs.length === 2, 'two exercises → two PR lines: ' + JSON.stringify(sum && sum.prs));
const bench = sum.prs.find(p => p.name === 'לחיצת חזה');
assert(bench.weight === 65 && bench.reps === 8, 'the later set is the record');

// 6. UI source checks (no DOM harness in this repo; layout verified in the browser QA)
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
assert(/key === 'dailyProteinTarget' && num <= 0\)\) \{ render\(\); return; \}/.test(ui) && /val === '' \|\|/.test(ui), 'empty/0 protein target rejected and field restored');
assert(/\.chart-svg \{ direction: ltr; \}/.test(css), 'chart text laid out LTR (y-axis labels were clipped in RTL)');
assert(/function widgetNumHtml/.test(ui) && /dir="ltr" class="num-ltr"/.test(ui), 'latin-unit numbers isolated LTR ("% 85.7" fix)');
assert(/ltr\(changeShort\(stats\.volumeChange\)\)/.test(ui) && /class="trend-delta ' \+ cls \+ '" dir="ltr"/.test(ui), 'signed % deltas LTR ("28%-" fix)');
assert(/input\[type="search"\], input\[type="email"\], input\[type="password"\]/.test(css), 'search / email / password inputs styled');
assert(/const hasSleep = sleepP != null \|\| sleepHrs != null;/.test(ui), 'sleep ring falls back to hours');
// every shipped script parses (a duplicate const in ui.js once blanked the app)
const { execFileSync } = require('child_process');
fs.readdirSync(path.join(rootDir, 'js')).filter(f => f.endsWith('.js')).forEach(f => {
  try { execFileSync(process.execPath, ['--check', path.join(rootDir, 'js', f)], { stdio: 'pipe' }); assert(true); }
  catch (e) { assert(false, 'syntax error in js/' + f + ': ' + String(e.stderr || e.message).split('\n').slice(0, 5).join(' ')); }
});
console.log('app v51 tests passed (' + n + ' checks)');
