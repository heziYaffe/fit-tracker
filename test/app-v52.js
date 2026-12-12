// v52: menu chat (per-slot undo, change lines, «יחולו ממחר», compact view),
// food (plant milks, grams edit on a logged food), baseline vs PR, charts with
// one point, demo card / manual builder / memory card placement, toast.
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
['js/config.js', 'js/engine.js', 'js/store.js', 'js/food.js', 'js/menu-chat.js', 'js/charts.js', 'js/live.js'].forEach(run);
const Store = ctx.FitStore, MC = ctx.FitMenuChat, F = ctx.FitFood, E = ctx.FitEngine, Ch = ctx.FitCharts, Live = ctx.FitLive;
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
const J = x => JSON.parse(JSON.stringify(x));
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');

// ---- food: plant milks; grams edit on a logged food ----
const P = t => F.parse(t).map(i => i.dbId + ':' + i.grams).join(' ');
assert(P('כוס חלב סויה') === 'soymilk:240', 'soy milk is not cow milk: ' + P('כוס חלב סויה'));
assert(P('חלב שיבולת שועל') === 'oatmilk:240' && P('2 כוסות חלב שקדים') === 'almondmilk:480', 'oat / almond milk');
assert(P('שיבולת שועל') === 'oats:50' && P('כוס חלב') === 'milk:240' && P('100 גרם שקדים') === 'almonds:100', 'oats / milk / almonds unchanged');
assert(!F.byId.soymilk.tags.includes('dairy') && !F.byId.almondmilk.tags.includes('dairy'), 'plant milks are not dairy');
const day = '2026-12-02';
const rows = Store.addFoodLog(day, F.parse('2 כוסות חלב סויה'));
const before = J(E.nutritionOn(Store.getState(), day));
const upd = Store.updateFoodLogGrams(rows[0].id, 240);
const after = E.nutritionOn(Store.getState(), day);
assert(upd && upd.grams === 240 && upd.calories === 79, 'logged row rescaled: ' + JSON.stringify(upd));
assert(before.calories - after.calories === 79 && Math.abs(before.protein - after.protein - 7) < 0.2, 'day totals follow: ' + before.calories + '→' + after.calories);
assert(Store.updateFoodLogGrams(rows[0].id, 0) === null && Store.updateFoodLogGrams('nope', 100) === null, 'bad grams / id ignored');
assert(/data-log-grams="/.test(ui) && /el\.dataset\.logGrams != null/.test(ui), 'logged rows have a grams field wired to updateFoodLogGrams');
assert(/class="ql-understood"/.test(ui) && /data-action="ql-step"/.test(ui), 'parse shows "what I understood" + gram steppers before adding');

// ---- PR vs baseline ----
const st = { settings: Store.getState().settings, workouts: [], nutrition: [], templates: [], metrics: [], weights: [] };
const first = E.setIsPR(st, 'לחיצת כתפיים', 30, 8);
assert(!first.isPR && first.baseline, 'never done → baseline, not a PR');
st.workouts.push({ id: 'w1', date: '2026-11-20', exercises: [{ name: 'לחיצת כתפיים', weight: 30, reps: 8, sets: 3 }] });
assert(E.setIsPR(st, 'לחיצת כתפיים', 32.5, 8).isPR && !E.setIsPR(st, 'לחיצת כתפיים', 32.5, 8).baseline, 'beat the baseline → PR');
const stats = E.exerciseStats(E.sessionsForExercise(st, 'לחיצת כתפיים'));
assert(stats.totalPRs === 0 && stats.sessions[0].isBaseline, 'exercise screen: first session is בסיס');
Live.start({ date: '2026-12-02' });
Live.addExercise('הרחקת כתפיים');
Live.setDraft({ weight: 8, reps: 12 }); Live.logSet();
Live.setDraft({ weight: 10, reps: 10 }); Live.logSet();
const sum = Live.finish();
assert(sum.prs.length === 0 && sum.baselines.length === 1 && sum.baselines[0].weight === 10, 'summary: baseline line, no PR: ' + JSON.stringify(sum.baselines));
assert(/<h2>נקבע בסיס<\/h2>/.test(ui), 'summary shows «נקבע בסיס»');

// ---- charts: one point ----
const one = Ch.barChart({ labels: ['1.12'], values: [1000] });
assert(/class="chart-dot"/.test(one) && !/<rect /.test(one), 'one bar value → a dot');
const two = Ch.barChart({ labels: ['a', 'b'], values: [5, 7] });
const ws = [...two.matchAll(/<rect [^>]*width="([\d.]+)"/g)].map(m => Number(m[1]));
assert(ws.length === 2 && ws.every(w => w <= 40), 'few bars stay narrow: ' + ws);
const line1 = Ch.lineChart({ labels: ['x'], values: [70] });
const cx = /<circle cx="([\d.]+)"/.exec(line1);
assert(cx && Number(cx[1]) > 100, 'single line point centred, not on the edge: ' + (cx && cx[1]));

// ---- menu chat ----
Store.updateSettings({ dailyProteinTarget: 160, dailyCalorieTarget: 2400 });
MC.setMemoryText('');
const script = [];
MC.setProvider(function (body) { const s = script.shift(); return typeof s === 'function' ? s(body) : s; });
const day1 = [
  { name: 'בוקר', time: '08:00', dish: 'שקשוקה', foods: [{ dbId: 'egg', grams: 150 }, { dbId: 'wbread', grams: 60 }, { dbId: 'tomato', grams: 120 }] },
  { name: 'צהריים', time: '13:00', dish: 'עוף ואורז', foods: [{ dbId: 'chicken', grams: 180 }, { dbId: 'rice', grams: 200 }, { dbId: 'salad', grams: 150 }] },
  { name: 'ערב', time: '20:00', dish: 'חביתה', foods: [{ dbId: 'omelet', grams: 120 }, { dbId: 'pita', grams: 80 }, { dbId: 'salad', grams: 150 }] }
];
(async function () {
  script.push({ reply: 'בניתי.', action: 'build', meals: day1 });
  await MC.send('תבנה', { fresh: true });
  assert(MC.activeChanges() === 1, 'one change');
  // change breakfast and dinner in one reply
  script.push(function (body) {
    const m = J(body.current);
    m[0] = { name: 'בוקר', time: '08:00', dish: 'יוגורט וגרנולה', foods: [{ dbId: 'proyogurt', grams: 200 }, { dbId: 'oats', grams: 40 }] };
    m[2] = { name: 'ערב', time: '20:00', dish: 'סלמון ובטטה', foods: [{ dbId: 'salmon', grams: 150 }, { dbId: 'sweetpotato', grams: 200 }] };
    return { reply: 'החלפתי.', action: 'edit', meals: m };
  });
  const msg = await MC.send('בוקר וערב אחרים');
  const ch = MC.change(msg.change);
  const lines = MC.changeLines(ch);
  assert(lines.length === 2 && lines[0].name === 'בוקר' && lines[0].from === 'שקשוקה' && lines[0].to === 'יוגורט וגרנולה', 'change lines: ' + JSON.stringify(lines));
  assert(lines[1].name === 'ערב' && lines[1].from === 'חביתה' && lines[1].to === 'סלמון ובטטה', 'dinner line');
  // undo only dinner
  const r = MC.undoSlot(ch.id, 'ערב');
  const cur = MC.currentMeals();
  assert(r.ok && cur.find(m => m.name === 'ערב').dish === 'חביתה' && cur.find(m => m.name === 'בוקר').dish === 'יוגורט וגרנולה', 'undo one slot leaves the other');
  assert(!ch.undone && MC.changeLines(ch)[1].undone && !MC.changeLines(ch)[0].undone, 'line marked undone, change still open');
  assert(!MC.undoSlot(ch.id, 'ערב').ok, 'second undo of the same slot refused');
  const r2 = MC.undoChange(ch.id);
  assert(r2.ok && MC.currentMeals().find(m => m.name === 'בוקר').dish === 'שקשוקה' && ch.undone, 'the rest of the change undone');
  // today locked once a meal is eaten
  assert(MC.todayLocked() === false, 'nothing eaten → applies today');
  const today = E.todayISO();
  const dm = Store.getDayMenu(today);
  dm.meals[0].status = 'eaten';
  assert(MC.todayLocked() === true, 'eaten → changes from tomorrow');

  // ---- UI source checks ----
  assert(/'ערב: X|data-action="mc-undo-slot"/.test(ui) && /esc\(l\.from\) \+ ' ← ' \+ esc\(l\.to\)/.test(ui), 'change note: «slot: X ← Y» with its own ביטול');
  assert(/title: 'לבטל את כל השינויים\?'/.test(ui), 'undo-all asks first');
  assert(/לא הצלחתי לענות כרגע\./.test(ui) && !/ה-AI לא הצליח לענות\. ' \+ esc/.test(ui), 'one clear error line (no "AI failed. AI unavailable.")');
  assert(/השינויים יחולו ממחר/.test(ui) && /class="mc-banner"/.test(ui), '«יחולו ממחר» banner');
  // v68: the menu is optional — the big first-run CTA became a compact «בניית תפריט» row (menuToggleRow)
assert(/function menuFirstRunCta/.test(ui) && /function menuToggleRow/.test(ui), 'compact optional-menu row');
  assert(!/data-action="new-menu"/.test(ui) && !/בנייה ידנית/.test(ui), 'no manual menu builder entry');
  const today2 = /function renderTodayMeals\(date\) \{([\s\S]*?)\n  \}/.exec(ui)[1];
  assert(!/renderMemoryCard\(\)/.test(today2), 'memory card only in the chat');
  assert(/ui\.nutritionDate = E\.todayISO\(\);[\s\S]{0,200}getElementById\('today-menu'\)/.test(ui) && /'התפריט עודכן'/.test(ui), '«סיום» → today\'s menu + toast');
  assert(/compact: true/.test(ui) && /class="mc-stats"/.test(ui) && /<b dir="ltr">/.test(ui), 'compact rows, one stats line, LTR fractions');
  assert(/function scrollToChangedMeal/.test(ui), 'auto-scroll to the changed meal');
  assert(/body\.mc-typing \.mem-card/.test(css), 'memory card folds while typing');
  ['\\.mc-handle \\{ min-height: 44px', '\\.mc-chips \\.chip \\{ min-height: 44px', '\\.mc-send \\{ min-height: 44px', '\\.mc-note \\.linkish \\{ min-height: 44px', '\\.btn\\.sm \\{ min-height: 44px'].forEach(re =>
    assert(new RegExp(re).test(css), 'tap target ' + re));
  assert(/function signedInNow/.test(ui) && /signedInNow\(\) \? '' : '<section class="card demo-cta"><h2>נתוני דמו/.test(ui) && /isDemoMode\(\) \|\| signedInNow\(\)/.test(ui), 'demo-data card hidden when signed in');
  assert(/\.toast:not\(\.has-undo\):not\(\.xp\) \{\s*top:/.test(css) && /1900\);/.test(ui), 'toast short, at the top');
  console.log('app v52 tests passed (' + n + ' checks)');
})().catch(e => { console.error(e); process.exit(1); });
