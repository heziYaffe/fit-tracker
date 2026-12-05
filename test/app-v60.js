// v60: iOS must not zoom on focus (inputs >= 16px), the AI plan sheet stays
// put when a request finishes or a spurious popstate fires, bodyweight PRs
// are not shown as 0×N.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }

const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const ai = fs.readFileSync(path.join(rootDir, 'js/ai.js'), 'utf8');
const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

// 1) viewport meta does not disable zoom (that is not how we fix iOS auto-zoom)
const vp = (html.match(/<meta name="viewport" content="([^"]+)"/) || [])[1] || '';
assert(vp && !/user-scalable\s*=\s*no/i.test(vp) && !/maximum-scale\s*=\s*1(\.0)?\b/i.test(vp), 'viewport stays zoomable: ' + vp);

// 2) CSS: no input/textarea/select font-size under 16px
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
const bad = [];
const re = /([^{}]+)\{([^}]+)\}/g;
let m;
while ((m = re.exec(stripped))) {
  const sel = m[1];
  const body = m[2];
  if (!/\b(input|textarea|select)\b/.test(sel)) continue;
  const sizes = [];
  const fs = body.match(/font-size\s*:\s*([^;]+)/);
  if (fs) sizes.push(fs[1].trim());
  const sh = body.match(/(?:^|;)\s*font\s*:\s*([^;]+)/);
  if (sh && !/inherit|initial|unset/i.test(sh[1])) {
    const part = sh[1].match(/(\d+(?:\.\d+)?)(px|rem|em)\b/);
    if (part) sizes.push(part[0]);
  }
  sizes.forEach(function (v) {
    let px = NaN;
    if (/px$/i.test(v)) px = parseFloat(v);
    else if (/(rem|em)$/i.test(v)) px = parseFloat(v) * 16;
    if (!isNaN(px) && px < 16) bad.push(sel.trim().replace(/\s+/g, ' ').slice(0, 120) + ' -> ' + v);
  });
}
assert(!bad.length, 'form control font-size under 16px:\n' + bad.join('\n'));
assert(/input\[type="text"\][\s\S]*font-size:\s*16px/.test(css) && /textarea,\s*select\s*\{[\s\S]*font-size:\s*16px/.test(css), 'global 16px rule for text fields');

// 3) AI plan sheet structure + draft persistence
assert(/class="sheet aip-sheet"/.test(ai) && /class="aip-compose"/.test(ai) && /class="aip-body"/.test(ai), 'plan sheet splits plan and compose');
assert(/esc\(p\.ask \|\| ''\)/.test(ai), 'מה לשנות? keeps the typed text across renders');
assert(/body\.kb-open \.overlay/.test(css) && /--vv-top/.test(css) && /--vv-top/.test(ui), 'sheets pin to the visual viewport when the keyboard is open');

// 4) modal history: ignore iOS spurious popstate, don't re-push, don't drag from fields
assert(/ev\.state && ev\.state\.fitModal && ev\.state\.fitModal === ui\.modal\.gen/.test(ui), 'popstate ignored when still on the modal entry');
assert(/history\.pushState\(\{ fitModal: gen/.test(ui) && /if \(!already\)/.test(ui), 'one history entry per modal session');
assert(/fromControl\(ev\.target\)/.test(ui) && /closest\('input, textarea, select/.test(ui), 'sheet drag ignores typing in a field');
assert(/kb-open'\)\) return;/.test(ui) || /classList\.contains\('kb-open'\)/.test(ui), 'sheet drag and backdrop ignore keyboard-open');

// 5) bodyweight PR/baseline line uses setShort (not raw 0×5)
assert(/prLine/.test(ui) && /setShort\(\{ weight: p\.weight, reps: p\.reps, secs: p\.secs \}/.test(ui), 'live summary uses setShort for PRs');
assert(!/p\.weight \+ '×' \+ p\.reps/.test(ui), 'no raw weight×reps in the live summary');

// 6) setShort itself: pull-ups / bodyweight sets
const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite,
  localStorage: { getItem: k => (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } },
  sessionStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
  navigator: {}, setTimeout, clearTimeout
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible', getElementById: function () { return null; }, documentElement: { style: { setProperty: function () {} }, classList: { toggle: function () {} } }, body: { classList: { toggle: function () {}, contains: function () { return false; }, add: function () {}, remove: function () {} } }, querySelector: function () { return null; }, querySelectorAll: function () { return []; } };
['js/config.js', 'js/engine.js'].forEach(f => vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }));
assert(ctx.FitEngine.isBodyweightName('מתח') && ctx.FitEngine.isBodyweightName('שכיבות סמיכה'), 'bodyweight names detected');
console.log('app-v60: ' + n + ' checks passed');
