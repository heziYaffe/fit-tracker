// v53: named products in the menu chat (Energy triangles, «המוצרים שלי»,
// enforce / say when substituted), undo links only on the latest reply,
// conversation window (last 10 messages, 6h idle reset, «שיחה חדשה»).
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
['js/config.js', 'js/engine.js', 'js/store.js', 'js/food.js', 'js/menu-chat.js'].forEach(run);
const Store = ctx.FitStore, MC = ctx.FitMenuChat, F = ctx.FitFood;
let n = 0;
function assert(c, m) { n++; if (!c) throw new Error(m); }
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');

// ---- the Energy triangles are a table food ----
const et = F.byId.energytri;
assert(et && et.k === 444 && et.p === 14.9 && et.c === 65 && et.f === 12.1 && et.u.g === 30, 'energytri per 100 g from the label');
['פריכיות אנרגי משולשות', 'פריכיות אנרג׳י', "פריכיות משולשות אנרג'י", 'פריכיות משולשות'].forEach(t => assert(F.matchFood(t).id === 'energytri', t + ' → energytri'));
assert(F.matchFood('פריכיות').id === 'ricecake' && F.matchFood('פריכיות אורז').id === 'ricecake', 'plain rice cakes unchanged');
const P = t => F.parse(t).map(i => i.dbId + ':' + i.grams).join(' ');
assert(P('2 שקיות פריכיות אנרג׳י') === 'energytri:60', 'two bags: ' + P('2 שקיות פריכיות אנרג׳י'));
assert(F.catalog({}).some(c => c.id === 'energytri'), 'in the chat catalog (the server enum comes from it)');
// never in rule-built menus / stand-ins
for (let seed = 1; seed < 15; seed++) {
  const m = F.buildMenu({ protein: 150, calories: 2300, meals: 5, seed });
  assert(!m.meals.some(x => x.foods.some(f => f.dbId === 'energytri')), 'brand food not picked by the rule menu');
}

// ---- named products ----
const np = t => JSON.stringify(F.namedProducts(t));
assert(F.namedProducts('תכניס פריכיות אנרגי משולשות בביניים')[0].found === 'energytri', 'found: ' + np('תכניס פריכיות אנרגי משולשות בביניים'));
assert(F.namedProducts('בטונה סטארקיסט')[0].phrase === 'טונה סטארקיסט' && F.namedProducts('בטונה סטארקיסט')[0].base === 'tuna', 'unknown brand words: ' + np('בטונה סטארקיסט'));
['פריכיות אורז', 'פריכיות רגילות בבוקר', '2 פריכיות עם חמאת בוטנים', 'חזה עוף בערב', 'ערב קל יותר'].forEach(t => assert(F.namedProducts(t).length === 0, 'no false product: ' + t + ' ' + np(t)));

// ---- «המוצרים שלי» ----
Store.updateSettings({ dailyProteinTarget: 160, dailyCalorieTarget: 2400 });
const prod = MC.addProduct({ name: 'טונה סטארקיסט', k: 120, p: 26, c: 0, f: 1.5, g: 112, un: 'קופסה', tags: [] });
assert(prod && /^lib:/.test(prod.id) && prod.custom && prod.roles.indexOf('bp') >= 0, 'custom product with guessed roles: ' + JSON.stringify(prod && prod.roles));
assert(Store.listFoods().some(f => f.fid === prod.id && f.grams === 112 && f.per100.k === 120), 'saved in the food library (v54; syncs)');
assert(F.matchFood('טונה סטארקיסט').id === prod.id && F.matchFood('טונה').id === 'tuna', 'log matching knows it');
assert(F.catalog({}).some(c => c.id === prod.id), 'custom product in the catalog');
const spec = F.menuFromSpec({ meals: [{ name: 'צהריים', time: '13:00', foods: [{ dbId: prod.id, grams: 112 }, { dbId: 'rice', grams: 200 }] }] }, { protein: 40, calories: 600 });
assert(spec.meals[0].foods.some(f => f.dbId === prod.id) && !spec.replaced.length, 'menuFromSpec keeps it');
assert(F.namedProducts('בטונה סטארקיסט')[0].found === prod.id, 'now found');
assert(!MC.addProduct({ name: 'x', k: 'abc', p: 1, c: 1, f: 1 }) && !MC.addProduct({ name: '', k: 1, p: 1, c: 1, f: 1 }), 'bad products rejected');
assert(MC.removeProduct(prod.id) && !F.byId[prod.id] && F.matchFood('טונה סטארקיסט').id === 'tuna', 'removed');

(async function () {
  const script = [];
  const bodies = [];
  MC.setProvider(function (body) { bodies.push(body); const s = script.shift(); return typeof s === 'function' ? s(body) : s; });
  const day1 = [
    { name: 'בוקר', time: '08:00', dish: 'שקשוקה', foods: [{ dbId: 'egg', grams: 150 }, { dbId: 'wbread', grams: 60 }] },
    { name: 'ביניים אחה״צ', time: '16:00', dish: 'יוגורט חלבון', foods: [{ dbId: 'proyogurt', grams: 200 }] },
    { name: 'ערב', time: '20:00', dish: 'חביתה', foods: [{ dbId: 'omelet', grams: 120 }, { dbId: 'pita', grams: 80 }] }
  ];
  script.push({ reply: 'בניתי.', action: 'build', meals: day1 });
  await MC.send('תבנה', { fresh: true });

  // the model ignores the product and puts plain rice cakes → swapped in code
  script.push(b => ({ reply: 'הוספתי פריכיות.', action: 'edit', meals: b.current.map(m => m.name === 'ביניים אחה״צ' ? { name: m.name, time: '16:00', dish: 'יוגורט חלבון ופריכיות אורז', foods: [{ dbId: 'proyogurt', grams: 200 }, { dbId: 'ricecake', grams: 27 }] } : m) }));
  let msg = await MC.send('תוסיף פריכיות אנרגי משולשות לביניים');
  const sent = bodies[bodies.length - 1];
  const lastSent = sent.messages[sent.messages.length - 1].text;
  assert(/energytri/.test(lastSent), 'hint names the catalog id: ' + lastSent);
  const snack = MC.currentMeals().find(m => m.name === 'ביניים אחה״צ');
  assert(snack.foods.some(f => f.dbId === 'energytri') && !snack.foods.some(f => f.dbId === 'ricecake'), 'swapped to energytri: ' + JSON.stringify(snack.foods.map(f => f.dbId)));
  const eg = snack.foods.find(f => f.dbId === 'energytri').grams; assert(eg === 30 || eg === 60, 'whole bags: ' + eg);
  assert(/אנרג׳י/.test(snack.dish) && msg.swapped && msg.swapped.length === 1, 'dish title + note: ' + snack.dish);

  // an unknown product → a clear note
  script.push(b => ({ reply: 'שמתי טונה.', action: 'edit', meals: b.current.map(m => m.name === 'ערב' ? { name: 'ערב', time: '20:00', dish: 'טונה ופיתה', foods: [{ dbId: 'tuna', grams: 110 }, { dbId: 'pita', grams: 80 }] } : m) }));
  msg = await MC.send('בערב טונה סטארקיסט');
  const hint2 = bodies[bodies.length - 1].messages.slice(-1)[0].text;
  assert(/לא בקטלוג: «טונה סטארקיסט»/.test(hint2), 'model told it is not in the catalog: ' + hint2);
  assert(msg.missing && msg.missing[0].phrase === 'טונה סטארקיסט' && msg.missing[0].used && msg.missing[0].base === 'טונה במים', 'missing note: ' + JSON.stringify(msg.missing));
  assert(msg.ask4 === 'בערב טונה סטארקיסט', 'the request is kept for «שלח שוב»');

  // ---- undo only on the latest reply ----
  assert(MC.latestModelId() === msg.id, 'latest = last reply');
  script.push({ reply: 'אין בעיה.', action: 'answer' });
  const ans = await MC.send('תודה');
  assert(MC.latestModelId() === ans.id, 'a reply without a change is the latest → nothing to undo elsewhere');
  assert(/const canUndo = !M\.latestModelId \|\| M\.latestModelId\(\) === m\.id/.test(ui), 'chatMsgHtml gates undo links on the latest reply');
  assert((ui.match(/canUndo \?/g) || []).length >= 2 && /ביטול התשובה האחרונה/.test(ui), 'slot + memory undo gated in the bubble; the reply undo lives in ⋯ for the latest reply only');
  assert(/data-action="mc-undo-all"/.test(ui), 'the header «ביטול הכל» stays');

  // ---- history: last 10 ----
  for (let i = 0; i < 8; i++) { script.push({ reply: 'תשובה ' + i, action: 'answer' }); await MC.send('שאלה ' + i); }
  const b = bodies[bodies.length - 1];
  assert(MC.messages().length > 10 && b.messages.length === 10 && MC.HISTORY === 10, 'only the last 10 messages: ' + b.messages.length);
  assert(b.memory != null && b.current && b.current.length === 3 && b.catalog.length > 20, 'memory + current menu + catalog still sent');

  // ---- 6h idle reset ----
  const t0 = Date.now();
  MC.setClock(() => t0 + 5 * 3600 * 1000);
  assert(MC.messages().length > 0, '5h idle: same conversation');
  MC.setClock(() => t0 + 6 * 3600 * 1000 + 60000);
  assert(MC.messages().length === 0 && MC.state().autoReset, '6h idle: new conversation');
  assert(MC.currentMeals() && MC.currentMeals().length === 3, 'menu stays after the reset');
  assert(!MC.canUndoAll(), 'undo-all restarts from here');
  script.push({ reply: 'כן.', action: 'answer' });
  await MC.send('שלום');
  assert(bodies[bodies.length - 1].messages.length === 1, 'after the reset only the new message is sent');
  MC.setClock(null);

  // ---- «שיחה חדשה» ----
  assert(MC.newConversation() && MC.messages().length === 0 && !MC.state().autoReset, 'new conversation clears messages');
  assert(MC.currentMeals().length === 3, 'menu kept');
  assert(/data-action="mc-new"/.test(ui) && /action === 'mc-new'/.test(ui) && /התחל שיחה חדשה/.test(ui), '«שיחה חדשה» chip with a confirm');
  assert(/data-action="mc-add-product"/.test(ui) && /type === 'add-product'/.test(ui) && /data-action="prod-lookup"/.test(ui), '«הוספת המוצר» sheet');

  console.log('app-v53: ' + n + ' checks ok');
})().catch(e => { console.error(e); process.exit(1); });
