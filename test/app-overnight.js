// Overnight QA (v65): fast double taps must not fall through to what the first tap
// rendered (ghost taps), a double tap on «רשום סט» logs one set, the live dock is compact
// on short screens, the «מה אכלת?» title stays on one line.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');

// 1) the guard functions behave
const src = ui.slice(ui.indexOf('  function tapKey('), ui.indexOf('  function onClick('));
assert(src.length > 100 && /function isGhostTap/.test(src), 'tapKey/isGhostTap present before onClick');
const ctx = { ui: { renderGen: 0 }, Date: { now: () => ctx.t }, t: 1000 };
vm.createContext(ctx);
vm.runInContext(src + '\nthis.tapKey = tapKey; this.isGhostTap = isGhostTap;', ctx);
const btn = d => ({ dataset: d });
const ev = (trusted, target, x, y) => ({ isTrusted: trusted, target: target || {}, clientX: x == null ? 100 : x, clientY: y == null ? 200 : y });
const g = ctx.isGhostTap;
// first tap
assert(g(ev(true), btn({ action: 'save-food' })) === false, 'first tap passes');
ctx.ui.renderGen++; ctx.t += 60; // the first tap re-rendered; 60ms later a tap on another control
assert(g(ev(true), btn({ action: 'meal-toggle', mid: 'm1' })) === true, 'tap on a different control right after a re-render is dropped');
ctx.t += 400;
assert(g(ev(true), btn({ action: 'meal-toggle', mid: 'm1' })) === false, 'a tap 400ms later passes');
ctx.ui.renderGen++; ctx.t += 80;
assert(g(ev(true), btn({ action: 'meal-toggle', mid: 'm1' })) === false, 'repeating the same control (stepper) passes');
ctx.ui.renderGen++; ctx.t += 80;
assert(g(ev(true), btn({ action: 'eat-meal', mid: 'm2' })) === true, 'same action on another item (next meal) is dropped');
ctx.t += 80;
assert(g(ev(false), btn({ action: 'tab', tab: 'home' })) === false, 'synthetic clicks (scripts, tests) are never dropped');
ctx.t += 1000; g(ev(true), btn({ action: 'x' })); ctx.t += 50;
assert(g(ev(true), btn({ action: 'y' })) === false, 'no re-render in between → not a ghost');
ctx.t += 1000; g(ev(true), btn({ action: 'wc-more' })); ctx.ui.renderGen++; ctx.t += 250;
assert(g(ev(true, null, 160, 320), btn({ action: 'wc-undo' })) === false, 'a quick tap somewhere else (menu → item) passes');
ctx.ui.renderGen++; ctx.t += 50;
assert(g(ev(true, { id: 'overlay' }, 160, 320), null) === true, 'a ghost tap on the sheet backdrop does not close the sheet that just opened');
assert(/function render\(\) \{\n    ui\.renderGen = \(ui\.renderGen \|\| 0\) \+ 1;/.test(ui), 'render() bumps renderGen');
assert(/const btn = ev\.target\.closest\('\[data-action\]'\);\n    if \(isGhostTap\(ev, btn\)\)/.test(ui), 'onClick checks the guard first');

// 2) live-log ignores a second real tap within 0.7s
const ll = ui.slice(ui.indexOf("if (action === 'live-log') {"), ui.indexOf("if (action === 'live-log') {") + 400);
assert(/ev\.isTrusted && Date\.now\(\) - \(ui\.lastSetAt \|\| 0\) < 700\) return;/.test(ll), 'live-log double-tap guard');

// 3) CSS: compact live dock on short screens; one-line «מה אכלת?»
const mq = css.slice(css.indexOf('@media (max-height: 740px)'));
assert(mq && /\.live-dock \.step-col \{ display: grid;/.test(mq) && /\.live-dock \.step-btn \{ min-width: 52px; min-height: 52px;/.test(mq), 'short-screen live dock');
assert(/\.section-title\.ql-head h2 \{ white-space: nowrap;/.test(css) && /section-title ql-head/.test(ui), 'ql head title nowrap');
// 4) offline: the service-worker update check never leaves an unhandled rejection
const app = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf8');
assert(!/^\s*reg\.update\(\);/m.test(app) && /pr\.catch\(function \(\) \{\}\)/.test(app), 'reg.update() rejections are caught');
// 5) leaving the screen commits a pending undo (the toast no longer follows to the next tab)
assert(/function setTab\(tab\) \{[\s\S]{0,600}if \(ui\.tab !== tab\) commitPendingUndo\(\);/.test(ui), 'setTab commits a pending undo');
assert(/function openLive\(\) \{\n    commitPendingUndo\(\);/.test(ui), 'openLive commits a pending undo');
// 6) picking an exercise in the live list scrolls its card into view
const sel = ui.slice(ui.indexOf("if (action === 'live-select-ex') {"), ui.indexOf("if (action === 'live-select-ex') {") + 700);
assert(/document\.querySelector\('#main \.live-ex'\)/.test(sel) && /window\.scrollTo\(0, Math\.max\(0, window\.scrollY \+ top - 8\)\)/.test(sel), 'live-select-ex scrolls to the card');
console.log('app-overnight: ' + n + ' checks passed');
