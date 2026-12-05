// workout-plan chat (proposal prototype): build / edit / undo / memory / history window / idle reset / resolver.
const vm = require('vm'); const fs = require('fs'); const path = require('path');
const rootDir = path.join(__dirname, '..');
const mem = {};
const ctx = { console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite, Promise, setTimeout, clearTimeout,
  localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } } };
ctx.window = ctx; ctx.globalThis = ctx; ctx.document = { addEventListener() {}, visibilityState: 'visible' };
['js/config.js', 'js/engine.js', 'js/store.js', 'js/ai.js', 'js/exercise-catalog.js', 'js/workout-chat.js'].forEach(f => vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }));
const W = ctx.FitWorkoutChat, Store = ctx.FitStore;
let n = 0; function assert(c, m) { n++; if (!c) throw new Error(m); }
const ex = (exId, sets, a, b) => ({ exId, sets, repsMin: a, repsMax: b, restSec: 90 });
const plan = (ohp) => [
  { name: 'דחיפה', weekday: 0, type: 'chest', exercises: [ex('bench', 4, 6, 8), ohp ? ex('ohp', 3, 8, 10) : ex('lateral', 3, 12, 15), ex('nope', 3, 8, 8)] },
  { name: 'משיכה', weekday: 2, type: 'back', exercises: [ex('pullup', 4, 6, 8), ex('plank', 3, 0, 0)] }];
let bodies = [];
W.setProvider(async (body) => { bodies.push(body); const t = body.messages[body.messages.length - 1].text;
  if (/כתף/.test(t)) return { reply: 'החלפתי.', action: 'edit', memory: { add: ['כאב בכתף'], remove: [] }, days: plan(false) };
  if (/שאלה/.test(t)) return { reply: 'כמה ימים?', action: 'ask', days: [] };
  return { reply: 'בניתי.', action: 'build', suggestions: ['א', 'ב'], memory: { add: [], remove: [] }, days: plan(true) }; });
(async () => {
  Store.addTemplate({ name: 'שלי ישן', days: [1], exercises: [{ name: 'סקוואט', sets: 3 }] });
  assert(!W.hasPlan(), 'no plan yet');
  let m = await W.send('תבנה לי תוכנית');
  assert(m.action === 'build' && W.hasPlan() && W.planRows().length === 2, 'build writes two days');
  assert(m.dropped === 1, 'exercise id outside the catalog is dropped and counted');
  assert(W.planRows()[0].exercises.map(e => e.name).join() === 'לחיצת חזה,לחיצת כתפיים', 'catalog names written');
  assert(W.planRows()[1].exercises[1].static && !W.planRows()[1].exercises[1].repsMin, 'static exercise stays a hold');
  assert(Store.listTemplates().some(t => t.name === 'שלי ישן' && !t.plan), 'user templates untouched');
  assert(m.change && W.change(m.change).lines.length === 1 && /2 ימים/.test(W.change(m.change).lines[0].text), 'one summary line for a new plan');
  const firstIds = W.planRows().map(t => t.id);
  m = await W.send('כואב לי הכתף');
  assert(m.action === 'edit' && W.memory().join() === 'כאב בכתף' && m.mem.length === 1, 'edit + memory line');
  assert(W.planRows().map(t => t.id).join() === firstIds.join(), 'template ids stay when the day keeps its name');
  const ch = W.change(m.change);
  assert(ch.lines.length === 1 && /לחיצת כתפיים ← הרמות צד/.test(ch.lines[0].text), 'swap line: ' + JSON.stringify(ch.lines));
  assert(W.latestModelId() === m.id, 'undo only on the latest reply');
  assert(W.undoChange(m.change).ok && W.planRows()[0].exercises[1].name === 'לחיצת כתפיים', 'undo restores the day');
  assert(!W.undoChange(m.change).ok, 'undo twice fails');
  assert(W.undoMemory(m.id) && W.memory().length === 0, 'memory undo');
  m = await W.send('כואב לי הכתף');
  assert(W.canUndoAll() && W.undoAll() && W.planRows().length === 0, 'undo all goes back to no plan');
  assert(Store.listTemplates().length === 1, 'only the old user template remains');
  // history window: 12 messages → the model sees the last 10
  for (let i = 0; i < 6; i++) await W.send('שאלה ' + i);
  assert(bodies[bodies.length - 1].messages.length === W.HISTORY, 'history window ' + bodies[bodies.length - 1].messages.length);
  assert(bodies[bodies.length - 1].messages.every(x => x.text.length <= 600), 'message clip');
  // idle reset
  const t0 = Date.now(); W.setClock(() => t0 + 7 * 3600 * 1000);
  assert(W.messages().length === 0 && W.state().autoReset, 'idle 6h → new conversation');
  W.setClock(() => Date.now());
  // resolver
  const nm = W.namedExercises('תוסיף נטיית גו ביום רגליים, ותוסיף סקוואט');
  assert(nm.length === 2 && !nm[0].found && nm[1].found === 'squat', 'named exercise resolver ' + JSON.stringify(nm));
  ['להוסיף תרגיל לבטן בסוף', 'תוסיף עוד סט לסקוואט', 'תוסיף משהו לגב', 'תוסיף לבטן משהו'].forEach(t => assert(!W.namedExercises(t).length, 'generic ask not flagged: ' + t));
  const id = W.addCustom('נטיית גו', 'legs');
  assert(id === 'x:נטיית גו' && W.catalog().some(x => x.id === id), 'custom exercise joins the catalog');
  m = await W.send('תבנה'); assert(bodies[bodies.length - 1].catalog.some(l => l.indexOf('x:נטיית גו|') === 0), 'catalog sent includes it');
  // ---- v61: «עריכה עם AI» on one existing (manual) template ----
  W.setScope(null); W.newConversation();
  const planSig = JSON.stringify(W.planRows());
  const manual = Store.addTemplate({ name: 'גב ידני', days: [1, 4], type: 'back', exercises: [
    { name: 'דדליפט', sets: 4, repsMin: 5, repsMax: 5, weight: 140, notes: 'חגורה' },
    { name: 'מתח', sets: 4, repsMin: 6, repsMax: 8, repsMode: 'max' },
    { name: 'חתירה', sets: 3, repsMin: 8, repsMax: 10, weight: 60 }] });
  W.setProvider(async (body) => { bodies.push(body);
    if (body.scope !== 'template') throw new Error('scope missing');
    return { reply: 'החלפתי.', action: 'build', memory: { add: [], remove: [] }, days: [
      { name: 'גב ידני', weekday: 3, type: 'back', exercises: [ex('deadlift', 3, 5, 5), ex('pullup', 4, 6, 8), ex('cable_row', 3, 10, 12)] },
      { name: 'עוד יום', weekday: 5, exercises: [ex('squat', 3, 5, 5)] }] }; });
  W.setScope(manual.id);
  assert(W.rows().length === 1 && W.messages().length === 0, 'scoped chat starts empty, one row');
  m = await W.send('תחליף את החתירה בחתירה בכבל ותוריד סט בדדליפט');
  const b0 = bodies[bodies.length - 1];
  assert(b0.current.length === 1 && b0.current[0].ex[0].id === 'deadlift' && b0.current[0].ex[1].id === 'pullup', 'scoped request sends only this workout, by catalog id');
  let t = Store.getTemplate(manual.id);
  assert(Store.listTemplates().filter(x => x.name === 'עוד יום').length === 0, 'scoped: extra days ignored, nothing added');
  assert(t.days.join() === '1,4' && t.plan === '' && t.name === 'גב ידני', 'scoped: keeps days, tag and name');
  assert(t.exercises[0].weight === 140 && t.exercises[0].notes === 'חגורה' && t.exercises[0].sets === 3, 'kept exercise keeps weight/notes, new sets');
  assert(t.exercises[1].repsMode === 'max', 'MAX exercise stays MAX');
  assert(t.exercises[2].name === 'חתירה בכבל', 'swap written');
  const sch = W.change(m.change);
  assert(sch.lines.length === 1 && /חתירה ← חתירה בכבל/.test(sch.lines[0].text) && /דדליפט 4×5 ← 3×5/.test(sch.lines[0].text), 'scoped change lines ' + JSON.stringify(sch.lines));
  assert(JSON.stringify(W.planRows()) === planSig, 'plan untouched by the scoped chat');
  assert(W.undoChange(m.change).ok && Store.getTemplate(manual.id).exercises[2].name === 'חתירה' && Store.getTemplate(manual.id).exercises[0].sets === 4, 'scoped undo');
  m = await W.send('שוב');
  Store.updateTemplate(manual.id, { name: 'שונה ידנית' });
  assert(!W.undoChange(m.change).ok, 'undo refused after a manual edit');
  // scopes keep separate conversations
  W.setScope(null);
  assert(W.messages().length === 0, 'plan conversation separate from the template one');
  W.setScope(manual.id);
  assert(W.messages().length === 4, 'template conversation kept');
  Store.deleteTemplate(manual.id);
  assert(W.scopeMissing(), 'deleted template → scope missing');
  W.setScope(null);
  // streaming: partial reply reaches listeners
  let seen = '';
  W.onStream(t2 => { seen = t2; });
  W.setProvider(async (body, hooks) => { hooks.onText('{"reply":"בונה לך'); hooks.onText(' תוכנית","action":"ask"'); return { reply: 'כמה ימים?', action: 'ask', days: [] }; });
  m = await W.send('תוכנית');
  assert(m.ask && seen === 'בונה לך תוכנית', 'streamed reply text: ' + seen);
  console.log('workout-chat tests passed (' + n + ' checks)');
})().catch(e => { console.error(e); process.exit(1); });
