// v59 bug round: live workout survives closing the app (localStorage), sessionStorage migration,
// a hold stopped while the screen was locked still logs, stale-session duration, template / manual
// workout save rules, edited live workouts use the edited numbers, a skipped meal locks today's menu.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
function mkStore(obj) { return { getItem: k => (Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : null), setItem: (k, v) => { obj[k] = String(v); }, removeItem: k => { delete obj[k]; } }; }
function boot(lsMem, ssMem) {
  const ctx = { console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite, setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: mkStore(lsMem), sessionStorage: mkStore(ssMem), navigator: {} };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
  ['js/config.js', 'js/engine.js', 'js/store.js', 'js/live.js'].forEach(f => vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }));
  return ctx;
}
const KEY = 'hazi-fit-live-session';
// 1) the session lives in localStorage; a fresh launch (new sessionStorage) restores it
const ls = {}, ss1 = {};
let c = boot(ls, ss1);
c.FitLive.start({ type: 'push' }); c.FitLive.addExercise('לחיצת חזה'); c.FitLive.setDraft({ weight: 60, reps: 8 }); c.FitLive.logSet();
assert(ls[KEY] && !ss1[KEY], 'live session persisted to localStorage, not sessionStorage');
c = boot(ls, {}); // app killed and reopened
const r = c.FitLive.restore();
assert(r && r.exercises[0].sets.length === 1 && r.exercises[0].sets[0].weight === 60, 'restored after relaunch');
c.FitLive.discard();
assert(!ls[KEY], 'discard clears it');
// 2) migration: a session left in sessionStorage by v58 moves to localStorage
const ls2 = {}, ss2 = {};
ss2[KEY] = JSON.stringify({ id: 'live_1', date: '2026-12-01', type: 'full', startedAt: Date.now(), restSec: 90, currentEx: 0, exercises: [{ name: 'סקוואט', sets: [] }], draft: { weight: 20, reps: 8, secs: 45 } });
c = boot(ls2, ss2);
assert(c.FitLive.restore() && ls2[KEY] && !ss2[KEY], 'sessionStorage session migrated');
// 3) hold: stopped after the ready phase even if no tick ran (screen locked)
let t = 1000000;
c = boot({}, {});
c.FitLive.setClock(t);
c.FitLive.start({ type: 'core' }); c.FitLive.addExercise('פלאנק');
c.FitLive.startHold();
t += 3000 + 40000; c.FitLive.setClock(t); // no tickHold call in between
const row = c.FitLive.stopHold();
assert(row && row.secs === 40, 'hold logged 40s without ticks: ' + JSON.stringify(row));
// 4) a session left open for hours: duration = up to the last set
t = 5000000; c = boot({}, {}); c.FitLive.setClock(t);
c.FitLive.start({ type: 'push' }); c.FitLive.addExercise('לחיצת חזה'); c.FitLive.setDraft({ weight: 50, reps: 10 });
t += 30 * 60000; c.FitLive.setClock(t); c.FitLive.logSet();
t += 20 * 3600000; c.FitLive.setClock(t);
const w = c.FitLive.toWorkout();
assert(w && w.duration >= 30 && w.duration <= 35, 'stale session duration capped to the last set: ' + (w && w.duration));
// 4b) all exercises skipped → finish refuses (no empty workout)
c = boot({}, {});
c.FitStore.addTemplate({ name: 'A', type: 'push', exercises: [{ name: 'לחיצת חזה', sets: 2, repsMin: 8, repsMax: 10, weight: 60 }] });
c.FitLive.startFromTemplate(c.FitStore.getState().templates[0]);
c.FitLive.skipExercise(0);
assert(c.FitLive.finish() === null && !c.FitStore.getState().workouts.length && c.FitLive.getSession(), 'all-skipped workout not saved, session kept');
// 5) UI source rules
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const mc = fs.readFileSync(path.join(rootDir, 'js/menu-chat.js'), 'utf8');
assert(/collectTemplateDraft\(\); \/\/ v59: keep the typed template name/.test(ui), 'adding an exercise keeps the typed template name');
assert(/el\.id === 'tpl-name' && ui\.editingTemplate\) ui\.editingTemplate\.name = el\.value/.test(ui), 'template name synced while typing');
assert(/an exercise without a name is not saved/.test(ui), 'blank exercise names dropped from templates');
assert(/toast\('חסר שם לתרגיל'\)/.test(ui) && /toast\('הוסיפו תרגיל או משך אימון'\)/.test(ui), 'manual workout: no nameless rows, no empty workout');
assert(/if \(!same\) delete ex\.setLogs/.test(ui) && /_o: \{ sets: e\.sets/.test(ui), 'edited live workout drops stale set logs');
assert(/localStorage\.setItem\(CARDIO_SESSION_KEY/.test(ui), 'cardio session survives closing the app');
assert(/m\.status === 'skipped'; \}\)\); \}/.test(mc), 'a skipped meal locks today like eaten');
// 6) engine: without setLogs the edited numbers count
const E = c.FitEngine;
const ex = { name: 'לחיצת חזה', sets: 2, reps: 8, weight: 80 };
assert(E.expandSets(ex).every(s => s.weight === 80) && E.expandSets(Object.assign({}, ex, { setLogs: [{ weight: 60, reps: 8 }] }))[0].weight === 60, 'expandSets: logs win only when present');
console.log('app-v59: ' + n + ' checks passed');
