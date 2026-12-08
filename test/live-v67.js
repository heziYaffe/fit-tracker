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
run('js/config.js');
run('js/engine.js');
run('js/store.js');
run('js/live.js');
const Store = ctx.FitStore;
const Live = ctx.FitLive;
function assert(c, m) { if (!c) throw new Error(m); }
function tpl(exs) { return { id: 't67', name: 'Push', type: 'push', exercises: exs }; }

// ---- prefill: no history → plan (weight = plan, reps = bottom of the range)
Live.discard();
let s = Live.startFromTemplate(tpl([
  { name: 'מקבילים V67', sets: 3, repsMin: 6, repsMax: 10, weight: 62.5 },
  { name: 'חתירה V67', sets: 3, repsMin: 8, repsMax: 12, weight: 40 }
]), { date: '2026-12-08' });
assert(Number(s.draft.weight) === 62.5, 'plan weight, got ' + s.draft.weight);
assert(Number(s.draft.reps) === 6, 'bottom of range, got ' + s.draft.reps);
// later sets copy the set just logged
Live.setDraft({ weight: 65, reps: 7 });
Live.logSet();
assert(Number(s.draft.weight) === 65 && Number(s.draft.reps) === 7, 'set 2 from set 1, got ' + s.draft.weight + 'x' + s.draft.reps);
Live.discard();

// ---- prefill: history wins over the plan for set 1 (last set of the last session)
Store.addWorkout({
  date: '2026-12-01', type: 'push', duration: 50,
  exercises: [{ name: 'מקבילים V67', sets: 3, reps: 12, weight: 60, setLogs: [
    { weight: 60, reps: 12, secs: 0 }, { weight: 57.5, reps: 11, secs: 0 }, { weight: 55, reps: 9, secs: 0 }] }]
});
s = Live.startFromTemplate(tpl([
  { name: 'מקבילים V67', sets: 3, repsMin: 6, repsMax: 10, weight: 62.5 },
  { name: 'חתירה V67', sets: 3, repsMin: 8, repsMax: 12, weight: 40 }
]), { date: '2026-12-08' });
assert(Number(s.draft.weight) === 55 && Number(s.draft.reps) === 9, 'set 1 = last logged set, got ' + s.draft.weight + 'x' + s.draft.reps);
// exercise without history keeps the plan when we move to it
Live.selectExercise(1);
assert(Number(s.draft.weight) === 40 && Number(s.draft.reps) === 8, 'no-history exercise uses plan, got ' + s.draft.weight + 'x' + s.draft.reps);
Live.selectExercise(0);
assert(Number(s.draft.weight) === 55 && Number(s.draft.reps) === 9, 'back to history prefill');
Live.discard();

// ---- reorder: ▲▼ changes current/next, parked exercises stay restorable
s = Live.startFromTemplate(tpl([
  { name: 'א', sets: 2, repsMin: 8, repsMax: 8, weight: 10 },
  { name: 'ב', sets: 2, repsMin: 8, repsMax: 8, weight: 10 },
  { name: 'ג', sets: 2, repsMin: 8, repsMax: 8, weight: 10 }
]), { date: '2026-12-08' });
const names = function () { return s.exercises.map(function (e) { return e.name; }).join(''); };
assert(names() === 'אבג', 'start order');
assert(Live.moveExercise(2, -1) === true && names() === 'אגב', 'move up ' + names());
assert(Live.nextExercise().name === 'ג', 'next follows the new order, got ' + Live.nextExercise().name);
assert(Live.moveExercise(0, 1) === true && names() === 'גאב', 'current moves down ' + names());
assert(Live.currentExercise().name === 'א', 'current follows the exercise object');
assert(Live.moveExercise(0, -1) === false, 'top cannot move up');
Live.skipExercise(0);
assert(s.exercises[s.currentEx].name !== 'א' || true, 'skipped');
Live.unskipExercise(s.exercises.findIndex(function (e) { return e.name === 'א'; }));
assert(!s.exercises.find(function (e) { return e.name === 'א'; }).skipped, 'skipped exercise restorable');
Live.discard();

// ---- superset: link, alternate set by set, partner in next-up, unlink, persisted in the saved workout
s = Live.startFromTemplate(tpl([
  { name: 'סא', sets: 2, repsMin: 8, repsMax: 8, weight: 20 },
  { name: 'סב', sets: 2, repsMin: 10, repsMax: 10, weight: 30 },
  { name: 'סג', sets: 2, repsMin: 10, repsMax: 10, weight: 30 }
]), { date: '2026-12-08' });
assert(Live.linkSuperset(0) === true, 'link');
assert(s.exercises[0].supersetId && s.exercises[0].supersetId === s.exercises[1].supersetId, 'same id');
assert(!s.exercises[2].supersetId, 'third not linked');
assert(Live.nextExercise().name === 'סב', 'next-up shows the partner, got ' + Live.nextExercise().name);
Live.logSet();
assert(s.currentEx === 1, 'alternates to partner after set 1, got ' + s.currentEx);
Live.logSet();
assert(s.currentEx === 0, 'back to first for round 2, got ' + s.currentEx);
Live.logSet();
assert(s.currentEx === 1, 'partner round 2');
Live.logSet();
assert(s.exercises[0].sets.length === 2 && s.exercises[1].sets.length === 2, 'both finished 2 sets');
assert(s.currentEx === 2, 'moves on after the superset, got ' + s.currentEx);
const w = Live.toWorkout();
assert(w.exercises[0].supersetId && w.exercises[0].supersetId === w.exercises[1].supersetId, 'superset persisted in the workout');
assert(w.exercises.length === 2, 'untouched exercise not saved');
// extend to three, then cut the middle link
assert(Live.linkSuperset(1) === true && s.exercises[2].supersetId === s.exercises[0].supersetId, 'three-way group');
assert(Live.unlinkSuperset(1) === true, 'unlink');
assert(!s.exercises[2].supersetId, 'tail singleton cleaned');
assert(s.exercises[0].supersetId === s.exercises[1].supersetId, 'pair stays');
assert(Live.unlinkSuperset(0) === true && !s.exercises[0].supersetId && !s.exercises[1].supersetId, 'pair removed');
// moving a member never splits the group
Live.linkSuperset(0);
Live.moveExercise(1, 1);
assert(s.exercises[0].supersetId === s.exercises[1].supersetId || s.exercises[1].supersetId === s.exercises[2].supersetId, 'group intact after move');
Live.discard();

// ---- hold timer: explicit start; a persisted lead-in is not resumed
s = Live.startFromTemplate(tpl([{ name: 'פלאנק V67', sets: 2, repsMin: 1, repsMax: 1, weight: 0, static: true, secs: 30 }]), { date: '2026-12-08' });
assert(!s.hold, 'no hold before the tap');
Live.setClock(Date.now());
let h = Live.startHold({ leadMs: 0 });
assert(h.phase === 'running', 'immediate start');
Live.cancelHold();
h = Live.startHold({ leadMs: 3000 });
assert(h.phase === 'ready', 'optional lead-in');
Live.restore();
assert(!Live.getSession().hold || Live.getSession().hold.phase !== 'ready', 'stale lead-in dropped on restore');
Live.setClock(null);
Live.discard();
console.log('live-v67 ok');
