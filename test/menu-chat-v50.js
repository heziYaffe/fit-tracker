// v50 menu chat: fixed slot names, meals matched by slot (not position),
// «עודכן» only on meals whose content changed in the latest reply, stale
// badges cleared, per-message undo by slot (insert / remove / partial).
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const rootDir = path.join(__dirname, '..');
const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite, Promise, setTimeout, clearTimeout,
  localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } }
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
function run(f) { vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }); }
['js/config.js', 'js/engine.js', 'js/store.js', 'js/food.js', 'js/menu-chat.js'].forEach(run);
const Store = ctx.FitStore, MC = ctx.FitMenuChat;
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
const J = x => JSON.parse(JSON.stringify(x));

// ---- slot names ----
const S = MC.slotName;
[['בוקר', '08:00', 'בוקר'], ['ארוחת בוקר', '', 'בוקר'], ['ביניים בקר', '10:00', 'ביניים בוקר'], ['ארוחת ביניים בוקר', '10:30', 'ביניים בוקר'],
  ['בקר', '07:30', 'בוקר'], ['צהרים', '13:00', 'צהריים'], ['ארוחת צהריים', '', 'צהריים'], ['ביניים', '16:30', 'ביניים אחה״צ'],
  ['ביניים', '10:00', 'ביניים בוקר'], ['ביניים אחה"צ', '', 'ביניים אחה״צ'], ['ארוחת אחר הצהריים', '', 'ביניים אחה״צ'], ['נשנוש', '17:00', 'ביניים אחה״צ'],
  ['ערב', '20:00', 'ערב'], ['ארוחת ערב', '', 'ערב'], ['לפני השינה', '22:30', 'לפני השינה'], ['אחרי אימון', '19:00', 'אחרי אימון'],
  ['לפני אימון', '17:00', 'לפני אימון'], ['משהו', '13:10', 'צהריים'], ['משהו', '', null]
].forEach(([name, time, want]) => assert(S(name, time) === want, 'slot ' + name + ' ' + time + ' → ' + S(name, time) + ' (want ' + want + ')'));
let ns = MC.normalizeSlots([{ name: 'בוקר', time: '08:00' }, { name: 'ארוחה', time: '' }, { name: 'צהריים', time: '13:00' }, { name: 'ביניים', time: '' }, { name: 'ערב', time: '20:00' }]);
assert(ns.map(m => m.name).join('|') === 'בוקר|ביניים בוקר|צהריים|ביניים אחה״צ|ערב', 'unknowns by position: ' + ns.map(m => m.name).join('|'));
ns = MC.normalizeSlots([{ name: 'ערב', time: '19:00' }, { name: 'ערב', time: '22:30' }]);
assert(ns[0].name === 'ערב' && ns[1].name === 'לפני השינה', 'duplicates get distinct slots');
const plain = [{ name: 'בוקר', time: '08:00' }];
assert(MC.normalizeSlots(plain) === plain, 'already clean → same array');
assert(MC.SLOTS.every(x => S(x, '') === x), 'slots map to themselves');

// ---- scripted model ----
Store.updateSettings({ dailyProteinTarget: 160, dailyCalorieTarget: 2400 });
MC.setMemoryText('');
let script = [];
MC.setProvider(function (body) { const s = script.shift(); return typeof s === 'function' ? s(body) : s; });
const day1 = [
  { name: 'ארוחת בוקר', time: '08:00', dish: 'שקשוקה', prep: '', foods: [{ dbId: 'egg', grams: 150, role: 'bp' }, { dbId: 'wbread', grams: 60, role: 'bc' }, { dbId: 'tomato', grams: 120, role: 'veg' }] },
  { name: 'צהרים', time: '13:00', dish: 'עוף ואורז', prep: '', foods: [{ dbId: 'chicken', grams: 180, role: 'mp' }, { dbId: 'rice', grams: 200, role: 'mc' }, { dbId: 'salad', grams: 150, role: 'veg' }] },
  { name: 'ערב', time: '20:00', dish: 'חביתה', prep: '', foods: [{ dbId: 'omelet', grams: 120, role: 'bp' }, { dbId: 'pita', grams: 80, role: 'bc' }, { dbId: 'salad', grams: 150, role: 'veg' }] }
];
const freshCount = () => Object.values(MC.highlights()).filter(x => x === 'fresh').length;

(async function () {
  let msg = await (script.push({ reply: 'בניתי.', action: 'build', meals: day1, memory: { add: [], remove: [] } }), MC.send('תבנה'));
  let cur = MC.currentMeals();
  assert(cur.map(m => m.name).join('|') === 'בוקר|צהריים|ערב', 'model names → slot names: ' + cur.map(m => m.name).join('|'));
  assert(MC.savedMenu().meals[1].name === 'צהריים', 'stored with the slot name');
  const built = J(cur);
  MC.reset(); // a new chat over an existing menu

  // insert a snack between breakfast and lunch: others keep grams, only it is badged
  script.push(function (body) {
    const m = J(body.current);
    m.splice(1, 0, { name: 'ביניים בקר', time: '10:30', dish: 'יוגורט', prep: '', foods: [{ dbId: 'proyogurt', grams: 200, role: 'sp' }] });
    return { reply: 'הוספתי ביניים.', action: 'edit', meals: m, memory: { add: [], remove: [] } };
  });
  msg = await MC.send('תוסיף ביניים בבוקר');
  cur = MC.currentMeals();
  const ch = MC.change(msg.change);
  assert(cur.length === 4 && cur[1].name === 'ביניים בוקר', 'inserted, slot fixed (no «בקר»)');
  assert(ch.names.join() === 'ביניים בוקר' && !ch.removed.length, 'only the new meal is a change: ' + JSON.stringify(ch.names));
  ['בוקר', 'צהריים', 'ערב'].forEach(nm => assert(MC.sameMeal(cur.find(m => m.name === nm), built.find(m => m.name === nm)), nm + ' kept its grams'));
  let hl = MC.highlights();
  assert(hl[1] === 'fresh' && freshCount() === 1, 'one badge: ' + JSON.stringify(hl));

  // the model rewrites the whole menu identically (new dish text only) → no badge, no change
  script.push(function (body) {
    const m = J(body.current); m[2].dish = 'עוף עם אורז';
    return { reply: 'בסדר.', action: 'edit', meals: m, memory: { add: [], remove: [] } };
  });
  msg = await MC.send('תסדר שמות');
  assert(!msg.change, 'identical content → no change record');
  assert(freshCount() === 0, 'stale badges cleared after a reply that changed nothing: ' + JSON.stringify(MC.highlights()));
  assert(MC.currentMeals()[2].dish === 'עוף עם אורז', 'text-only update kept');

  // a plain reply (no menu) also clears the badge
  script.push(function (body) {
    const m = J(body.current); m[3] = { name: 'ערב', time: '20:00', dish: 'סלט קוטג׳', prep: '', foods: [{ dbId: 'cottage', grams: 250, role: 'bp' }, { dbId: 'salad', grams: 200, role: 'veg' }] };
    return { reply: 'ערב קל.', action: 'edit', meals: m, memory: { add: [], remove: [] } };
  });
  msg = await MC.send('ערב קל יותר');
  const dinnerMsg = msg;
  hl = MC.highlights();
  assert(hl[3] === 'fresh' && freshCount() === 1, 'dinner badged');
  assert(hl[0] === undefined, 'breakfast unchanged since the chat started → no side stripe: ' + JSON.stringify(hl));
  assert(hl[1] === 'touched', 'snack added in this chat → side stripe');
  script.push({ reply: 'בתיאבון!', action: 'none', meals: [], memory: { add: [], remove: [] } });
  await MC.send('תודה');
  assert(freshCount() === 0 && MC.highlights()[3] === 'touched', 'no badge after a chat-only reply, stripe stays');

  // undo the snack insertion (older message) → snack removed, dinner stays edited
  let u = MC.undoChange(ch.id);
  cur = MC.currentMeals();
  assert(u.ok && !u.partial && cur.length === 3 && !cur.some(m => m.name === 'ביניים בוקר'), 'undo insert removes it');
  assert(cur[2].foods.some(f => f.dbId === 'cottage'), 'later dinner change kept');
  // undo dinner → back to the built dinner
  u = MC.undoChange(dinnerMsg.change);
  assert(u.ok && MC.sameMeal(MC.currentMeals()[2], built[2]), 'undo by slot');

  // removal + undo restores it in time order
  script.push(function (body) { const m = J(body.current).filter(x => x.name !== 'צהריים'); return { reply: 'בלי צהריים.', action: 'edit', meals: m, memory: { add: [], remove: [] } }; });
  msg = await MC.send('בלי צהריים');
  const rc = MC.change(msg.change);
  assert(rc.removed.join() === 'צהריים' && !rc.names.length && MC.currentMeals().length === 2, 'removal recorded');
  assert(MC.changedNames(rc).join() === 'צהריים', 'removed meal named in the note');
  u = MC.undoChange(rc.id);
  assert(u.ok && MC.currentMeals().map(m => m.name).join('|') === 'בוקר|צהריים|ערב', 'removed meal restored in order');

  // partial undo: a slot changed again later is left alone
  script.push(function (body) {
    const m = J(body.current);
    m[0].foods[0] = { dbId: 'cottage', grams: 200, role: 'bp' }; m[1].foods[0] = { dbId: 'thigh', grams: 180, role: 'mp' };
    return { reply: 'שיניתי.', action: 'edit', meals: m, memory: { add: [], remove: [] } };
  });
  const two = await MC.send('יותר ביצים');
  script.push(function (body) { const m = J(body.current); m[0].foods[0] = { dbId: 'omelet', grams: 150, role: 'bp' }; return { reply: 'חביתה.', action: 'edit', meals: m, memory: { add: [], remove: [] } }; });
  await MC.send('חביתה בבוקר');
  u = MC.undoChange(two.change);
  assert(u.ok && u.partial && MC.currentMeals()[0].foods[0].dbId === 'omelet' && MC.currentMeals()[1].foods[0].dbId === 'chicken', 'partial undo: lunch reverted, later breakfast kept');

  // a legacy (v49) menu with a typo'd name is shown with the slot name
  const sm = MC.savedMenu();
  Store.updateMenu(sm.id, Object.assign({}, sm, { meals: sm.meals.map((m, i) => i === 0 ? Object.assign({}, m, { name: 'ביניים בקר', time: '10:00' }) : m) }));
  assert(MC.currentMeals()[0].name === 'ביניים בוקר', 'legacy typo normalized on read');
  console.log('menu-chat v50 tests passed (' + n + ' checks)');
})().catch(e => { console.error(e); process.exit(1); });
