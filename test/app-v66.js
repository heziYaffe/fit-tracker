// v66: the user-visible app name is Stride. Storage keys, cache prefix and the
// backup format id stay fit-tracker / hazi-fit, so existing installs keep working.
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }

const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const manifest = fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8');
const sw = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const summary = fs.readFileSync(path.join(rootDir, 'js/summary.js'), 'utf8');
const notify = fs.readFileSync(path.join(rootDir, 'js/notify.js'), 'utf8');
const config = fs.readFileSync(path.join(rootDir, 'js/config.js'), 'utf8');
const food = fs.readFileSync(path.join(rootDir, 'js/food.js'), 'utf8');
const store = fs.readFileSync(path.join(rootDir, 'js/store.js'), 'utf8');
const app = fs.readFileSync(path.join(rootDir, 'js/app.js'), 'utf8');
const version = JSON.parse(fs.readFileSync(path.join(rootDir, 'version.json'), 'utf8'));

assert(/<title>Stride — מעקב אימונים ותזונה<\/title>/.test(html), 'document title');
assert(/apple-mobile-web-app-title" content="Stride"/.test(html), 'iOS home-screen title');
assert(!/content="פיט"/.test(html) && !/<title>פיט/.test(html), 'old name gone from html');
assert(/"name": "Stride — מעקב אימונים ותזונה"/.test(manifest), 'manifest name');
assert(/"short_name": "Stride"/.test(manifest), 'manifest short_name');
assert(!/"פיט"/.test(manifest), 'old name gone from manifest');
assert(/data\.title \|\| 'Stride'/.test(sw) && /payload\.title \|\| 'Stride'/.test(sw), 'notification fallback in sw');
assert(/note\.title \|\| 'Stride'/.test(notify), 'notification fallback in notify');
assert(/סיכום שבועי · Stride/.test(summary), 'weekly share text');
assert(/ctx\.fillText\('Stride', w - 80, 110\)/.test(ui), 'share-image watermark');
assert(/\? 'stride-demo-' : 'stride-backup-'/.test(ui), 'export filenames');
assert(version.version === '66' && version.cache === 'fit-tracker-v66', 'version.json');
assert(/const APP_VERSION = '66'/.test(config), 'APP_VERSION');
assert(/const CACHE = 'fit-tracker-v66'/.test(sw), 'sw cache name keeps the fit-tracker prefix');

// leftovers that must NOT change
assert(/const STORAGE_KEY = 'hazi-fit-v1'/.test(config), 'storage key unchanged');
assert(/app: 'fit-tracker'/.test(store), 'backup format id unchanged (import of old files)');
assert(/indexOf\('fit-tracker'\) === 0/.test(app), 'cache-clear still matches fit-tracker-*');
assert(/FitTracker\/66 \(github heziYaffe\)/.test(food), 'Open Food Facts UA keeps FitTracker, version bumped');
assert(/heziyaffe\.github\.io\/fit-tracker/.test(ui) && /heziyaffe\.github\.io\/fit-tracker/.test(summary), 'public URL unchanged');

console.log('app-v66: ' + n + ' checks passed');
