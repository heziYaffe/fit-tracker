/* פיט — the menu chat (v48, v49). One AI flow for the menu: every message goes
   to the model with the recent conversation, the current menu, the memory card
   (free text, like a system prompt) and the targets from Settings. The reply
   streams in, then can build a menu, edit it, ask a question or just answer,
   add/remove memory lines and suggest follow-ups. Changes go straight to
   «התפריט שלי» (all week) and can be undone one by one or all together.
   Nutrition always comes from the food table. */
(function (root) {
  'use strict';

  const CHAT_KEY = 'hazi-fit-menu-chat';
  const MENU_NAME = 'התפריט שלי';
  const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
  const GOAL_LABEL = { cut: 'חיטוב', bulk: 'מסה' };
  // v53: the model sees the last HISTORY messages only (memory + the current
  // menu are always sent), and a conversation idle for IDLE_MS starts over.
  const HISTORY = 10;
  const IDLE_MS = 6 * 60 * 60 * 1000;
  let clock = function () { return Date.now(); };

  let provider = null;
  let busy = false;
  let streamText = '';
  let streamAction = '';
  const streamListeners = [];
  let chat = null;
  const listeners = [];

  function S() { return root.FitStore; }
  function F() { return root.FitFood; }
  function E() { return root.FitEngine; }
  function uid() { return S() && S().uid ? S().uid() : 'm' + Math.random().toString(36).slice(2, 10); }
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function now() { return new Date(clock()).toISOString(); }
  function norm(t) { return String(t || '').replace(/["'`.,!?״]/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function notify() { listeners.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } }); }
  function notifyStream() { streamListeners.forEach(function (fn) { try { fn(streamText, streamAction); } catch (e) { /* ignore */ } }); }

  // The `reply` string from a JSON object that is still being written:
  // '{"reply":"שלום \"ע' → 'שלום "ע'. Stops before an incomplete escape.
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
        if (n === 'u') {
          const hex = raw.substr(i + 2, 4);
          if (hex.length < 4) break;
          const code = parseInt(hex, 16);
          if (!isNaN(code)) out += String.fromCharCode(code);
          i += 6;
          continue;
        }
        out += Object.prototype.hasOwnProperty.call(ESC, n) ? ESC[n] : n;
        i += 2;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  }

  // ---------- memory card («מה אני יודע עליך») ----------
  // v49: free text, like a system prompt. Sent to the model as is with every
  // message; the model may add or remove whole lines. No code-level blocking:
  // the model is trusted with "לא אוכל ..." lines.
  const MEM_MAX = 3000;
  function lines(text) { return String(text || '').split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean); }

  // Built once from what older versions saved: the v48 memory items, or the
  // wizard's preferences (chips, dislikes, words).
  function migrateMemory(set) {
    set = set || {};
    const out = [];
    function push(t) { t = String(t || '').replace(/\s+/g, ' ').trim(); if (t && !out.some(function (x) { return norm(x) === norm(t); })) out.push(t); }
    if (Array.isArray(set.menuMemory)) {
      set.menuMemory.forEach(function (m) {
        const t = String((m && m.text) || '').trim();
        if (!t) return;
        if (m.cat === 'avoid') push(/^(לא|בלי)\s/.test(t) ? t : 'לא אוכל ' + t);
        else if (m.cat === 'like') push(/^(אוהב|מעדיף)/.test(t) ? t : 'אוהב ' + t);
        else if (m.cat === 'goal') push(/^מטרה/.test(t) ? t : 'מטרה: ' + t);
        else push(t);
      });
      return out.join('\n');
    }
    const p = set.menuPrefs || {};
    const Fd = F();
    (p.excludes || []).forEach(function (id) {
      const o = ((Fd && Fd.EXCLUDE_OPTIONS) || []).find(function (x) { return x.id === id; });
      if (!o) return;
      push(id === 'veg' ? 'צמחוני' : 'לא אוכל ' + o.label.replace(/^בלי\s+/, ''));
    });
    (p.dislikes || []).forEach(function (id) { const f = Fd && Fd.byId ? Fd.byId[id] : null; if (f) push('לא אוכל ' + f.name); });
    (p.dislikeTerms || []).forEach(function (t) { if (t) push('לא אוכל ' + t); });
    if (Number(p.meals) && Number(p.meals) !== 4) push(p.meals + ' ארוחות ביום');
    if (GOAL_LABEL[p.goal]) push('מטרה: ' + GOAL_LABEL[p.goal]);
    return out.join('\n');
  }

  function memoryText(state) {
    state = state || S().getState();
    const set = (state && state.settings) || {};
    return typeof set.menuMemoryText === 'string' ? set.menuMemoryText : migrateMemory(set);
  }
  function setMemoryText(text) {
    const t = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, MEM_MAX);
    S().updateSettings({ menuMemoryText: t });
    notify();
    return t;
  }
  function memory(state) { return lines(memoryText(state)); }
  // v64: what the model sees = the user's memory + one profile line (goal, activity, body numbers; never a name or birth date)
  function memoryForModel(state) {
    const line = E() && E().profileLineForAI ? E().profileLineForAI(state) : '';
    const mem = memoryText(state);
    if (!line) return mem;
    return (mem.slice(0, Math.max(0, MEM_MAX - line.length - 1)) + '\n' + line).replace(/^\n/, '');
  }

  // The model's line edits. Returns the ops that really changed something.
  function findLine(list, t) {
    const n = norm(t);
    if (!n) return -1;
    let i = list.findIndex(function (l) { return norm(l) === n; });
    if (i < 0 && n.length >= 3) i = list.findIndex(function (l) { const m = norm(l); return m.indexOf(n) >= 0 || n.indexOf(m) >= 0; });
    return i;
  }
  function applyMemoryOps(add, remove) {
    const raw = memoryText().split('\n');
    const ops = [];
    (remove || []).forEach(function (t) {
      const live = raw.map(function (l) { return l.replace(/\s+/g, ' ').trim(); });
      const keyed = live.map(function (l, i) { return { l: l, i: i }; }).filter(function (x) { return x.l; });
      const k = findLine(keyed.map(function (x) { return x.l; }), t);
      if (k < 0) return;
      ops.push({ op: 'remove', text: keyed[k].l });
      raw.splice(keyed[k].i, 1);
    });
    (add || []).forEach(function (t) {
      t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!t) return;
      if (raw.some(function (l) { return norm(l) === norm(t); })) return;
      while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
      raw.push(t);
      ops.push({ op: 'add', text: t });
    });
    if (ops.length) setMemoryText(raw.join('\n'));
    return ops;
  }

  // FitFood prefs for the menu engine. v49: nothing blocked in code.
  function prefs(state, extraText) {
    return { excludes: [], dislikes: [], rules: [], note: String(extraText || '') };
  }

  function targets(state) {
    state = state || S().getState();
    return E().nutritionTargets(state);
  }

  // ---------- chat state (this device) ----------
  function freshChat(base, hasBase) { return { messages: [], changes: [], base: base || null, hasBase: !!hasBase }; }
  function load() {
    if (!chat) {
      try { chat = JSON.parse(localStorage.getItem(CHAT_KEY) || 'null'); } catch (e) { chat = null; }
      if (!chat || !Array.isArray(chat.messages)) chat = freshChat();
      if (!Array.isArray(chat.changes)) chat.changes = [];
    }
    if (!busy && idleTooLong(chat)) { chat = freshChat(); chat.autoReset = now(); persist(); }
    return chat;
  }
  // v53: no message for 6 hours → a new conversation (menu + memory stay)
  function lastAt(c) {
    const msgs = (c && c.messages) || [];
    for (let i = msgs.length - 1; i >= 0; i--) { const t = Date.parse(msgs[i].at || ''); if (Number.isFinite(t)) return t; }
    return null;
  }
  function idleTooLong(c) { const t = lastAt(c); return t != null && clock() - t > IDLE_MS; }
  // «שיחה חדשה»: the messages and undo history go; the menu and memory stay
  function newConversation() {
    if (busy) return false;
    chat = freshChat();
    persist();
    notify();
    return true;
  }

  // ---------- the user's own products (v53) = the food library (v54) ----------
  // Library foods with a known serving weight are table foods for the log;
  // the best 30 (by uses/recency; foods in the saved menu first) also go to the chat catalog with their per-100 g values; ids are «lib:<row id>»
  // (v53 products keep their «c_…» id so saved menus still resolve).
  function libSpecs() {
    const St = S();
    if (St.tidyLibrary) St.tidyLibrary(); else if (St.migrateCustomFoods) St.migrateCustomFoods();
    return (St.listFoods ? St.listFoods() : []).filter(function (f) { return !f.dbId && Number(f.grams) > 0 && (f.per100 || Number(f.calories) > 0); })
      .slice(0, 300).map(function (f) {
        const it = St.libraryItem(f);
        return { id: f.fid || ('lib:' + f.id), lib: f.id, name: f.name, k: it.per100.k, p: it.per100.p, c: it.per100.c, f: it.per100.f, g: f.grams, un: f.unit || '', tags: f.tags || (F().tagsFromName ? F().tagsFromName(f.name) : []), code: f.code || '' };
      });
  }
  function libSpecsMenuFirst() {
    const list = libSpecs();
    const m = savedMenu();
    const inMenu = {};
    ((m && m.meals) || []).forEach(function (meal) { (meal.foods || []).forEach(function (f) { if (f.dbId) inMenu[f.dbId] = 1; }); });
    return list.filter(function (x) { return inMenu[x.id]; }).concat(list.filter(function (x) { return !inMenu[x.id]; }));
  }
  let customSig = null;
  function syncCustom() {
    const Fd = F();
    if (!Fd || !Fd.setCustomFoods || !S().listFoods) return;
    const list = libSpecsMenuFirst();
    const sig = JSON.stringify(list);
    if (sig === customSig) return;
    customSig = sig;
    Fd.setCustomFoods(list);
  }
  function addProduct(spec) {
    const Fd = F();
    const food = Fd.customFood(spec);
    if (!food) return null;
    const row = S().saveToLibrary({ name: food.name, grams: food.u.g, per100: { k: food.k, p: food.p, c: food.c, f: food.f }, code: food.code || '',
      unit: spec.un || '', tags: food.tags, source: spec.code ? 'Open Food Facts' : 'label' }, { revive: true, name: true });
    if (!row) return null;
    if (!row.fid) { row.fid = 'lib:' + row.id; S().updateFood(row.id, { fid: row.fid }); }
    if (!row.lastUsedAt) S().updateFood(row.id, { lastUsedAt: new Date().toISOString() });
    syncCustom();
    notify();
    return Fd.byId[row.fid] || food;
  }
  function removeProduct(id) {
    const row = (S().listFoods() || []).find(function (f) { return f.fid === id || f.id === id; });
    if (!row) return false;
    S().deleteFood(row.id);
    syncCustom();
    notify();
    return true;
  }
  function products() { syncCustom(); return F().customFoods ? F().customFoods() : []; }
  function persist() { try { localStorage.setItem(CHAT_KEY, JSON.stringify(chat)); } catch (e) { /* ignore */ } }

  // ---------- the saved menu ----------
  function savedMenu() { return (S().listMenus() || []).find(function (m) { return m.name === MENU_NAME; }) || null; }
  function currentMeals() { const m = savedMenu(); return m && m.meals && m.meals.length ? normalizeSlots(m.meals) : null; }

  // ---------- fixed meal (slot) names ----------
  // v50: meal names are the app's slots, never the model's free text.
  const SLOTS = ['בוקר', 'ביניים בוקר', 'צהריים', 'ביניים אחה״צ', 'לפני אימון', 'אחרי אימון', 'ערב', 'לפני השינה'];
  const DAY_ORDER = ['בוקר', 'ביניים בוקר', 'צהריים', 'ביניים אחה״צ', 'ערב', 'לפני השינה'];
  function minutes(time) {
    const m = /^\s*(\d{1,2})[:.](\d{2})/.exec(String(time || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }
  function slotByTime(min) {
    if (min == null) return null;
    if (min < 10 * 60 + 30) return 'בוקר';
    if (min < 12 * 60) return 'ביניים בוקר';
    if (min < 15 * 60) return 'צהריים';
    if (min < 18 * 60 + 30) return 'ביניים אחה״צ';
    if (min < 22 * 60) return 'ערב';
    return 'לפני השינה';
  }
  // One meal's slot from its name (typos included) and time; null = unknown.
  function slotName(name, time) {
    const n = String(name || '').replace(/["'`׳״.,:\-–()]/g, ' ').replace(/\bארוחת\b|ארוחת /g, ' ').replace(/\s+/g, ' ').trim();
    const min = minutes(time);
    if (SLOTS.indexOf(String(name || '').trim()) >= 0) return String(name).trim();
    if (/אימון/.test(n)) return /אחרי|אחר |לאחר/.test(n) ? 'אחרי אימון' : 'לפני אימון';
    if (/שינה|לילה/.test(n)) return 'לפני השינה';
    const snack = /בי+נ?י+ם|נשנוש|חטיף|ביניים/.test(n);
    const morning = /ב[ו]?ק[ו]?ר/.test(n);
    const aft = /אחה|אחר הצ|אחרי הצ/.test(n);
    const noon = /צה?רי?י?ם|צהרים/.test(n) && !aft;
    const eve = /ערב/.test(n);
    if (snack) {
      if (morning) return 'ביניים בוקר';
      if (aft || noon) return 'ביניים אחה״צ';
      if (min != null) return min < 12 * 60 + 30 ? 'ביניים בוקר' : (min >= 21 * 60 ? 'לפני השינה' : 'ביניים אחה״צ');
      return null;
    }
    if (aft) return 'ביניים אחה״צ';
    if (morning) return 'בוקר';
    if (noon) return 'צהריים';
    if (eve) return 'ערב';
    return slotByTime(min);
  }
  // Every meal gets a slot name, unique in the day; unknowns by position.
  function normalizeSlots(meals) {
    if (!Array.isArray(meals)) return meals;
    const used = {};
    const names = meals.map(function (m) { return slotName(m && m.name, m && m.time); });
    const out = meals.map(function (m, i) {
      let n = names[i];
      if (n && used[n]) { const t = slotByTime(minutes(m && m.time)); n = t && !used[t] ? t : null; }
      if (!n) {
        let prev = -1;
        for (let j = i - 1; j >= 0 && prev < 0; j--) { const k = DAY_ORDER.indexOf(names[j] || ''); if (k >= 0) prev = k; }
        n = DAY_ORDER.slice(prev + 1).find(function (x) { return !used[x]; }) || DAY_ORDER.find(function (x) { return !used[x]; }) || null;
      }
      if (!n) { let k = 2; n = 'ארוחה ' + (i + 1); while (used[n]) n = 'ארוחה ' + (i + 1) + '.' + (k++); }
      names[i] = n;
      used[n] = true;
      return m && m.name === n ? m : Object.assign({}, m, { name: n });
    });
    return out.every(function (m, i) { return m === meals[i]; }) ? meals : out;
  }
  function byName(list, name) { return (list || []).find(function (m) { return m && m.name === name; }) || null; }
  // what a person sees as "the meal changed": foods, grams or time
  function sameContent(a, b) { return !!(a && b && (a.time || '') === (b.time || '') && sameFoods(a.foods, b.foods)); }
  // names whose content differs between two menus (+ removed ones)
  function diffNames(before, after) {
    const names = [], removed = [];
    (after || []).forEach(function (m) { if (!sameContent(m, byName(before, m.name))) names.push(m.name); });
    (before || []).forEach(function (m) { if (!byName(after, m.name)) removed.push(m.name); });
    return { names: names, removed: removed };
  }
  function byTime(list) {
    return list.map(function (m, i) { return { m: m, i: i, t: minutes(m.time) }; })
      .sort(function (a, b) { return a.t == null || b.t == null ? a.i - b.i : (a.t - b.t) || (a.i - b.i); })
      .map(function (x) { return x.m; });
  }
  // v59: any meal already marked today (eaten / replaced / skipped) locks today's copy
  function eatenAny(day) { return !!(day && (day.meals || []).some(function (m) { return m.status === 'eaten' || m.status === 'replaced' || m.status === 'skipped'; })); }

  // One menu for the whole week; today follows unless a meal is already eaten.
  function writeMeals(meals) {
    const St = S();
    const ex = savedMenu();
    const today = E().todayISO();
    const day = St.getDayMenu(today);
    if (!meals || !meals.length) {
      if (ex) {
        if (day && day.menuId === ex.id && !eatenAny(day)) St.clearDayMenu(today);
        St.deleteMenu(ex.id);
      }
      return { meals: null, today: true };
    }
    const data = { name: MENU_NAME, days: ALL_DAYS.slice(), applyOn: '', meals: clone(meals) };
    const menu = ex ? St.updateMenu(ex.id, data) : St.addMenu(data);
    let applied = false;
    if (menu && !eatenAny(St.getDayMenu(today))) { St.applyMenuToDate(menu.id, today); applied = true; }
    return { meals: menu ? menu.meals : null, today: applied };
  }

  function foodKey(list) {
    return (list || []).map(function (f) { return (f.dbId || f.name || '') + ':' + Math.round(Number(f.grams) || 0); }).sort();
  }
  function sameFoods(a, b) {
    const x = foodKey(a), y = foodKey(b);
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) {
      const p = x[i].split(':'), q = y[i].split(':');
      if (p[0] !== q[0] || Math.abs(Number(p[1]) - Number(q[1])) > 1) return false;
    }
    return true;
  }
  function sameMeal(a, b) {
    return !!(a && b && a.name === b.name && (a.time || '') === (b.time || '') && (a.dish || '') === (b.dish || '') && sameFoods(a.foods, b.foods));
  }
  function sameList(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return a.every(function (m, i) { return sameMeal(m, b[i]); });
  }

  function compact(meals) {
    return (meals || []).map(function (m) {
      return {
        name: m.name, time: m.time || '', dish: m.dish || '', prep: m.prep || '',
        foods: (m.foods || []).filter(function (f) { return f.dbId; }).map(function (f) { return { dbId: f.dbId, grams: Math.round(Number(f.grams) || 0), role: f.role || '' }; })
      };
    });
  }

  // ---------- talking to the model ----------
  function available() { return !!provider || !!(root.FitAI && root.FitAI.available && root.FitAI.available()); }
  function callModel(body, hooks) {
    if (provider) return Promise.resolve().then(function () { return provider(body, hooks); });
    if (!root.FitAI || !root.FitAI.menuChat) return Promise.reject(new Error('ה-AI לא זמין כרגע.'));
    return root.FitAI.menuChat(body, hooks);
  }

  // v53: a short note for the model on the user's latest message: which
  // catalog item is the product they named, and which named product we do
  // not have (so it says it used a stand-in instead of pretending).
  function namedHint(named) {
    const Fd = F();
    const have = (named || []).filter(function (n) { return n.found && Fd.byId[n.found]; });
    const miss = (named || []).filter(function (n) { return !n.found; });
    const parts = [];
    if (have.length) parts.push('המוצר שביקשתי בקטלוג: ' + have.map(function (n) { return n.found + ' (' + Fd.byId[n.found].name + ')'; }).join(', '));
    if (miss.length) parts.push('לא בקטלוג: ' + miss.map(function (n) { return '«' + n.phrase + '»'; }).join(', ') + ' — אם שמת תחליף, כתוב את זה בתשובה');
    return parts.length ? '\n[' + parts.join('; ') + ']' : '';
  }
  function requestBody(state, text, fresh) {
    syncCustom(state);
    const t = targets(state);
    const cur = fresh ? null : currentMeals();
    const hist = chat.messages.filter(function (m) { return !m.error && m.text; }).slice(-HISTORY);
    return {
      messages: hist.map(function (m, i) {
        const hint = i === hist.length - 1 && m.role === 'user' ? namedHint(m.named) : '';
        return { role: m.role === 'user' ? 'user' : 'model', text: String(m.text).slice(0, 600 - hint.length) + hint };
      }),
      memory: memoryForModel(state),
      targets: { protein: t.protein, calories: t.calories, carbs: t.carbs, fat: t.fat },
      current: cur ? compact(cur) : null,
      catalog: F().catalog(prefs(state, text))
    };
  }

  // opts.fresh: a new menu from scratch → the conversation starts over (the
  // memory stays) and «ביטול כל השינויים» goes back to the menu before it.
  function send(text, opts) {
    opts = opts || {};
    text = String(text || '').trim().slice(0, 500);
    if (!text || busy) return Promise.resolve(null);
    load();
    if (opts.fresh) {
      const cur = currentMeals();
      chat = freshChat(cur ? clone(cur) : null, true);
    }
    syncCustom();
    const um = { id: uid(), role: 'user', text: text, at: now() };
    const named = F().namedProducts ? F().namedProducts(text) : [];
    if (named.length) um.named = named;
    chat.messages.push(um);
    chat.messages = chat.messages.slice(-60);
    persist();
    return run(text, opts);
  }

  function run(text, opts) {
    busy = true;
    notify();
    let body;
    try { body = requestBody(S().getState(), text, !!opts.fresh); } catch (e) { body = null; }
    let raw = '';
    streamText = '';
    streamAction = '';
    const hooks = {
      onText: function (t) {
        raw += t;
        const rep = partialReply(raw);
        // `action` comes right after the reply: build/edit → the menu follows
        const am = streamAction ? null : /"action"\s*:\s*"(\w+)"/.exec(raw);
        const act = am ? am[1] : streamAction;
        if (rep !== streamText || act !== streamAction) { streamText = rep; streamAction = act; notifyStream(); }
      },
      onReset: function () { raw = ''; if (streamText || streamAction) { streamText = ''; streamAction = ''; notifyStream(); } }
    };
    const p = body ? callModel(body, hooks) : Promise.reject(new Error('לא הצלחתי להכין את הבקשה.'));
    return p.then(function (r) {
      busy = false;
      streamText = ''; streamAction = '';
      let msg;
      try { msg = apply(r, text, opts); } catch (e) { msg = failMsg(e, text, opts); }
      notify();
      return msg;
    }, function (err) {
      busy = false;
      streamText = ''; streamAction = '';
      const msg = failMsg(err, text, opts);
      notify();
      return msg;
    });
  }

  function failMsg(err, text, opts) {
    const msg = { id: uid(), role: 'model', error: true, text: (err && err.message) || 'ה-AI לא זמין כרגע.', retry: text, fresh: !!(opts && opts.fresh), at: now() };
    chat.messages.push(msg);
    persist();
    return msg;
  }

  function apply(r, text, opts) {
    r = r || {};
    const action = String(r.action || '');
    const msg = { id: uid(), role: 'model', text: String(r.reply || '').slice(0, 600), action: action, at: now() };
    syncCustom();
    const um = lastUser();
    const named = um && um.text === text && um.named ? um.named : [];
    // 1. memory line edits (shown under the reply with «בטל»)
    const mem = r.memory || {};
    const ops = applyMemoryOps((mem.add || []).map(function (a) { return a && typeof a === 'object' ? a.text : a; }), mem.remove || []);
    if (ops.length) msg.mem = ops;
    const sug = (Array.isArray(r.suggestions) ? r.suggestions : []).map(function (x) { return String(x || '').trim().slice(0, 40); }).filter(Boolean).slice(0, 3);
    if (sug.length) msg.suggestions = sug;
    // 2. the menu
    if ((action === 'build' || action === 'edit') && Array.isArray(r.meals) && r.meals.length) {
      const state = S().getState();
      const pre = prefs(state, text);
      const t = targets(state);
      const actual = currentMeals();
      const cur = opts && opts.fresh ? null : actual;
      // fixed slot names; meals are matched by slot, not by position
      const spec = normalizeSlots(r.meals.filter(Boolean));
      const locked = {}, lockSrc = {};
      if (cur && action === 'edit') {
        spec.forEach(function (m, i) { const c = byName(cur, m.name); if (c && sameFoods(m.foods, c.foods)) { locked[i] = true; lockSrc[i] = c; } });
      }
      const fit = Object.assign({}, pre, { protein: t.protein, calories: t.calories, carbs: t.carbs, fat: t.fat });
      const menu = F().menuFromSpec({ meals: spec }, fit, { locked: locked });
      if (!menu) throw new Error('ה-AI החזיר תפריט שלא הצלחתי לקרוא.');
      const next = normalizeSlots(menu.meals.map(function (m) {
        if (m.locked && lockSrc[m.src]) {
          // same foods/grams: keep the meal, take the model's (re)worded title
          const keep = clone(lockSrc[m.src]);
          if (m.dish) { keep.dish = m.dish; keep.prep = m.prep || ''; }
          return keep;
        }
        return { name: m.name, time: m.time, dish: m.dish, prep: m.prep || '', foods: m.foods };
      }));
      const before = actual ? clone(actual) : null;
      const swapped = enforceNamed(named, next, before);
      if (swapped.length) msg.swapped = swapped;
      const d = diffNames(before, next);
      // same foods/grams/times (only a title reworded) → save quietly, no badge/undo entry
      if (!d.names.length && !d.removed.length && before && !sameList(before, next)) writeMeals(next);
      if (d.names.length || d.removed.length) {
        if (!chat.hasBase) { chat.base = before; chat.hasBase = true; }
        const saved = writeMeals(next);
        const after = clone(saved.meals);
        const idx = d.names.map(function (n) { return after.findIndex(function (m) { return m.name === n; }); }).filter(function (i) { return i >= 0; });
        const ch = { id: uid(), msg: msg.id, before: before, after: after, names: d.names, removed: d.removed, idx: idx, undone: false };
        chat.changes.push(ch);
        msg.change = ch.id;
        msg.today = saved.today;
        if (menu.replaced && menu.replaced.length) msg.replaced = menu.replaced.length;
        if (!msg.text) msg.text = 'עדכנתי את התפריט.';
      }
    } else if (action === 'ask') {
      msg.ask = true;
    }
    if (!msg.text) msg.text = ops.length ? 'עדכנתי את הזיכרון.' : 'לא שיניתי כלום.';
    const missing = missingNotes(named, msg.change ? change(msg.change) : null);
    if (missing.length) { msg.missing = missing; msg.ask4 = text; }
    chat.messages.push(msg);
    chat.messages = chat.messages.slice(-60);
    persist();
    return msg;
  }

  function lastUser() {
    const msgs = chat.messages;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') return msgs[i];
    return null;
  }
  // v53: the user named a product we have (found) but the model put the
  // generic food instead («פריכית אורז» for «פריכיות אנרג׳י») → swap it in,
  // at the same calories. Model-independent: the code checks, not the prompt.
  function enforceNamed(named, next, before) {
    const Fd = F();
    const out = [];
    (named || []).filter(function (n) { return n.found && Fd.byId[n.found]; }).forEach(function (n) {
      const want = Fd.byId[n.found];
      const has = next.some(function (m) { return (m.foods || []).some(function (f) { return f.dbId === want.id; }); });
      if (has) return;
      const first = String(n.phrase || '').split(' ')[0];
      const gen = first ? Fd.matchFood(first) : null;
      if (!gen || gen.id === want.id) return;
      next.some(function (m, mi) {
        const prev = byName(before, m.name);
        if (prev && sameFoods(prev.foods, m.foods)) return false;
        const k = (m.foods || []).findIndex(function (f) { return f.dbId === gen.id; });
        if (k < 0) return false;
        const meat = m.foods.some(function (f) { const x = Fd.byId[f.dbId]; return x && (x.tags || []).indexOf('meat') >= 0; });
        if (meat && (want.tags || []).indexOf('dairy') >= 0) return false;
        const sw = Fd.swapTo(m.foods[k], want.id);
        if (!sw) return false;
        const foods = m.foods.slice();
        foods[k] = sw;
        let dish = m.dish || '';
        [gen.name].concat(gen.al || []).sort(function (a, b) { return b.length - a.length; }).some(function (a) {
          if (a && dish.indexOf(a) >= 0) { dish = dish.split(a).join(want.name); return true; }
          return false;
        });
        next[mi] = Object.assign({}, m, { foods: foods, dish: dish });
        out.push({ from: gen.name, to: want.name, meal: m.name });
        return true;
      });
    });
    return out;
  }
  // v53: a named product we don't have → say so (and what we used instead)
  function missingNotes(named, ch) {
    const Fd = F();
    return (named || []).filter(function (n) { return !n.found; }).map(function (n) {
      const base = n.base ? Fd.byId[n.base] : null;
      const used = !!(base && ch && !ch.undone && (ch.names || []).some(function (nm) {
        const m = byName(ch.after, nm);
        return m && (m.foods || []).some(function (f) { return f.dbId === base.id; });
      }));
      return { phrase: n.phrase, base: base ? base.name : '', used: used };
    });
  }

  function retry(msgId) {
    load();
    const i = chat.messages.findIndex(function (m) { return m.id === msgId && m.error; });
    if (i < 0 || busy) return Promise.resolve(null);
    const m = chat.messages[i];
    chat.messages.splice(i, 1);
    persist();
    return run(m.retry || '', { fresh: !!m.fresh });
  }

  // A rule-based menu, only when asked for (AI down / signed out).
  function applyBasic() {
    load();
    const state = S().getState();
    const t = targets(state);
    const cur = currentMeals();
    const menu = F().buildMenu(Object.assign({}, prefs(state, ''), { protein: t.protein, calories: t.calories, carbs: t.carbs, fat: t.fat, meals: cur ? cur.length : 4 }));
    const before = cur ? clone(cur) : null;
    if (!chat.hasBase) { chat.base = before; chat.hasBase = true; }
    const saved = writeMeals(normalizeSlots(menu.meals));
    const msg = { id: uid(), role: 'model', text: 'בניתי תפריט בסיסי לפי הכללים, בלי AI.', action: 'build', at: now() };
    const after = clone(saved.meals);
    const d = diffNames(before, after);
    const ch = { id: uid(), msg: msg.id, before: before, after: after, names: d.names, removed: d.removed, idx: d.names.map(function (n) { return after.findIndex(function (m) { return m.name === n; }); }), undone: false };
    chat.changes.push(ch);
    msg.change = ch.id;
    msg.today = saved.today;
    chat.messages.push(msg);
    persist();
    notify();
    return msg;
  }

  // ---------- undo ----------
  function undoChange(id) {
    load();
    const ch = chat.changes.find(function (c) { return c.id === id; });
    if (!ch || ch.undone) return { ok: false };
    const cur = currentMeals();
    if (ch.names && ch.before && cur) return undoByName(ch, cur);
    const whole = !ch.before || !cur || ch.before.length !== ch.after.length || cur.length !== ch.after.length;
    if (whole) {
      if (!sameList(cur, ch.after)) return { ok: false, conflict: true };
      writeMeals(ch.before);
      ch.undone = true;
      persist();
      notify();
      return { ok: true };
    }
    const next = clone(cur);
    let done = 0, skipped = 0;
    ch.idx.forEach(function (i) {
      if (sameMeal(cur[i], ch.after[i])) { next[i] = clone(ch.before[i]); done++; } else skipped++;
    });
    if (!done) return { ok: false, conflict: true };
    writeMeals(next);
    ch.undone = true;
    ch.partial = skipped > 0;
    persist();
    notify();
    return { ok: true, partial: skipped > 0 };
  }
  // v50: per-slot undo; a slot changed again later is left alone (partial)
  // v52: `only` = one slot name (the «ביטול» on one line of the change note)
  function undoByName(ch, cur, only) {
    let next = clone(cur);
    let done = 0, skipped = 0;
    const undone = ch.undoneNames || [];
    const pick = function (n) { return undone.indexOf(n) < 0 && (only == null || n === only); };
    const doneNames = [];
    ch.names.filter(pick).forEach(function (n) {
      const i = next.findIndex(function (m) { return m.name === n; });
      const a = byName(ch.after, n), b = byName(ch.before, n);
      if (i < 0 || !sameContent(next[i], a)) { skipped++; return; }
      if (b) next[i] = clone(b); else next.splice(i, 1);
      done++;
      doneNames.push(n);
    });
    (ch.removed || []).filter(pick).forEach(function (n) {
      if (byName(next, n)) { skipped++; return; }
      next.push(clone(byName(ch.before, n)));
      done++;
      doneNames.push(n);
    });
    if (!done) return { ok: false, conflict: true };
    next = byTime(next);
    writeMeals(next.length ? next : null);
    ch.undoneNames = undone.concat(doneNames);
    const all = ch.names.concat(ch.removed || []);
    ch.undone = only == null || all.every(function (n) { return ch.undoneNames.indexOf(n) >= 0; });
    ch.partial = skipped > 0;
    persist();
    notify();
    return { ok: true, partial: skipped > 0 };
  }
  // v52: undo one slot of a change («ערב: X ← Y · ביטול»)
  function undoSlot(id, name) {
    load();
    const ch = chat.changes.find(function (c) { return c.id === id; });
    if (!ch || ch.undone || !ch.names || !ch.before) return { ok: false };
    if ((ch.undoneNames || []).indexOf(name) >= 0) return { ok: false };
    const cur = currentMeals();
    if (!cur) return { ok: false, conflict: true };
    return undoByName(ch, cur, name);
  }
  // v52: one line per changed slot: { name, from, to, undone }
  function dishOf(m) {
    if (!m) return '';
    if (m.dish) return m.dish;
    const Fd = F();
    return Fd && Fd.dishName ? Fd.dishName(m.foods || []) : (m.foods || []).map(function (f) { return f.name; }).join(', ');
  }
  function changeLines(ch) {
    if (!ch || !ch.before || !ch.names) return [];
    const undone = ch.undoneNames || [];
    const out = ch.names.map(function (n) {
      return { name: n, from: dishOf(byName(ch.before, n)), to: dishOf(byName(ch.after, n)), undone: ch.undone || undone.indexOf(n) >= 0 };
    });
    (ch.removed || []).forEach(function (n) {
      out.push({ name: n, from: dishOf(byName(ch.before, n)), to: '', removed: true, undone: ch.undone || undone.indexOf(n) >= 0 });
    });
    return out;
  }
  // v52: today's menu already has an eaten meal → changes start tomorrow
  function todayLocked() {
    const St = S();
    if (!savedMenu() || !St.getDayMenu) return false;
    return eatenAny(St.getDayMenu(E().todayISO()));
  }
  function activeChanges() { load(); return chat.changes.filter(function (c) { return !c.undone; }).length; }

  function canUndoAll() {
    load();
    if (!chat.hasBase || !chat.changes.some(function (c) { return !c.undone; })) return false;
    const cur = currentMeals();
    return !(chat.base ? sameList(cur, chat.base) : !cur);
  }
  function undoAll() {
    load();
    if (!chat.hasBase) return false;
    writeMeals(chat.base);
    chat.changes.forEach(function (c) { c.undone = true; });
    persist();
    notify();
    return true;
  }
  function undoMemory(msgId) {
    load();
    const m = chat.messages.find(function (x) { return x.id === msgId; });
    if (!m || !m.mem || m.memUndone) return false;
    const raw = memoryText().split('\n');
    let changed = false;
    m.mem.slice().reverse().forEach(function (op) {
      const t = op.text || (op.item && op.item.text) || '';
      if (!t) return;
      if (op.op === 'add') {
        const k = raw.findIndex(function (l) { return norm(l) === norm(t); });
        if (k >= 0) { raw.splice(k, 1); changed = true; }
      } else if (!raw.some(function (l) { return norm(l) === norm(t); })) {
        while (raw.length && !raw[raw.length - 1].trim()) raw.pop();
        raw.push(t);
        changed = true;
      }
    });
    if (changed) setMemoryText(raw.join('\n'));
    m.memUndone = true;
    persist();
    notify();
    return true;
  }

  // meal index → 'fresh' (the last change) | 'touched' (changed in this chat)
  function highlights() {
    load();
    const cur = currentMeals();
    const out = {};
    if (!cur) return out;
    // side stripe: this slot differs from the menu before the chat
    const base = chat.base ? normalizeSlots(chat.base) : null;
    if (chat.hasBase) cur.forEach(function (m, i) { if (!sameContent(m, byName(base, m.name))) out[i] = 'touched'; });
    // «עודכן»: only the latest reply, and only if it changed the menu
    const msgs = chat.messages.filter(function (m) { return m.role === 'model' && !m.error; });
    const lastMsg = msgs[msgs.length - 1];
    const last = lastMsg && lastMsg.change ? chat.changes.find(function (c) { return c.id === lastMsg.change && !c.undone; }) : null;
    if (last) {
      const names = last.names || (last.idx || []).map(function (i) { return last.after && last.after[i] && last.after[i].name; });
      cur.forEach(function (m, i) { if (names.indexOf(m.name) >= 0 && sameContent(m, byName(last.after, m.name))) out[i] = 'fresh'; });
    }
    return out;
  }
  function change(id) { load(); return chat.changes.find(function (c) { return c.id === id; }) || null; }
  function changedNames(ch) {
    if (!ch) return [];
    if (ch.names) return ch.names.concat(ch.removed || []);
    const src = ch.after || [];
    return ch.idx.map(function (i) { return (src[i] && src[i].name) || (ch.before && ch.before[i] && ch.before[i].name) || ''; }).filter(Boolean);
  }

  // The model's follow-ups from its last reply; fixed ones before that.
  function chips() {
    const msgs = load().messages;
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'model' && !last.error && last.suggestions && last.suggestions.length) return last.suggestions.slice(0, 3);
    return currentMeals()
      ? ['ערב קל יותר', 'בלי בישול בבוקר', 'יותר חלבון בבוקר', 'תחליף את הצהריים']
      : ['תבנה לי תפריט', 'אין לי זמן לבשל בבוקר', '3 ארוחות ביום'];
  }

  function reset() { chat = freshChat(); busy = false; persist(); }
  // the latest model reply: the only one whose changes keep their «ביטול»
  function latestModelId() {
    const msgs = load().messages;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'model') return msgs[i].error ? null : msgs[i].id;
    return null;
  }

  root.FitMenuChat = {
    MENU_NAME: MENU_NAME, MEM_MAX: MEM_MAX,
    memory: memory, memoryText: memoryText, setMemoryText: setMemoryText, migrateMemory: migrateMemory, applyMemoryOps: applyMemoryOps,
    prefs: prefs, targets: targets, partialReply: partialReply,
    state: load, messages: function () { return load().messages; }, isBusy: function () { return busy; }, streamText: function () { return streamText; }, streamAction: function () { return streamAction; },
    available: available, setProvider: function (fn) { provider = typeof fn === 'function' ? fn : null; },
    send: send, retry: retry, applyBasic: applyBasic,
    undoChange: undoChange, undoSlot: undoSlot, changeLines: changeLines, todayLocked: todayLocked, activeChanges: activeChanges, undoAll: undoAll, canUndoAll: canUndoAll, undoMemory: undoMemory,
    highlights: highlights, change: change, changedNames: changedNames, chips: chips,
    currentMeals: currentMeals, SLOTS: SLOTS, slotName: slotName, normalizeSlots: normalizeSlots, diffNames: diffNames, savedMenu: savedMenu, sameMeal: sameMeal, requestBody: function (text, fresh) { load(); return requestBody(S().getState(), text, fresh); },
    onChange: function (fn) { listeners.push(fn); }, onStream: function (fn) { streamListeners.push(fn); }, reset: reset,
    HISTORY: HISTORY, IDLE_MS: IDLE_MS, newConversation: newConversation, latestModelId: latestModelId,
    setClock: function (fn) { clock = typeof fn === 'function' ? fn : function () { return Date.now(); }; },
    syncCustom: syncCustom, addProduct: addProduct, removeProduct: removeProduct, products: products
  };
})(typeof window !== 'undefined' ? window : globalThis);
