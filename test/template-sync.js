// v61: template edits and deletes survive cloud sync (edit time kept; deletes recorded).
global.window = global;
const mem = {};
global.localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
require('../js/config.js'); require('../js/engine.js'); require('../js/food.js'); require('../js/store.js'); require('../js/sync.js');
const S = global.FitStore, Sync = global.FitSync;
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
S.load();
const t = S.addTemplate({ name: 'A', days: [0], exercises: [{ name: 'סקוואט', sets: 3 }] });
assert(t.updatedAt, 'add stamps updatedAt');
const old = '2026-01-01T00:00:00.000Z';
const remoteRow = (sets, at) => ({ collection: 'templates', record_id: t.id, data: { id: t.id, name: 'A', days: [0], exercises: [{ name: 'סקוואט', sets }] }, updated_at: at, deleted_at: null });
// local edit newer than the server copy wins
S.updateTemplate(t.id, { exercises: [{ name: 'סקוואט', sets: 5 }] });
let merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remoteRow(3, old)]));
S.importJSON({ data: merged });
assert(S.getTemplate(t.id).exercises[0].sets === 5, 'local edit kept over an older server copy');
assert(S.getTemplate(t.id).updatedAt, 'updatedAt survives normalize');
// newer server copy wins
merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([remoteRow(7, '2099-01-01T00:00:00.000Z')]));
S.importJSON({ data: merged });
assert(S.getTemplate(t.id).exercises[0].sets === 7, 'newer server copy wins');
// delete → not revived by the server copy, pushed as a delete, then cleared
const t2 = S.addTemplate({ name: 'B', days: [1], exercises: [{ name: 'חתירה', sets: 3 }] });
S.deleteTemplate(t2.id);
const live = { collection: 'templates', record_id: t2.id, data: { id: t2.id, name: 'B' }, updated_at: old, deleted_at: null };
merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([live]));
S.importJSON({ data: merged });
assert(!S.getTemplate(t2.id), 'deleted template not revived');
const rows = Sync.packCollections(S.getState()).filter(r => r.record_id === t2.id);
assert(rows.length === 1 && rows[0].deleted_at, 'delete pushed once');
S.clearRecDrops(S.getState().recDrop.slice());
assert(!S.getState().recDrop.length, 'drops cleared after push');
// undo (re-add with the same id) → live row, no delete
const t3 = S.addTemplate({ name: 'C', days: [2], exercises: [{ name: 'דדליפט', sets: 3 }] });
S.deleteTemplate(t3.id);
S.addTemplate(Object.assign({}, t3));
const r3 = Sync.packCollections(S.getState()).filter(r => r.record_id === t3.id);
assert(r3.length === 1 && !r3[0].deleted_at && S.getTemplate(t3.id), 're-added template stays live');
// another device's delete removes our unchanged copy
const tomb = { collection: 'templates', record_id: t.id, data: { id: t.id }, updated_at: '2099-02-01T00:00:00.000Z', deleted_at: '2099-02-01T00:00:00.000Z' };
merged = Sync.mergeStates(S.getState(), Sync.unpackCollections([tomb]));
S.importJSON({ data: merged });
assert(!S.getTemplate(t.id), 'remote delete reaches this device');
console.log('template-sync ok (' + n + ')');
