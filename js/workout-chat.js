/* פיט — the workout-plan chat (v61). Same shape as the menu chat (menu-chat.js):
   every message goes to the model (llm function, task `workchat`, streamed) with
   the last HISTORY messages, the plan in scope, the memory card (free text, like
   a system prompt) and a closed exercise catalog (exercise-catalog.js + the
   user's own + names from their history). The reply can build, edit, ask one
   question or just answer, and add/remove memory lines.
   Three scopes, one chat UI:
   - the plan: the templates tagged plan:'mine' (other templates are never touched);
     building a new plan also creates a program (v62) with a sensible name
   - one program (v62): only that program's workouts
   - one existing template (manual ones too): «עריכה עם AI» edits only it
   Changes are written at once and can be undone (latest reply, or all of the
   conversation). Loads still come from FitEngine; an exercise that stays keeps
   its weight, mode and notes. The model never writes weights. */
(function (root) {
  'use strict';

  const CHAT_KEY = 'hazi-fit-plan-chat';
  const TAG = 'mine';
  const HISTORY = 10;
  const IDLE_MS = 6 * 60 * 60 * 1000;
  const MEM_MAX = 3000;
  const MAX_TPL_CHATS = 20;
  const PROG = 'p:';
  let clock = function () { return Date.now(); };
  let provider = null;
  let busy = false;
  let scope = null; // null = the plan, 'p:<programId>' = one program, else a template id
  let store = null; // { plan: chat, 'tpl:<id>': chat }
  let lastBody = null;
  let streamText = '';
  let streamAction = '';
  const listeners = [];
  const streamListeners = [];

  function S() { return root.FitStore; }
  function X() { return root.FitExercises; }
  function E() { return root.FitEngine; }
  function uid() { return S() && S().uid ? S().uid() : 'w' + Math.random().toString(36).slice(2, 10); }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function now() { return new Date(clock()).toISOString(); }
  function norm(t) { return String(t || '').replace(/["'`.,!?״׳]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }
  function notifyStream() { streamListeners.forEach(function (fn) { try { fn(streamText, streamAction); } catch (e) { /* ignore */ } }); }

  // the `reply` string of a JSON object that is still being written
  const ESC = { n: '\n', t: '\t', r: '', b: '', f: '', '"': '"', '\\': '\\', '/': '/' };
  function partialReply(raw) {
    raw = String(raw || '');
    const m = /"reply"\s*:\s*"/.exec(raw);
    if (!m) return '';
    let i = m.index + m[0].length, out = '';
    while (i < raw.length) {
      const c = raw[i];
      if (c === '"') break;
      if (c === '\\') {
        if (i + 1 >= raw.length) break;
        const n = raw[i + 1];
        if (n === 'u') { const hex = raw.substr(i + 2, 4); if (hex.length < 4) break; const code = parseInt(hex, 16); if (!isNaN(code)) out += String.fromCharCode(code); i += 6; continue; }
        out += Object.prototype.hasOwnProperty.call(ESC, n) ? ESC[n] : n;
        i += 2;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  // ---------- memory card («מה אני יודע עליך», workouts) ----------
  function lines(text) { return String(text || '').split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean); }
  function memoryText(state) { const set = ((state || S().getState()) || {}).settings || {}; return typeof set.workoutMemoryText === 'string' ? set.workoutMemoryText : ''; }
  function setMemoryText(text) {
    const t = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, MEM_MAX);
    S().updateSettings({ workoutMemoryText: t });
    notify();
    return t;
  }
  function memory(state) { return lines(memoryText(state)); }
  // v64: the model also sees one profile line (goal, activity, body numbers; never a name or birth date)
  function memoryForModel(state) {
    const line = E() && E().profileLineForAI ? E().profileLineForAI(state) : '';
    const mem = memoryText(state);
    if (!line) return mem;
    return (mem.slice(0, Math.max(0, MEM_MAX - line.length - 1)) + '\n' + line).replace(/^\n/, '');
  }
  function applyMemoryOps(add, remove) {
    const raw = lines(memoryText());
    const ops = [];
    (remove || []).forEach(function (t) {
      let i = raw.findIndex(function (l) { return norm(l) === norm(t); });
      if (i < 0 && norm(t).length >= 3) i = raw.findIndex(function (l) { return norm(l).indexOf(norm(t)) >= 0; });
      if (i >= 0) { ops.push({ op: 'remove', text: raw[i] }); raw.splice(i, 1); }
    });
    (add || []).forEach(function (t) {
      t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!t || raw.some(function (l) { return norm(l) === norm(t); })) return;
      raw.push(t); ops.push({ op: 'add', text: t });
    });
    if (ops.length) setMemoryText(raw.join('\n'));
    return ops;
  }

  // ---------- the exercise catalog the model may use ----------
  function customList(state) { const set = ((state || S().getState()) || {}).settings || {}; return Array.isArray(set.customExercises) ? set.customExercises : []; }
  function muscleOf(name) {
    const C = root.FitConfig || {};
    const m = C.EXERCISE_MUSCLES && C.EXERCISE_MUSCLES[name];
    const p = m && m.primary && m.primary[0];
    const map = { chest: 'chest', lats: 'back', upperback: 'back', lowerback: 'back', quads: 'legs', hamstrings: 'legs', glutes: 'legs', calves: 'legs', shoulders: 'shoulders', biceps: 'arms', triceps: 'arms', forearms: 'arms', abs: 'core' };
    return (p && map[p]) || 'other';
  }
  function catalog(state) {
    state = state || S().getState();
    const out = X().LIST.map(function (x) { return { id: x.id, name: x.name, m: x.m, eq: x.eq, c: x.c, st: x.st }; });
    const seen = {};
    out.forEach(function (x) { seen[norm(x.name)] = 1; });
    const all = ['gym', 'home', 'bw'];
    customList(state).forEach(function (c) {
      if (c && c.name && !seen[norm(c.name)]) { seen[norm(c.name)] = 1; out.push({ id: 'x:' + c.name, name: c.name, m: c.m || 'other', eq: all, c: 0, st: 0, mine: 1 }); }
    });
    const hist = {};
    (state.workouts || []).filter(function (w) { return !w.deletedAt; }).slice(-80).forEach(function (w) { (w.exercises || []).forEach(function (e) { if (e && e.name) hist[e.name] = (hist[e.name] || 0) + 1; }); });
    (state.templates || []).forEach(function (t) { (t.exercises || []).forEach(function (e) { if (e && e.name) hist[e.name] = (hist[e.name] || 0) + 3; }); });
    Object.keys(hist).sort(function (a, b) { return hist[b] - hist[a]; }).slice(0, 40).forEach(function (n) {
      if (!seen[norm(n)]) { seen[norm(n)] = 1; out.push({ id: 'h:' + n, name: n, m: muscleOf(n), eq: all, c: 0, st: (root.FitConfig && root.FitConfig.isStaticName && root.FitConfig.isStaticName(n)) ? 1 : 0, mine: 1 }); }
    });
    return out;
  }
  function byId(state) { const m = {}; catalog(state).forEach(function (x) { m[x.id] = x; }); return m; }
  function idOfName(name, map) {
    const n = norm(name);
    const k = Object.keys(map).find(function (i) { return norm(map[i].name) === n; });
    return k || 'h:' + name;
  }
  function addCustom(name, muscle) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) return null;
    const list = customList().slice();
    const i = list.findIndex(function (c) { return norm(c.name) === norm(name); });
    if (i >= 0) list[i] = { name: list[i].name, m: muscle || list[i].m || 'other' };
    else list.push({ name: name, m: muscle || 'other' });
    S().updateSettings({ customExercises: list });
    notify();
    return 'x:' + (i >= 0 ? list[i].name : name);
  }

  // ---------- the rows in scope ----------
  function planRows() { return (S().listTemplates() || []).filter(function (t) { return t.plan === TAG; }); }
  function sortDays(rows) { return rows.slice().sort(function (a, b) { return ((a.days || [])[0] == null ? 9 : a.days[0]) - ((b.days || [])[0] == null ? 9 : b.days[0]); }); }
  function isProg(sc) { return !!sc && String(sc).indexOf(PROG) === 0; }
  function progId(sc) { return isProg(sc) ? String(sc).slice(PROG.length) : ''; }
  function rowsIn(sc) {
    if (isProg(sc)) return sortDays(S().templatesOfProgram(progId(sc)));
    if (sc) { const t = S().getTemplate(sc); return t ? [t] : []; }
    return sortDays(planRows());
  }
  function hasPlan() { return planRows().length > 0; }
  function scopeTemplate() { return scope && !isProg(scope) ? S().getTemplate(scope) : null; }
  function scopeProgram() { return isProg(scope) ? S().getProgram(progId(scope)) : null; }
  function scopeKind(sc) { sc = sc === undefined ? scope : sc; return !sc ? '' : (isProg(sc) ? 'program' : 'template'); }
  function scopeMissing() { return !!scope && !(isProg(scope) ? scopeProgram() : scopeTemplate()); }
  function minutesOf(t) { const sets = (t.exercises || []).reduce(function (s, e) { return s + (Number(e.sets) || 0); }, 0); return Math.max(10, Math.round(sets * 3.2 / 5) * 5); }
  function weeklySets(rows) {
    const out = {};
    const map = {};
    catalog().forEach(function (x) { map[norm(x.name)] = x; });
    (rows || planRows()).forEach(function (t) {
      const times = Math.max(1, (t.days || []).length);
      (t.exercises || []).forEach(function (e) {
        const x = map[norm(e.name)];
        const m = x ? x.m : 'other';
        out[m] = (out[m] || 0) + (Number(e.sets) || 0) * times;
      });
    });
    return out;
  }
  // compact form for the model: exercises by catalog id
  function compact(rows, state) {
    const map = byId(state);
    return rows.map(function (t) {
      return { name: t.name, wd: (t.days || [])[0] == null ? 0 : t.days[0], type: t.type || 'custom',
        ex: (t.exercises || []).map(function (e) {
          const o = { id: idOfName(e.name, map), s: Number(e.sets) || 0, min: Number(e.repsMin) || 0, max: Number(e.repsMax) || 0, r: Number(e.restSec) || 0 };
          if (e.supersetId) o.ss = 1;
          if (e.notes) o.n = String(e.notes).slice(0, 40);
          return o;
        }) };
    });
  }

  // ---------- chat state (this device), one conversation per scope ----------
  function key(sc) { return sc ? (isProg(sc) ? 'prog:' + progId(sc) : 'tpl:' + sc) : 'plan'; }
  function freshChat(base, hasBase) { return { messages: [], changes: [], base: base || null, hasBase: !!hasBase }; }
  function lastAt(c) { const m = (c && c.messages) || []; for (let i = m.length - 1; i >= 0; i--) { const t = Date.parse(m[i].at || ''); if (Number.isFinite(t)) return t; } return null; }
  function readStore() {
    if (store) return store;
    try { store = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null'); } catch (e) { store = null; }
    if (!store || typeof store !== 'object' || Array.isArray(store)) store = {};
    if (Array.isArray(store.messages)) store = { plan: store }; // prototype shape
    return store;
  }
  function load() {
    const st = readStore();
    const k = key(scope);
    let c = st[k];
    if (!c || !Array.isArray(c.messages)) c = st[k] = freshChat();
    if (!Array.isArray(c.changes)) c.changes = [];
    const t = lastAt(c);
    if (!busy && t != null && clock() - t > IDLE_MS) { c = st[k] = freshChat(); c.autoReset = now(); persist(); }
    return c;
  }
  function persist() {
    const st = readStore();
    const tpl = Object.keys(st).filter(function (k) { return k.indexOf('tpl:') === 0 || k.indexOf('prog:') === 0; });
    if (tpl.length > MAX_TPL_CHATS) {
      tpl.sort(function (a, b) { return (lastAt(st[a]) || 0) - (lastAt(st[b]) || 0); }).slice(0, tpl.length - MAX_TPL_CHATS).forEach(function (k) { if (k !== key(scope)) delete st[k]; });
    }
    try { localStorage.setItem(CHAT_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ }
  }
  function setScope(id) { if (busy) return false; scope = id || null; load(); notify(); return true; }
  function newConversation() { if (busy) return false; readStore()[key(scope)] = freshChat(); persist(); notify(); return true; }

  // ---------- the request ----------
  function recovery(state) {
    try { const snap = E().metricSnapshot(state, E().todayISO()); return snap && snap.recoveryPct != null ? Math.round(Number(snap.recoveryPct)) : null; } catch (e) { return null; }
  }
  function namedHint(named) {
    const have = (named || []).filter(function (n) { return n.found; });
    const miss = (named || []).filter(function (n) { return !n.found; });
    const parts = [];
    if (have.length) parts.push('התרגיל שביקשתי בקטלוג: ' + have.map(function (n) { return n.found; }).join(', '));
    if (miss.length) parts.push('לא בקטלוג: ' + miss.map(function (n) { return '«' + n.phrase + '»'; }).join(', ') + ' — אל תמציא, כתוב שאין');
    return parts.length ? '\n[' + parts.join('; ') + ']' : '';
  }
  function requestBody(state, fresh) {
    const chat = load();
    const hist = chat.messages.filter(function (m) { return !m.error && m.text; }).slice(-HISTORY);
    const rows = rowsIn(scope);
    const body = {
      messages: hist.map(function (m, i) {
        const hint = i === hist.length - 1 && m.role === 'user' ? namedHint(m.named) : '';
        return { role: m.role === 'user' ? 'user' : 'model', text: String(m.text).slice(0, 600 - hint.length) + hint };
      }),
      memory: memoryForModel(state),
      current: fresh || !rows.length ? null : compact(rows, state),
      catalog: catalog(state).map(function (x) { return [x.id, x.name, x.m, x.eq.join('/'), x.c ? 'c' : '', x.st ? 'st' : ''].join('|'); }),
      recovery: recovery(state)
    };
    if (scope && !isProg(scope)) body.scope = 'template';
    lastBody = body;
    return body;
  }

  // The user named an exercise («תוסיף נטיית גו»): the code checks the catalog,
  // like the menu chat's named-product resolver.
  function namedExercises(text, state) {
    const out = [];
    const re = /(?:תוסיף|הוסף|תכניס|תשים|שים|תחליף ל|תחליף ב|במקום זה|להוסיף)(?: לי)?(?: את)?(?: ה(?=\S{3,}))? ([^,.\n]{2,30})/g;
    let m;
    const cat = catalog(state);
    while ((m = re.exec(String(text || '')))) {
      const phrase = m[1].replace(/\s+(ביום|ליום|באימון|לאימון|בכל|במקום|אחרי|לפני|עם|ו)(\s.*)?$/, '').replace(/^ה(?=\S{3,})/, '').trim();
      // generic asks («תרגיל לבטן», «עוד סט», «משהו לגב») are not exercise names (\b does not work on Hebrew)
      if (!phrase || /^(סט|סטים|חזרות|עוד|יום|ימים|תרגיל|תרגילים|משהו|דקות|אחד|אחת|קצת|גם)(?=\s|$)/.test(phrase) ||
        /^[לב]?(בטן|גב|חזה|רגליים|רגל|כתפיים|כתף|ידיים|יד|זרועות|ישבן|תאומים|יום|סוף|התחלה)(?=\s|$)/.test(phrase)) continue;
      const n = norm(phrase);
      const hit = cat.find(function (x) { return norm(x.name) === n; }) ||
        cat.find(function (x) { const xn = norm(x.name); return n.length >= 3 && (xn.indexOf(n) === 0 || n.indexOf(xn) === 0); });
      out.push({ phrase: phrase, found: hit ? hit.id : '' });
    }
    return out;
  }

  // ---------- send / run / apply ----------
  function available() { return !!provider || !!(root.FitAI && root.FitAI.available && root.FitAI.available() && root.FitAI.planChat); }
  function callModel(body, hooks) {
    if (provider) return Promise.resolve().then(function () { return provider(body, hooks); });
    if (!root.FitAI || !root.FitAI.planChat) return Promise.reject(new Error('ה-AI לא זמין כרגע.'));
    return root.FitAI.planChat(body, hooks);
  }
  function send(text, opts) {
    opts = opts || {};
    text = String(text || '').trim().slice(0, 500);
    if (!text || busy) return Promise.resolve(null);
    if (scopeMissing()) return Promise.resolve(null);
    let chat = load();
    if (opts.fresh && !scope) { chat = readStore().plan = freshChat(clone(planRows()), true); }
    const um = { id: uid(), role: 'user', text: text, at: now() };
    const named = namedExercises(text);
    if (named.length) um.named = named;
    chat.messages.push(um);
    chat.messages = chat.messages.slice(-60);
    persist();
    return run(text, opts);
  }
  function run(text, opts) {
    const sc = scope;
    busy = true;
    streamText = ''; streamAction = '';
    notify();
    let body = null;
    try { body = requestBody(S().getState(), !!opts.fresh); } catch (e) { body = null; }
    let raw = '';
    const hooks = {
      onText: function (t) {
        raw += t;
        const rep = partialReply(raw);
        const am = streamAction ? null : /"action"\s*:\s*"(\w+)"/.exec(raw);
        const act = am ? am[1] : streamAction;
        if (rep !== streamText || act !== streamAction) { streamText = rep; streamAction = act; notifyStream(); }
      },
      onReset: function () { raw = ''; if (streamText || streamAction) { streamText = ''; streamAction = ''; notifyStream(); } }
    };
    const p = body ? callModel(body, hooks) : Promise.reject(new Error('לא הצלחתי להכין את הבקשה.'));
    function done(fn) {
      return function (x) {
        busy = false; streamText = ''; streamAction = '';
        const prev = scope; scope = sc; // the answer belongs to the scope it was asked in
        let msg;
        try { msg = fn(x); } catch (e) { msg = failMsg(e, text); }
        scope = prev;
        notify();
        return msg;
      };
    }
    return p.then(done(function (r) { return apply(r); }), done(function (err) { return failMsg(err, text); }));
  }
  function failMsg(err, text) {
    const chat = load();
    const msg = { id: uid(), role: 'model', error: true, text: (err && err.message) || 'ה-AI לא זמין כרגע.', retry: text, at: now() };
    chat.messages.push(msg); persist(); return msg;
  }
  function retry(id) {
    const chat = load();
    const i = chat.messages.findIndex(function (m) { return m.id === id && m.error; });
    if (i < 0 || busy) return Promise.resolve(null);
    const text = chat.messages[i].retry;
    chat.messages.splice(i, 1);
    if (chat.messages.length && chat.messages[chat.messages.length - 1].role === 'user' && chat.messages[chat.messages.length - 1].text === text) chat.messages.pop();
    persist();
    return send(text);
  }

  // an exercise that stays keeps what the user set (weight, mode, holds, notes)
  function mergeEx(oldList, row) {
    const used = {};
    return (row.exercises || []).map(function (e) {
      const k = (oldList || []).findIndex(function (o, i) { return !used[i] && norm(o.name) === norm(e.name); });
      if (k < 0) return e;
      used[k] = 1;
      const o = oldList[k];
      const out = Object.assign({}, e, { id: o.id, weight: o.weight, bodyweight: o.bodyweight, static: o.static, repsMode: o.repsMode || 'range' });
      if (o.static) { out.secsMin = o.secsMin; out.secsMax = o.secsMax; }
      if (o.repsMode === 'max') { out.repsMin = o.repsMin; out.repsMax = o.repsMax; }
      if (!e.notes && o.notes) out.notes = o.notes;
      return out;
    });
  }
  function exText(e) { return e.static || (!e.repsMin && !e.repsMax) ? e.sets + '×' + (e.secsMin || '') + ' שנ׳' : e.sets + '×' + e.repsMin + (e.repsMax !== e.repsMin ? '–' + e.repsMax : ''); }
  function dayLines(before, after) {
    const out = [];
    if (!(before || []).length && (after || []).length) {
      return [{ day: 'תוכנית חדשה', id: '', text: after.length + ' ימים · ' + after.reduce(function (s, t) { return s + (t.exercises || []).length; }, 0) + ' תרגילים' }];
    }
    const bid = {};
    (before || []).forEach(function (t) { bid[t.id] = t; });
    const aid = {};
    (after || []).forEach(function (t) { aid[t.id] = t; });
    (after || []).forEach(function (t) {
      const b = bid[t.id];
      if (!b) { out.push({ day: t.name, id: t.id, text: 'יום חדש · ' + (t.exercises || []).length + ' תרגילים' }); return; }
      const be = (b.exercises || []).map(function (e) { return e.name; }), ae = (t.exercises || []).map(function (e) { return e.name; });
      const gone = be.filter(function (n) { return ae.indexOf(n) < 0; });
      const added = ae.filter(function (n) { return be.indexOf(n) < 0; });
      const parts = [];
      if (b.name !== t.name) parts.push('שם: ' + b.name + ' ← ' + t.name);
      for (let i = 0; i < Math.max(gone.length, added.length); i++) {
        if (gone[i] && added[i]) parts.push(gone[i] + ' ← ' + added[i]);
        else if (added[i]) parts.push('נוסף: ' + added[i]);
        else parts.push('הוסר: ' + gone[i]);
      }
      (t.exercises || []).forEach(function (e) {
        const o = (b.exercises || []).find(function (x) { return x.name === e.name; });
        if (o && exText(o) !== exText(e)) parts.push(e.name + ' ' + exText(o) + ' ← ' + exText(e));
      });
      if (!parts.length && JSON.stringify(be) !== JSON.stringify(ae)) parts.push('סדר התרגילים השתנה');
      if (!parts.length && (b.days || []).join() !== (t.days || []).join()) parts.push('הועבר ליום אחר');
      if (parts.length) out.push({ day: t.name, id: t.id, text: parts.join(' · ') });
    });
    (before || []).forEach(function (t) { if (!aid[t.id]) out.push({ day: t.name, id: t.id, text: 'הוסר', removed: true }); });
    return out;
  }
  // write rows for the touched ids: snapshot rows come back as they were, ids not in it go away
  function restore(snapshot, ids) {
    const St = S();
    const snapIds = {};
    (snapshot || []).forEach(function (t) { snapIds[t.id] = 1; });
    (ids || []).forEach(function (id) { if (!snapIds[id] && St.getTemplate(id)) St.deleteTemplate(id); });
    (snapshot || []).forEach(function (t) {
      if (St.getTemplate(t.id)) St.updateTemplate(t.id, clone(t));
      else St.addTemplate(clone(t));
    });
  }
  // undoing the change that created a program (and its workouts) removes the empty program too
  function dropEmptyProgram(id) { if (id && S().getProgram(id) && !S().templatesOfProgram(id).length) S().deleteProgram(id); }
  function sig(rows) { return JSON.stringify((rows || []).map(function (t) { return [t.id, t.name, (t.days || []).join(), (t.exercises || []).map(function (e) { return [e.name, e.sets, e.repsMin, e.repsMax, e.restSec]; })]; })); }
  function currentOf(ids) { return ids.map(function (id) { return S().getTemplate(id); }).filter(Boolean); }

  function apply(r) {
    r = r || {};
    const chat = load();
    const action = String(r.action || 'none');
    const msg = { id: uid(), role: 'model', text: String(r.reply || '').slice(0, 600), action: action, at: now() };
    const lastUser = chat.messages.slice().reverse().find(function (m) { return m.role === 'user'; });
    const mem = r.memory || {};
    const ops = applyMemoryOps((mem.add || []).map(function (a) { return a && typeof a === 'object' ? a.text : a; }), mem.remove || []);
    if (ops.length) msg.mem = ops;
    const sug = (Array.isArray(r.suggestions) ? r.suggestions : []).map(function (x) { return String(x || '').trim().slice(0, 40); }).filter(Boolean).slice(0, 3);
    if (sug.length) msg.suggestions = sug;
    if ((action === 'build' || action === 'edit') && Array.isArray(r.days) && r.days.length) {
      const map = byId();
      let dropped = 0;
      let days = r.days.map(function (d) {
        return { name: String(d.name || 'אימון').slice(0, 30), weekday: Math.max(0, Math.min(6, Math.round(Number(d.weekday) || 0))), type: d.type || 'custom',
          exercises: (d.exercises || []).map(function (e) {
            const x = map[e.exId];
            if (!x) { dropped++; return null; }
            const st = !!x.st;
            return { name: x.name, sets: Math.max(1, Math.min(10, Math.round(Number(e.sets) || 3))), repsMin: st ? 0 : Math.max(1, Number(e.repsMin) || 8),
              repsMax: st ? 0 : Math.max(Number(e.repsMin) || 8, Number(e.repsMax) || Number(e.repsMin) || 8),
              restSec: Number(e.restSec) || 90, supersetWithNext: !!e.supersetWithNext, notes: String(e.notes || '').slice(0, 80) };
          }).filter(Boolean) };
      }).filter(function (d) { return d.exercises.length; });
      if (scopeKind() === 'template') days = days.slice(0, 1);
      if (!days.length) throw new Error('ה-AI החזיר תוכנית שלא הצלחתי לקרוא.');
      if (dropped) msg.dropped = dropped;
      const before = clone(rowsIn(scope));
      const rows = root.FitAI.planToTemplates(S().getState(), { days: days });
      let createdProgram = null;
      if (scopeKind() === 'template') {
        const old = before[0];
        const row = rows[0];
        row.id = old.id; row.days = (old.days || []).slice(); row.plan = old.plan || '';
        if (!row.type || row.type === 'custom') row.type = old.type || row.type;
        row.exercises = mergeEx(old.exercises, row);
      } else {
        const free = before.slice();
        const inProg = scopeKind() === 'program';
        // the program these workouts live in: the scoped one, the plan's own, or a new one
        let pid = inProg ? progId(scope) : '';
        if (!pid) {
          const cnt = {};
          before.forEach(function (b) { if (b.programId && S().getProgram(b.programId)) cnt[b.programId] = (cnt[b.programId] || 0) + 1; });
          pid = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0] || '';
        }
        if (!pid) {
          const nm = typeof r.program === 'string' && r.program.trim() ? r.program : S().suggestProgramName(rows);
          const created = S().addProgram(nm);
          if (created) { pid = created.id; createdProgram = created; }
        }
        rows.forEach(function (row) {
          row.plan = inProg ? '' : TAG;
          row.programId = pid;
          let k = free.findIndex(function (b) { return b.name === row.name; });
          if (k < 0 && action === 'edit') k = free.findIndex(function (b) { return (b.days || [])[0] === row.days[0]; });
          if (k >= 0) { row.id = free[k].id; row.exercises = mergeEx(free[k].exercises, row); if (inProg) row.plan = free[k].plan || ''; if (!(free[k].days || []).length) row.days = []; free.splice(k, 1); }
          else row.id = uid();
        });
      }
      const ids = before.map(function (t) { return t.id; });
      rows.forEach(function (t) { if (ids.indexOf(t.id) < 0) ids.push(t.id); });
      restore(rows, ids);
      const after = clone(currentOf(rows.map(function (t) { return t.id; })));
      const dl = dayLines(before, after);
      if (createdProgram && dl.length) {
        if (dl[0].day === 'תוכנית חדשה') dl[0].text += ' · תוכנית «' + createdProgram.name + '»';
        else dl.unshift({ day: 'תוכנית', id: '', text: 'נוצרה «' + createdProgram.name + '»' });
      }
      if (createdProgram && !dl.length) S().deleteProgram(createdProgram.id);
      if (dl.length) {
        if (!chat.hasBase) { chat.base = before; chat.hasBase = true; }
        const ch = { id: uid(), msg: msg.id, before: before, after: after, ids: ids, lines: dl, undone: false };
        if (createdProgram) ch.newProgram = createdProgram.id;
        chat.changes.push(ch);
        chat.changes = chat.changes.slice(-30);
        msg.change = ch.id;
        if (!msg.text) msg.text = scope ? 'עדכנתי את האימון.' : 'עדכנתי את התוכנית.';
      }
    } else if (action === 'ask') msg.ask = true;
    if (!msg.text) msg.text = ops.length ? 'עדכנתי את הזיכרון.' : 'לא שיניתי כלום.';
    const miss = ((lastUser && lastUser.named) || []).filter(function (n) { return !n.found; });
    if (miss.length) msg.missing = miss;
    chat.messages.push(msg);
    chat.messages = chat.messages.slice(-60);
    persist();
    return msg;
  }

  // ---------- undo ----------
  function change(id) { return load().changes.find(function (c) { return c.id === id; }) || null; }
  function undoChange(id) {
    const ch = change(id);
    if (!ch || ch.undone) return { ok: false };
    const ids = ch.ids || (ch.after || []).map(function (t) { return t.id; });
    if (sig(currentOf((ch.after || []).map(function (t) { return t.id; }))) !== sig(ch.after)) return { ok: false };
    restore(ch.before, ids);
    dropEmptyProgram(ch.newProgram);
    ch.undone = true;
    persist(); notify();
    return { ok: true };
  }
  function activeChanges() { return load().changes.filter(function (c) { return !c.undone; }).length; }
  function canUndoAll() { const c = load(); return !!(c.hasBase && c.changes.some(function (x) { return !x.undone; })); }
  function undoAll() {
    const c = load();
    if (!c.hasBase || !c.changes.some(function (x) { return !x.undone; })) return false;
    const ids = [];
    c.changes.forEach(function (x) { (x.ids || []).forEach(function (i) { if (ids.indexOf(i) < 0) ids.push(i); }); });
    restore(c.base || [], ids);
    c.changes.forEach(function (x) { dropEmptyProgram(x.newProgram); x.undone = true; });
    persist(); notify();
    return true;
  }
  function undoMemory(msgId) {
    const c = load();
    const msg = c.messages.find(function (m) { return m.id === msgId; });
    if (!msg || !msg.mem || msg.memUndone) return false;
    const raw = lines(memoryText());
    msg.mem.slice().reverse().forEach(function (op) {
      const i = raw.findIndex(function (l) { return norm(l) === norm(op.text); });
      if (op.op === 'add' && i >= 0) raw.splice(i, 1);
      else if (op.op === 'remove' && i < 0) raw.push(op.text);
    });
    setMemoryText(raw.join('\n'));
    msg.memUndone = true; persist(); notify();
    return true;
  }
  function latestModelId() { const m = load().messages; for (let i = m.length - 1; i >= 0; i--) if (m[i].role === 'model') return m[i].id; return null; }
  function chips() {
    const m = load().messages;
    const last = m[m.length - 1];
    if (last && last.role === 'model' && last.suggestions && last.suggestions.length) return last.suggestions;
    if (scopeKind() === 'template') return ['להחליף תרגיל', 'לקצר ל-45 דקות', 'עוד סט לתרגיל הראשון'];
    if (scopeKind() === 'program') return rowsIn(scope).length ? ['להחליף תרגיל', 'יום קצר יותר', 'עוד כתפיים'] : ['3 ימים בשבוע, חדר כושר', '4 ימים, מסה', 'אימוני בית, משקל גוף'];
    return hasPlan() ? ['להחליף תרגיל', 'יום קצר יותר', 'עוד כתפיים'] : ['3 ימים בשבוע, חדר כושר', '4 ימים, מסה', 'אימוני בית, משקל גוף'];
  }

  root.FitWorkoutChat = {
    TAG: TAG, HISTORY: HISTORY, MEM_MAX: MEM_MAX, IDLE_MS: IDLE_MS,
    setProvider: function (fn) { provider = typeof fn === 'function' ? fn : null; },
    setClock: function (fn) { clock = typeof fn === 'function' ? fn : function () { return Date.now(); }; },
    available: available, isBusy: function () { return busy; },
    scope: function () { return scope; }, setScope: setScope, scopeTemplate: scopeTemplate, scopeProgram: scopeProgram, scopeKind: scopeKind, PROG: PROG, scopeMissing: scopeMissing,
    messages: function () { return load().messages; }, state: function () { return load(); },
    send: send, retry: retry, newConversation: newConversation,
    memoryText: memoryText, setMemoryText: setMemoryText, memory: memory, applyMemoryOps: applyMemoryOps,
    catalog: catalog, addCustom: addCustom, namedExercises: namedExercises,
    rows: function () { return rowsIn(scope); }, planRows: function () { return sortDays(planRows()); }, hasPlan: hasPlan,
    weeklySets: weeklySets, minutesOf: minutesOf, compact: compact,
    change: change, undoChange: undoChange, undoAll: undoAll, undoMemory: undoMemory, activeChanges: activeChanges, canUndoAll: canUndoAll,
    latestModelId: latestModelId, chips: chips, lastBody: function () { return lastBody; },
    streamText: function () { return streamText; }, streamAction: function () { return streamAction; },
    onChange: function (fn) { listeners.push(fn); }, onStream: function (fn) { streamListeners.push(fn); },
    _reset: function () { store = null; scope = null; busy = false; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
