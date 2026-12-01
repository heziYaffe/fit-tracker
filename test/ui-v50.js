// v50 UI fixes (static checks; the layout itself is verified in a browser by
// the QA suite): the fixed chat sheet's containing block, the memory editor
// not leaving the chat hidden, and the one-line meal card header.
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }

// 1. .main must not keep a transform after its entry animation (a transformed
//    ancestor turns position:fixed into "fixed to .main")
const main = /\n\.main \{([^}]*)\}/.exec(css)[1];
const anim = /animation:\s*([^;]+);/.exec(main)[1];
assert(/\bpage-enter\b/.test(anim) && !/\b(both|forwards)\b/.test(anim), '.main animation keeps no end state: ' + anim);
assert(!/transform|will-change|filter|contain/.test(main.replace(/\/\*[\s\S]*?\*\//g, '')), '.main itself has no containing-block properties');
const kf = /@keyframes page-enter \{([\s\S]*?)\n\}/.exec(css)[1];
assert(/to \{[^}]*transform: none/.test(kf), 'animation ends at no transform');
assert(/\.mc-sheet \{[^}]*position: fixed/.test(css), 'sheet is position:fixed');

// 2. mem-editing follows real focus, cleared on save/cancel/toggle and after every render
assert(/function syncMemEditing\(\)/.test(ui) && /paintSummaryPreview\(\);\s*syncMemEditing\(\);/.test(ui), 'render() re-syncs body.mem-editing');
['mem-toggle', 'mem-cancel', 'mem-save'].forEach(a => {
  const line = ui.split('\n').find(l => l.indexOf("action === '" + a + "'") >= 0);
  assert(line && /leaveMemoryText\(\)/.test(line), a + ' leaves the editor first');
});
assert(/function leaveMemoryText\(\)[\s\S]{0,400}classList\.remove\('mem-editing'\)/.test(ui), 'leaving clears the class');
const onChangeMem = /if \(el\.id === 'mem-text'\) \{([\s\S]*?)\n    \}/.exec(ui)[1];
assert(!/render\(\)/.test(onChangeMem) && /setTimeout\(saveMemoryInPlace/.test(onChangeMem), 'blur-save does not re-render (no focus pulled back)');
assert(/onChange\(function \(\) \{ if \(ui\.tab === 'nutrition' && !ui\.memQuiet\) render\(\)/.test(ui), 'quiet save skips the re-render');

// 4. meal card header: name + time (+ badge) in one row, macros on their own compact row
const card = /function mealDishCard\(meal, key, opts\) \{([\s\S]*?)\n  \}/.exec(ui)[1];
assert(/class="meal-title"><strong>/.test(card) && /class="meal-time"/.test(card) && card.indexOf('meal-time') < card.indexOf('meal-totals'), 'title row then macros row');
assert(!/class="kicker">' \+ esc\(meal\.time\)/.test(card), 'time no longer a block under the name');
assert(/\.meal-title \{[^}]*white-space: nowrap/.test(css) && /\.meal-head \.meal-totals \{[^}]*white-space: nowrap/.test(css), 'both rows nowrap');
assert(/\.meal-head \{ flex-direction: column/.test(css), 'stacked header');
// the macro line stays short enough for 375px (≈ 44 chars at 0.78rem)
const vm = require('vm');
const fn = /function mealMacroLine\(t\) \{[\s\S]*?\n  \}/.exec(ui)[0];
const ctx = {}; vm.runInNewContext(fn + '; this.f = mealMacroLine;', ctx);
const txt = ctx.f({ protein: 153.4, calories: 1779, carbs: 185, fat: 63, hasCarbs: true, hasFat: true }).replace(/<[^>]+>/g, '');
assert(txt === '153 חל׳ · 1779 קק״ל · 185 פחמ׳ · 63 שומן' && txt.length <= 44, 'compact macro line: ' + txt);
console.log('ui v50 tests passed (' + n + ' checks)');
