// v57: decluttered menu chat — rare actions behind ⋯, memory as an icon, flat meal rows,
// ↺ undo (labelled, 44px) only on the latest reply, suggestion-only chips, no duplicate «ממחר» note.
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
['mc-undo', 'mc-undo-all', 'mc-new', 'mc-fresh'].forEach(a => assert(new RegExp('class="mc-more-item" data-action="' + a + '"').test(ui), '⋯ menu has ' + a));
assert(/data-action="mc-more"[^>]*aria-label="עוד פעולות"/.test(ui), '⋯ has a label');
assert(/mc-mem-btn[^>]*data-action="mem-toggle"[^>]*aria-label="מה אני יודע עליך/.test(ui), 'memory icon opens the editor, labelled');
assert(/\(ui\.memOpen \? renderMemoryCard\(\) : ''\)/.test(ui), 'memory card only when opened');
assert(!/data-action="mc-fresh">תפריט חדש מאפס<\/button>' : ''\) \+/.test(ui) && /M\.chips\(\)\.slice\(0, 3\)/.test(ui), 'chips: suggestions only, at most 3');
assert(/const chips = avail && !busy && open \?/.test(ui), 'no chips while the sheet is collapsed');
assert(!/badge: hl\[i\] === 'fresh' \? 'עודכן'/.test(ui), 'no «עודכן» badge');
const ic = (ui.match(/class="mc-undo-ic"[^>]*>/g) || []);
assert(ic.length >= 2 && ic.every(t => /aria-label="ביטול/.test(t)), '↺ buttons are labelled');
assert(/canUndo \? '<button type="button" class="mc-undo-ic" data-action="mc-undo-slot"/.test(ui) && /canUndo \? '<button type="button" class="mc-undo-ic" data-action="mc-mem-undo"/.test(ui), '↺ only on the latest reply');
assert(/\.mc-undo-ic \{[^}]*width: 44px; height: 44px/.test(css), '↺ tap target 44×44');
assert(/\.meal-card\.compact \.meal-dish \{[^}]*min-height: 44px/.test(css) && /\.mc-chips \.chip \{[^}]*min-height: 44px; padding: 4px 12px/.test(css) && /\.mc-handle \{ min-height: 44px; padding: 10px/.test(css), 'other tap targets stay 44px');
assert(/!\(M\.todayLocked && M\.todayLocked\(\)\)\) extra \+= '<div class="mc-note muted">השינויים יחולו ממחר/.test(ui), 'no «ממחר» note under the reply while the banner says it');
assert(/if \(Date\.now\(\) - \(ui\.pendingUndo\.at \|\| 0\) < 800\) return;\s*commitPendingUndo\(\);/.test(ui) && /timer: 0, at: Date\.now\(\)/.test(ui), 'a later message is not swallowed by a pending undo toast');
console.log('app-v57: ' + n + ' checks passed');
