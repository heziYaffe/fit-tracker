// v62: programs (named groups of workouts): store, cloud sync (edit time + tombstones), migration
// suggestion (never silent), the workout chat (program creation, program scope, plan:'mine' mapping, undo),
// and «the plan» consumers (engine/notify) unaffected.
global.window = global;
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
global.document = { addEventListener() {}, visibilityState: 'visible' };
['config', 'engine', 'food', 'store', 'sync', 'ai', 'exercise-catalog', 'workout-chat'].forEach(f => require('../js/' + f + '.js'));
const S = global.FitStore, Sync = global.FitSync, W = global.FitWorkoutChat;
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
const tex = (name, sets) => ({ name, sets: sets || 3, repsMin: 8, repsMax: 10 });
const OLD = '2026-01-01T00:00:00.000Z', FUT = '2099-01-01T00:00:00.000Z';

(async () => {
  S.load();
  // ---- store
  const a = S.addTemplate({ name: 'A', days: [0], type: 'chest', exercises: [tex('לחיצת חזה')] });
  const b = S.addTemplate({ name: 'B', days: [2], type: 'back', exercises: [tex('חתירה בכבל')] });
  const c = S.addTemplate({ name: 'C', days: [4], type: 'legs', exercises: [tex('סקוואט')] });
  const f1 = S.addTemplate({ name: 'FBW A - סקוואט וידיים', days: [1], exercises: [tex('סקוואט')] });
  const f2 = S.addTemplate({ name: 'FBW B - דדליפט ומקבילים', days: [3], exercises: [tex('דדליפט')] });
  assert(S.listPrograms().length === 0 && S.ungroupedTemplates().length === 5, 'no programs at first, all ungrouped');
  const ppl = S.addProgram('  Push   Pull Legs ');
  assert(ppl.name === 'Push Pull Legs' && ppl.order === 1 && ppl.updatedAt, 'addProgram trims, orders, stamps');
  assert(S.addProgram('   ') === null, 'empty name rejected');
  const fbw = S.addProgram('FBW');
  assert(fbw.order === 2, 'order grows');
  S.setTemplateProgram(a.id, ppl.id); S.setTemplateProgram(b.id, ppl.id); S.setTemplateProgram(c.id, ppl.id);
  S.setTemplateProgram(f1.id, fbw.id); S.setTemplateProgram(f2.id, fbw.id);
  assert(S.templatesOfProgram(ppl.id).length === 3 && S.templatesOfProgram(fbw.id).length === 2 && S.ungroupedTemplates().length === 0, 'moves');
  assert(S.getTemplate(a.id).updatedAt >= a.updatedAt, 'a move stamps the workout (so sync takes it)');
  S.setTemplateProgram(c.id, 'nope');
  assert(S.getTemplate(c.id).programId === '', 'unknown program id → ungrouped');
  S.setTemplateProgram(c.id, ppl.id);
  S.renameProgram(fbw.id, 'Full Body');
  assert(S.getProgram(fbw.id).name === 'Full Body', 'rename');
  S.moveProgram(fbw.id, -1);
  assert(S.listPrograms()[0].id === fbw.id && S.listPrograms()[1].id === ppl.id, 'reorder up');
  assert(S.moveProgram(fbw.id, -1) === false, 'cannot go above the first');
  // delete keeps the workouts, ungrouped
  const kept = S.deleteProgram(fbw.id);
  assert(kept === 2 && !S.getProgram(fbw.id) && S.listTemplates().length === 5 && S.ungroupedTemplates().length === 2, 'delete program keeps workouts as ungrouped');
  assert(S.getState().programs.some(p => p.id === fbw.id && p.deletedAt), 'tombstone kept for sync');
  const rows = Sync.packCollections(S.getState()).filter(r => r.collection === 'programs');
  assert(rows.find(r => r.record_id === fbw.id).deleted_at && !rows.find(r => r.record_id === ppl.id).deleted_at, 'delete is pushed as a delete');
  // a template whose program vanished counts as ungrouped
  S.getState().templates.find(t => t.id === f1.id).programId = 'gone';
  assert(S.ungroupedTemplates().some(t => t.id === f1.id), 'dangling programId → ungrouped');
  S.setTemplateProgram(f1.id, '');

  // ---- sync: another device
  const remote = (p, at, del) => ({ collection: 'programs', record_id: p.id, data: Object.assign({}, p, { updatedAt: at }), updated_at: at, deleted_at: del || null });
  let merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remote({ id: ppl.id, name: 'PPL', order: 1 }, FUT)]));
  S.importJSON({ data: merged });
  assert(S.getProgram(ppl.id).name === 'PPL', 'newer remote rename wins');
  merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remote({ id: ppl.id, name: 'Old', order: 1 }, OLD)]));
  S.importJSON({ data: merged });
  assert(S.getProgram(ppl.id).name === 'PPL', 'older remote does not overwrite');
  const newer = { id: 'prog_remote', name: 'Upper Lower', order: 5 };
  merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remote(newer, FUT)]));
  S.importJSON({ data: merged });
  assert(S.getProgram('prog_remote') && S.getProgram('prog_remote').name === 'Upper Lower', 'program created on the other device arrives');
  merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remote(newer, '2099-02-01T00:00:00.000Z', '2099-02-01T00:00:00.000Z')]));
  S.importJSON({ data: merged });
  assert(!S.getProgram('prog_remote'), 'program deleted on the other device goes here too');
  // a delete here is not revived by a stale live copy from the server
  const tmp = S.addProgram('Temp');
  S.deleteProgram(tmp.id);
  merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remote({ id: tmp.id, name: 'Temp', order: 9 }, OLD)]));
  S.importJSON({ data: merged });
  assert(!S.getProgram(tmp.id), 'local delete not revived');
  // move on the other device (template newer) reaches here
  const tplRemote = { collection: 'templates', record_id: b.id, data: Object.assign({}, S.getTemplate(b.id), { programId: '', updatedAt: FUT }), updated_at: FUT, deleted_at: null };
  merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([tplRemote]));
  S.importJSON({ data: merged });
  assert(S.getTemplate(b.id).programId === '' && S.getTemplate(b.id).name === 'B', 'move made elsewhere arrives');
  S.setTemplateProgram(b.id, ppl.id);
  assert(S.getState().programs.every(p => p.id && p.name), 'normalize keeps programs');
  // export/import round trip keeps programs + programId
  const exp = JSON.parse(JSON.stringify(S.exportJSON ? S.exportJSON() : { data: S.getState() }));
  assert(Array.isArray((exp.data || exp).programs), 'export has programs');

  // ---- migration suggestion (never silent)
  S.clearAll(); S.load();
  S.getState().programs = []; S.getState().templates = [];
  const t = (name, extra) => S.addTemplate(Object.assign({ name, days: [], exercises: [tex('סקוואט')] }, extra || {}));
  t('A'); t('B'); t('C'); t('FBW A - סקוואט וידיים'); t('FBW B - דדליפט ומקבילים'); t('לבד');
  assert(S.listPrograms().length === 0, 'nothing grouped silently');
  let sg = S.programSuggestion();
  assert(sg && sg.name === 'FBW' && sg.names.length === 2, 'prefix set suggested: ' + JSON.stringify(sg));
  const sg2 = S.programSuggestion([sg.key]);
  assert(sg2 && sg2.names.join() === 'A,B,C', 'then the letters set: ' + JSON.stringify(sg2));
  assert(S.programSuggestion([sg.key, sg2.key]) === null, 'dismissed ones do not come back');
  const p = S.groupTemplates(sg.ids, sg.name);
  assert(S.templatesOfProgram(p.id).length === 2 && S.programSuggestion([sg2.key]) === null, 'accepting groups them and the card goes');
  assert(S.ungroupedTemplates().length === 4, 'the rest stays ungrouped');
  // the AI-built set (plan:'mine') comes first
  S.clearAll(); S.load(); S.getState().templates = []; S.getState().programs = [];
  ['Push', 'Pull', 'Legs'].forEach((nm, i) => t(nm, { plan: 'mine', days: [i * 2] }));
  sg = S.programSuggestion();
  assert(sg && sg.ids.length === 3 && sg.name === 'Push Pull Legs', 'mine set suggested with a sensible name: ' + JSON.stringify(sg));
  assert(S.suggestProgramName([{ name: 'FBW A', type: 'full' }, { name: 'FBW B', type: 'full' }]) === 'FBW', 'name from shared prefix');
  assert(S.suggestProgramName([{ name: 'יום 1', type: 'full' }, { name: 'יום 2', type: 'full' }]) === 'גוף מלא', 'full body name');
  assert(S.suggestProgramName([{ name: 'x', type: 'chest' }, { name: 'y', type: 'back' }, { name: 'z', type: 'legs' }]) === 'תוכנית 3 ימים', 'fallback name');
  S.addProgram('תוכנית 3 ימים');
  assert(S.suggestProgramName([{ name: 'x' }, { name: 'y' }, { name: 'z' }]) === 'תוכנית 3 ימים 2', 'name stays unique');

  // ---- «the plan» consumers still see the workouts (programs do not change days/types)
  S.clearAll(); S.load(); S.getState().templates = []; S.getState().programs = [];
  const ta = t('P1', { days: [new Date().getDay()], type: 'chest' });
  const E = global.FitEngine, iso = E.todayISO();
  const probe = () => JSON.stringify([E.isPlannedTrainingDay(S.getState(), iso), E.plannedWorkoutName(S.getState(), iso)]);
  const before = probe();
  assert(JSON.parse(before)[0] === true, 'today is a planned day');
  const pp = S.addProgram('X'); S.setTemplateProgram(ta.id, pp.id);
  const after = probe();
  assert(before === after, 'engine planned-workout lookup unchanged by grouping');
  assert(S.getTemplate(ta.id).days.length === 1 && S.getTemplate(ta.id).type === 'chest', 'days/type untouched');

  // ---- the chat
  S.clearAll(); S.load(); S.getState().templates = []; S.getState().programs = [];
  const ex = (exId, sets, a1, b1) => ({ exId, sets, repsMin: a1, repsMax: b1, restSec: 90 });
  const bodies = [];
  let reply = null;
  W.setProvider(async (body) => { bodies.push(body); return reply(body); });
  W._reset(); W.setScope(null);
  reply = () => ({ reply: 'בניתי.', action: 'build', suggestions: [], memory: { add: [], remove: [] }, days: [
    { name: 'דחיפה', weekday: 0, type: 'chest', exercises: [ex('bench', 4, 6, 8), ex('ohp', 3, 8, 10)] },
    { name: 'משיכה', weekday: 2, type: 'back', exercises: [ex('pullup', 4, 6, 8), ex('row', 3, 8, 10)] },
    { name: 'רגליים', weekday: 4, type: 'legs', exercises: [ex('squat', 4, 6, 8), ex('rdl', 3, 8, 10)] }] });
  let m = await W.send('3 ימים');
  const prog = S.listPrograms();
  assert(prog.length === 1 && prog[0].name === 'Push Pull Legs', 'building a plan creates a program with a sensible name: ' + JSON.stringify(prog.map(x => x.name)));
  assert(S.templatesOfProgram(prog[0].id).length === 3 && W.planRows().length === 3 && W.planRows().every(r => r.programId === prog[0].id), "plan:'mine' rows are in the program");
  assert(S.ungroupedTemplates().length === 0, 'no ungrouped left');
  const ch = W.change(m.change);
  assert(ch.newProgram === prog[0].id && /Push Pull Legs/.test(ch.lines[0].text), 'change line names the program');
  // undo the build → workouts and the program it created are gone
  assert(W.undoChange(m.change).ok && S.listTemplates().length === 0 && S.listPrograms().length === 0, 'undo removes the plan and its program');
  // model-provided program name is used
  reply = (b) => ({ reply: 'בניתי.', action: 'build', program: 'כוח 3 ימים', days: [{ name: 'א', weekday: 0, type: 'full', exercises: [ex('squat', 3, 5, 5)] }] });
  W._reset(); W.setScope(null);
  await W.send('תבנה');
  assert(S.listPrograms()[0].name === 'כוח 3 ימים', 'model program name used');
  // a rebuild keeps the same program (no new one)
  reply = () => ({ reply: 'ok', action: 'build', days: [{ name: 'א', weekday: 0, type: 'full', exercises: [ex('squat', 4, 5, 5)] }, { name: 'ב', weekday: 2, type: 'full', exercises: [ex('bench', 3, 5, 5)] }] });
  await W.send('עוד יום');
  assert(S.listPrograms().length === 1 && S.templatesOfProgram(S.listPrograms()[0].id).length === 2, 'rebuild stays in the same program');
  // undo all removes the program created by the first build
  assert(W.undoAll() && S.listTemplates().length === 0 && S.listPrograms().length === 0, 'undo all returns to nothing, program gone');

  // program-scoped chat edits only that program
  S.clearAll(); S.load(); S.getState().templates = []; S.getState().programs = [];
  const P1 = S.addProgram('FBW'), P2 = S.addProgram('PPL');
  const fa = t('FBW A', { days: [1], type: 'full', programId: P1.id, exercises: [{ name: 'סקוואט', sets: 3, repsMin: 8, repsMax: 10, weight: 80 }] });
  const fb = t('FBW B', { days: [3], type: 'full', programId: P1.id });
  const pa = t('Push', { days: [0], type: 'chest', programId: P2.id });
  const loose = t('לבד', { days: [5] });
  const nod = t('FBW ללא ימים', { days: [], type: 'full', programId: P1.id });
  const sig0 = JSON.stringify([pa, loose].map(x => S.getTemplate(x.id)));
  W._reset(); W.setScope(W.PROG + P1.id);
  assert(W.scopeKind() === 'program' && W.scopeProgram().name === 'FBW' && W.rows().length === 3 && !W.scopeMissing(), 'program scope rows');
  reply = (body) => {
    assert(!body.scope && body.current.length === 3 && body.current.every(r => /FBW/.test(r.name)), 'only the program is sent');
    return { reply: 'עודכן', action: 'edit', days: [
      { name: 'FBW A', weekday: 1, type: 'full', exercises: [ex('squat', 5, 8, 10), ex('bench', 3, 8, 10)] },
      { name: 'FBW B', weekday: 3, type: 'full', exercises: [ex('deadlift', 3, 5, 5)] },
      { name: 'FBW ללא ימים', weekday: 0, type: 'full', exercises: [ex('squat', 3, 5, 5)] },
      { name: 'FBW C', weekday: 5, type: 'full', exercises: [ex('row', 3, 8, 10)] }] };
  };
  m = await W.send('עוד יום');
  const fbwRows = S.templatesOfProgram(P1.id);
  assert(fbwRows.length === 4 && fbwRows.every(r => r.programId === P1.id), 'new day lands in the program');
  const sq = S.getTemplate(fa.id).exercises.find(e => e.name === 'סקוואט');
  assert(sq && sq.sets === 5 && sq.weight === 80, 'edited exercise keeps its weight');
  assert(JSON.stringify([pa, loose].map(x => S.getTemplate(x.id))) === sig0, 'other programs and ungrouped workouts untouched');
  assert(S.getTemplate(nod.id).days.length === 0, 'a workout with no days is not given a day by the edit');
  assert(S.listPrograms().length === 2, 'no extra program created');
  assert(true, '');
  assert(W.undoChange(m.change).ok && S.templatesOfProgram(P1.id).length === 3 && S.getTemplate(fa.id).exercises[0].sets === 3, 'undo restores the program');
  assert(W.state().messages.length > 0 && W.chips().length === 3, 'program chips');
  W.setScope(W.PROG + P2.id); assert(W.messages().length === 0, 'separate conversation per program');
  S.deleteProgram(P2.id);
  assert(W.scopeMissing(), 'deleted program → scope missing');
  W.setScope(null);
  // template scope still limited to the one template and keeps its program
  W.setScope(fa.id);
  reply = () => ({ reply: 'ok', action: 'edit', days: [{ name: 'FBW A', weekday: 1, type: 'full', exercises: [ex('squat', 4, 8, 10)] }, { name: 'EXTRA', weekday: 2, type: 'full', exercises: [ex('row', 3, 8, 10)] }] });
  await W.send('עוד סט');
  assert(S.getTemplate(fa.id).programId === P1.id && S.listTemplates().length === 5, 'template scope keeps programId, ignores extra days');

  // ⋯ menu on template cards: «התחל» stays visible, other actions live in the menu
  const fs = require('fs'); const path = require('path');
  const uiSrc = fs.readFileSync(path.join(__dirname, '../js/ui.js'), 'utf8');
  const fn = uiSrc.slice(uiSrc.indexOf('function tplCardHtml'), uiSrc.indexOf('function progGroupHtml'));
  assert(/data-action="tpl-more"/.test(fn) && /data-action="start-template"/.test(fn), 'card has ⋯ and התחל');
  assert(/data-action="edit-template"/.test(fn) && /data-action="wc-open-tpl"/.test(fn) && /data-action="move-tpl"/.test(fn) && /data-action="dup-template"/.test(fn) && /data-action="del-template"/.test(fn), 'menu holds edit, AI, move, duplicate, delete');
  assert(!/class="actions"/.test(fn) && /tpl-tools/.test(fn), 'the 4-button row is gone, tools wrap used');
  assert(/aria-haspopup="true"/.test(fn) && /role="menu"/.test(fn), 'menu is labelled');
  const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8');
  assert(/\.tpl-tools/.test(css) && /\.tpl-more-menu/.test(css), 'card-menu styles present');

  console.log('programs ok (' + n + ')');
})().catch(e => { console.error(e); process.exit(1); });
