/* פיט — data layer. Local storage now; swap this module later for cloud sync
   or a Whoop adapter that upserts metrics with source: 'whoop'. No UI here. */
(function (root) {
  'use strict';

  const C = root.FitConfig;
  const listeners = [];
  let state = defaultState();
  let demoMode = false;

  function touch(row) {
    if (row && typeof row === 'object') row.updatedAt = new Date().toISOString();
    return row;
  }

  function uid() {
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function starterFoods() {
    return (C.STARTER_FOODS || []).map(function (f) {
      const row = {
        id: 'food_' + f.key,
        name: f.name,
        protein: f.protein,
        calories: f.calories,
        carbs: f.carbs == null ? '' : f.carbs,
        fat: f.fat == null ? '' : f.fat,
        uses: 0,
        starter: true
      };
      if (f.dbId && root.FitFood && root.FitFood.byId && root.FitFood.byId[f.dbId]) {
        const t = root.FitFood.byId[f.dbId];
        row.dbId = f.dbId;
        row.per100 = { k: t.k, p: t.p, c: t.c, f: t.f };
        setServing(row, f.grams);
      }
      return row;
    });
  }


  function parseRepsMode(ex) {
    if (ex.repsMode === 'max') return 'max';
    if (ex.repsMode === 'range') return 'range';
    const a = String(ex.repsMin == null ? '' : ex.repsMin).toUpperCase();
    const b = String(ex.repsMax == null ? '' : ex.repsMax).toUpperCase();
    if (a === 'MAX' || b === 'MAX') return 'max';
    return 'range';
  }

  function numReps(val, fallback) {
    if (val == null || val === '') return fallback;
    if (String(val).toUpperCase() === 'MAX') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }

  function normalizeTex(ex) {
    ex = ex || {};
    const name = ex.name || '';
    const bodyweight = ex.bodyweight == null
      ? !!(C.isBodyweightName && C.isBodyweightName(name))
      : !!ex.bodyweight;
    const rawWeight = (ex.weight != null && ex.weight !== '') ? ex.weight
      : ((ex.targetWeight != null && ex.targetWeight !== '') ? ex.targetWeight : '');
    const rest = (ex.restSec === '' || ex.restSec == null) ? '' : Number(ex.restSec);
    const isStatic = ex.static == null
      ? !!(C.isStaticName && C.isStaticName(name))
      : !!ex.static;
    const secsDefault = 45;
    const secsMinRaw = ex.secsMin != null && ex.secsMin !== '' ? ex.secsMin : ex.secs;
    const secsMaxRaw = ex.secsMax != null && ex.secsMax !== '' ? ex.secsMax : secsMinRaw;
    return {
      id: ex.id || uid(),
      name: name,
      sets: Number(ex.sets) || 3,
      repsMode: parseRepsMode(ex),
      repsMin: isStatic ? numReps(ex.repsMin, 0) : numReps(ex.repsMin, 8),
      repsMax: isStatic ? numReps(ex.repsMax, 0) : numReps(ex.repsMax, 12),
      secsMin: isStatic ? numReps(secsMinRaw, secsDefault) : (secsMinRaw === '' || secsMinRaw == null ? '' : numReps(secsMinRaw, '')),
      secsMax: isStatic ? numReps(secsMaxRaw, secsDefault) : (secsMaxRaw === '' || secsMaxRaw == null ? '' : numReps(secsMaxRaw, '')),
      weight: rawWeight === '' ? '' : (Number.isFinite(Number(rawWeight)) ? Number(rawWeight) : ''),
      restSec: rest === '' || !Number.isFinite(rest) ? '' : rest,
      notes: ex.notes || '',
      supersetId: ex.supersetId || '',
      bodyweight: bodyweight,
      static: isStatic
    };
  }

  function normalizeTemplate(t) {
    t = t || {};
    const out = {
      id: t.id || uid(),
      name: t.name || '',
      days: Array.isArray(t.days) ? t.days.map(Number) : [],
      type: t.type || '',
      plan: t.plan || '',
      programId: t.programId || '',
      exercises: (t.exercises || []).map(normalizeTex)
    };
    // v61: keep the edit time so cloud sync knows which copy is newer (before, every
    // sync took the server copy and an edit made on this device came back undone)
    if (t.updatedAt) out.updatedAt = t.updatedAt;
    return out;
  }

  // v62: a named group of workouts («Push Pull Legs», «FBW»). Deleted ones stay as
  // tombstones (deletedAt) until sync has told the other devices.
  function normalizeProgram(p) {
    p = p || {};
    const out = { id: p.id || uid(), name: String(p.name || '').trim().slice(0, 40), order: Number.isFinite(Number(p.order)) ? Number(p.order) : 0 };
    if (p.updatedAt) out.updatedAt = p.updatedAt;
    if (p.deletedAt) out.deletedAt = p.deletedAt;
    return out;
  }

  function normalizeMenuFood(f) {
    f = f || {};
    return {
      id: f.id || uid(),
      foodId: f.foodId || '',
      name: f.name || '',
      qty: Number(f.qty) || 1,
      protein: Number(f.protein) || 0,
      calories: Number(f.calories) || 0,
      carbs: f.carbs === '' || f.carbs == null ? '' : Number(f.carbs),
      fat: f.fat === '' || f.fat == null ? '' : Number(f.fat),
      dbId: f.dbId || '',
      role: f.role || '',
      grams: Number(f.grams) || 0
    };
  }

  function normalizeMeal(m) {
    m = m || {};
    const out = {
      id: m.id || uid(),
      name: m.name || '',
      time: m.time || '',
      dish: m.dish ? String(m.dish).slice(0, 60) : '',
      prep: m.prep ? String(m.prep).slice(0, 160) : '',
      foods: (m.foods || []).map(normalizeMenuFood),
      status: m.status || 'pending'
    };
    if (Array.isArray(m.replacedBy) && m.replacedBy.length) out.replacedBy = m.replacedBy.slice(0, 20).map(String);
    return out;
  }

  function normalizeMenu(menu) {
    menu = menu || {};
    return {
      id: menu.id || uid(),
      name: menu.name || '',
      days: Array.isArray(menu.days) ? menu.days.map(Number) : [],
      applyOn: menu.applyOn || '',
      meals: (menu.meals || []).map(normalizeMeal)
    };
  }

  function mealTotals(meal) {
    const out = { protein: 0, calories: 0, carbs: 0, fat: 0, hasCarbs: false, hasFat: false };
    (meal && meal.foods || []).forEach(function (f) {
      const q = Number(f.qty) || 1;
      out.protein += (Number(f.protein) || 0) * q;
      out.calories += (Number(f.calories) || 0) * q;
      if (f.carbs !== '' && f.carbs != null) { out.carbs += (Number(f.carbs) || 0) * q; out.hasCarbs = true; }
      if (f.fat !== '' && f.fat != null) { out.fat += (Number(f.fat) || 0) * q; out.hasFat = true; }
    });
    return out;
  }

  function menuTotals(menu) {
    const out = { protein: 0, calories: 0, carbs: 0, fat: 0, hasCarbs: false, hasFat: false };
    (menu && menu.meals || []).forEach(function (m) {
      const t = mealTotals(m);
      out.protein += t.protein;
      out.calories += t.calories;
      if (t.hasCarbs) { out.carbs += t.carbs; out.hasCarbs = true; }
      if (t.hasFat) { out.fat += t.fat; out.hasFat = true; }
    });
    return out;
  }

  function defaultState() {
    return {
      version: 1,
      settings: Object.assign({}, C.DEFAULT_SETTINGS),
      workouts: [],
      nutrition: [],
      weights: [],
      metrics: [],
      foods: starterFoods(),
      templates: [],
      programs: [],
      menus: [],
      dayMenus: [],
      measures: [],
      exercises: [],
      substitutions: {},
      foodLog: []
    };
  }



  function normalizeMeasureRow(m) {
    m = m || {};
    const P = root.FitPhotos;
    if (P && P.normalizeMeasure) return P.normalizeMeasure(m);
    return {
      id: m.id || uid(),
      date: m.date || '',
      waist: m.waist === '' || m.waist == null ? '' : Number(m.waist),
      chest: m.chest === '' || m.chest == null ? '' : Number(m.chest),
      arm: m.arm === '' || m.arm == null ? '' : Number(m.arm),
      thigh: m.thigh === '' || m.thigh == null ? '' : Number(m.thigh),
      hips: m.hips === '' || m.hips == null ? '' : Number(m.hips),
      notes: m.notes || ''
    };
  }

  function migrateWater(settings, nutrition, rawSettings) {
    const cupMl = (C.WATER_CUP_ML) || 250;
    if (rawSettings && rawSettings.waterInMl) {
      if (settings.waterVessel !== 'bottle') settings.waterVessel = settings.waterVessel || 'cup';
      const fallback = settings.waterVessel === 'bottle' ? 500 : cupMl;
      settings.waterVesselMl = Math.max(50, Number(settings.waterVesselMl) || fallback);
      settings.waterInMl = true;
      const t = Number(settings.dailyWaterTarget);
      if (!(t > 0)) settings.dailyWaterTarget = C.WATER_DEFAULT_GOAL_ML || 2000;
      return settings;
    }
    const t = Number(settings.dailyWaterTarget);
    if (t > 0 && t <= 30) settings.dailyWaterTarget = Math.round(t * cupMl);
    else if (!(t > 0)) settings.dailyWaterTarget = C.WATER_DEFAULT_GOAL_ML || 2000;
    (nutrition || []).forEach(function (n) {
      if (!n) return;
      const w = Number(n.water) || 0;
      if (w > 0 && w <= 30) n.water = Math.round(w * cupMl);
    });
    settings.waterInMl = true;
    settings.waterVessel = settings.waterVessel === 'bottle' ? 'bottle' : 'cup';
    settings.waterVesselMl = Math.max(50, Number(settings.waterVesselMl) || cupMl);
    return settings;
  }

  function normalizeSettings(set) {
    set = set || {};
    const baseN = (C.DEFAULT_NOTIFICATIONS && Object.assign({}, C.DEFAULT_NOTIFICATIONS)) || {
      workoutEnabled: false,
      workoutTime: '18:00',
      mealEnabled: false,
      lowHpEnabled: false,
      lowHpThreshold: 50,
      lastFired: { workoutDate: '', meals: {}, lowHpDate: '' }
    };
    const n = set.notifications || {};
    const last = n.lastFired || {};
    set.notifications = {
      workoutEnabled: !!n.workoutEnabled,
      workoutTime: n.workoutTime || baseN.workoutTime,
      mealEnabled: !!n.mealEnabled,
      lowHpEnabled: !!n.lowHpEnabled,
      lowHpThreshold: n.lowHpThreshold == null || n.lowHpThreshold === '' ? 50 : Number(n.lowHpThreshold),
      lastFired: {
        workoutDate: last.workoutDate || '',
        meals: last.meals && typeof last.meals === 'object' ? last.meals : {},
        lowHpDate: last.lowHpDate || ''
      }
    };
    const restT = Number(set.restTargetSec);
    set.restTargetSec = restT > 0
      ? Math.max(15, Math.min(600, Math.round(restT)))
      : ((C.REST_DEFAULT_SEC) || 90);
    set.recoveryTint = set.recoveryTint !== false;
    set.seenMilestones = Array.isArray(set.seenMilestones)
      ? set.seenMilestones.filter(function (id) { return id != null && id !== ''; }).map(String)
      : [];
    return set;
  }

  // v64: a target saved before profiles that differs from its default was typed
  // by the user → mark it manual, so a profile never overwrites it silently.
  // Default-only values stay unmarked (= auto once a profile exists).
  function materializeTargetModes(settings) {
    const E = root.FitEngine;
    if (!E || !E.targetIsManual || !C.TARGET_FIELDS) return settings;
    const modes = settings.targetMode && typeof settings.targetMode === 'object' ? Object.assign({}, settings.targetMode) : {};
    Object.keys(C.TARGET_FIELDS).forEach(function (k) {
      if (modes[k] === 'manual' || modes[k] === 'auto') return;
      if (E.targetIsManual(settings, k)) modes[k] = 'manual';
      else delete modes[k];
    });
    settings.targetMode = modes;
    return settings;
  }

  function normalizeExerciseList(list) {
    const E = root.FitEngine;
    const out = [];
    const seen = {};
    (Array.isArray(list) ? list : []).forEach(function (e) {
      const rawName = e && typeof e === 'object' ? (e.name || e.id) : e;
      const name = E && E.normName ? E.normName(rawName) : String(rawName || '').trim();
      if (!name) return;
      const key = E && E.foldName ? E.foldName(name) : name.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({
        id: (e && e.id) || name,
        name: name,
        createdAt: (e && e.createdAt) || ''
      });
    });
    return out;
  }

  function normalizeSubstitutions(map) {
    const E = root.FitEngine;
    const out = {};
    if (!map || typeof map !== 'object') return out;
    Object.keys(map).forEach(function (key) {
      const from = E && E.normName ? E.normName(key) : String(key || '').trim();
      if (!from) return;
      const rows = [];
      (Array.isArray(map[key]) ? map[key] : []).forEach(function (row) {
        const name = E && E.normName ? E.normName(row && row.name) : String((row && row.name) || '').trim();
        if (!name) return;
        rows.push({
          name: name,
          count: Math.max(1, Number(row.count) || 1),
          lastAt: row.lastAt || ''
        });
      });
      if (rows.length) out[from] = rows;
    });
    return out;
  }

  function exerciseCatalog() {
    const E = root.FitEngine;
    if (E && E.exerciseCatalog) return E.exerciseCatalog(state);
    return [];
  }

  function addExerciseName(raw) {
    const E = root.FitEngine;
    if (!E || !E.canonicalName) return (E && E.normName ? E.normName(raw) : String(raw || '').trim());
    const name = E.canonicalName(raw, E.exerciseCatalog(state));
    if (!name) return '';
    const key = E.foldName(name);
    const exists = E.exerciseCatalog(state).some(function (n) { return E.foldName(n) === key; });
    if (!exists) {
      state.exercises = state.exercises || [];
      state.exercises.push({ id: name, name: name, createdAt: new Date().toISOString() });
      commit();
    }
    return name;
  }

  function substitutionKey(name) {
    const E = root.FitEngine;
    const want = E && E.foldName ? E.foldName(name) : String(name || '').toLowerCase();
    const keys = Object.keys(state.substitutions || {});
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const fold = E && E.foldName ? E.foldName(k) : String(k || '').toLowerCase();
      if (fold === want) return k;
    }
    return E && E.normName ? E.normName(name) : String(name || '').trim();
  }

  function recordSubstitution(fromRaw, toRaw) {
    const E = root.FitEngine;
    const catalog = E && E.exerciseCatalog ? E.exerciseCatalog(state) : [];
    const from = E && E.canonicalName ? E.canonicalName(fromRaw, catalog) : String(fromRaw || '').trim();
    const to = E && E.canonicalName ? E.canonicalName(toRaw, catalog) : String(toRaw || '').trim();
    if (!from || !to || (E && E.foldName ? E.foldName(from) === E.foldName(to) : from === to)) return null;
    if (!state.substitutions) state.substitutions = {};
    const key = substitutionKey(from) || from;
    const list = (state.substitutions[key] || []).slice();
    const toFold = E && E.foldName ? E.foldName(to) : to.toLowerCase();
    let found = -1;
    for (let i = 0; i < list.length; i++) {
      const fold = E && E.foldName ? E.foldName(list[i].name) : String(list[i].name || '').toLowerCase();
      if (fold === toFold) { found = i; break; }
    }
    const now = new Date().toISOString();
    if (found >= 0) {
      list[found].name = to;
      list[found].count = Math.max(1, Number(list[found].count) || 1) + 1;
      list[found].lastAt = now;
    } else {
      list.push({ name: to, count: 1, lastAt: now });
    }
    state.substitutions[key] = list;
    commit();
    return list;
  }

  function substitutesFor(name) {
    const E = root.FitEngine;
    const key = substitutionKey(name);
    const list = ((state.substitutions || {})[key] || []).slice();
    list.sort(function (a, b) {
      if (a.lastAt !== b.lastAt) return a.lastAt < b.lastAt ? 1 : -1;
      return (Number(b.count) || 0) - (Number(a.count) || 0);
    });
    return list;
  }

  function normalize(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object') return base;
    const foods = Array.isArray(raw.foods) && raw.foods.length ? raw.foods : starterFoods();
    const nutrition = Array.isArray(raw.nutrition) ? raw.nutrition : [];
    const settings = migrateWater(
      normalizeSettings(Object.assign({}, base.settings, raw.settings || {})),
      nutrition,
      raw.settings || {}
    );
    materializeTargetModes(settings);
    return {
      version: 1,
      settings: settings,
      workouts: Array.isArray(raw.workouts) ? raw.workouts : [],
      nutrition: nutrition,
      weights: Array.isArray(raw.weights) ? raw.weights : [],
      metrics: Array.isArray(raw.metrics) ? raw.metrics : [],
      foods: foods,
      templates: Array.isArray(raw.templates) ? raw.templates.map(normalizeTemplate) : [],
      programs: Array.isArray(raw.programs) ? raw.programs.filter(function (p) { return p && p.id; }).map(normalizeProgram) : [],
      menus: Array.isArray(raw.menus) ? raw.menus.map(normalizeMenu) : [],
      // v55: day menus get a stable id (one per date) so cloud sync keeps them;
      // before, rows without an id were dropped by every sync (eaten marks lost)
      dayMenus: Array.isArray(raw.dayMenus) ? raw.dayMenus.filter(function (d) { return d && d.date; }).map(function (d) { if (!d.id) d.id = 'day_' + d.date; return d; }) : [],
      measures: Array.isArray(raw.measures) ? raw.measures.map(normalizeMeasureRow) : [],
      exercises: normalizeExerciseList(raw.exercises),
      substitutions: normalizeSubstitutions(raw.substitutions),
      foodLog: Array.isArray(raw.foodLog) ? raw.foodLog.filter(function (r) { return r && r.id; }) : [],
      nutritionDrop: Array.isArray(raw.nutritionDrop) ? raw.nutritionDrop : [],
      recDrop: Array.isArray(raw.recDrop) ? raw.recDrop.filter(function (x) { return x && x.col && x.id; }) : []
    };
  }

  function storageAvailable() {
    return typeof localStorage !== 'undefined';
  }

  function dataKey() {
    return demoMode ? C.DEMO_STORAGE_KEY : C.STORAGE_KEY;
  }

  function persist() {
    if (!storageAvailable()) return;
    localStorage.setItem(dataKey(), JSON.stringify(state));
  }

  function isDemoMode() {
    return demoMode;
  }

  function readDemoFlag() {
    try {
      return storageAvailable() && localStorage.getItem(C.DEMO_MODE_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function readKey(key) {
    if (!storageAvailable()) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? normalize(JSON.parse(raw)) : null;
    } catch (err) {
      return null;
    }
  }

  function enterDemoMode(now) {
    demoMode = true;
    if (storageAvailable()) localStorage.setItem(C.DEMO_MODE_KEY, '1');
    const generated = root.FitDemo && root.FitDemo.generate
      ? root.FitDemo.generate(now)
      : defaultState();
    state = normalize(generated);
    settleNutrition();
    persist();
    notify();
    return state;
  }

  function exitDemoMode() {
    demoMode = false;
    if (storageAvailable()) localStorage.removeItem(C.DEMO_MODE_KEY);
    const real = readKey(C.STORAGE_KEY);
    state = real || defaultState();
    if (real && settleNutrition()) persist();
    notify();
    return state;
  }

  function notify() {
    listeners.forEach(function (fn) {
      try { fn(state); } catch (err) { console.error(err); }
    });
  }

  function commit() {
    persist();
    notify();
  }

  function load() {
    demoMode = readDemoFlag();
    if (!storageAvailable()) {
      if (demoMode && root.FitDemo) {
        state = normalize(root.FitDemo.generate());
        settleNutrition();
      } else {
        state = defaultState();
      }
      return state;
    }
    try {
      const raw = localStorage.getItem(dataKey());
      if (demoMode && !raw && root.FitDemo) {
        state = normalize(root.FitDemo.generate());
        settleNutrition();
        persist();
      } else {
        state = raw ? normalize(JSON.parse(raw)) : defaultState();
        if (raw && settleNutrition()) persist();
      }
    } catch (err) {
      console.warn('fit-tracker: could not read storage', err);
      state = defaultState();
    }
    return state;
  }

  function getState() {
    return state;
  }

  function subscribe(fn) {
    listeners.push(fn);
    return function () {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function updateSettings(patch) {
    state.settings = Object.assign({}, state.settings, patch);
    touch(state.settings);
    commit();
  }

  // ---------- v64: body profile and auto/manual targets ----------
  // All of it lives in settings (synced as one «body» group by bodyAt, see sync.js).
  const BODY_KEYS = ['profile', 'targetMode', 'dailyProteinTarget', 'dailyCalorieTarget', 'dailyFatTarget', 'dailyCarbTarget', 'dailyWaterTarget', 'waterInMl', 'profileCardDismissed', 'bodyAt'];
  function stampBody() {
    const at = new Date().toISOString();
    state.settings.bodyAt = at;
    touch(state.settings);
    return at;
  }
  function getProfile() {
    const p = state.settings.profile;
    return p && typeof p === 'object' ? Object.assign({}, p) : null;
  }
  // patch: sex, birthYear, heightCm, activity, goal, pace. Weight is not part of the
  // profile: pass it to setProfileWeight (a normal weight entry for today).
  function setProfile(patch) {
    const cur = state.settings.profile && typeof state.settings.profile === 'object' ? state.settings.profile : {};
    const next = Object.assign({}, cur);
    ['sex', 'activity', 'goal', 'pace'].forEach(function (k) { if (patch && patch[k] != null) next[k] = String(patch[k]); });
    ['birthYear', 'heightCm'].forEach(function (k) {
      if (!patch || patch[k] == null) return;
      next[k] = patch[k] === '' ? '' : Math.round(Number(patch[k]) || 0);
    });
    const at = stampBody();
    next.updatedAt = at;
    state.settings.profile = next;
    state.settings.profileCardDismissed = state.settings.profileCardDismissed || '';
    commit();
    return getProfile();
  }
  function setProfileWeight(kg, date) {
    const d = date || root.FitEngine.todayISO();
    const latest = latestWeight();
    const v = Number(kg);
    if (!(v > 0)) return null;
    if (latest && latest.date === d && Number(latest.weight) === v) return latest;
    if (latest && Number(latest.weight) === v && !date) return latest;
    return upsertWeight(d, v);
  }
  // key: calories | protein | fat | carbs | water. manual → stores the value; auto → back to the default
  function setTarget(key, mode, value) {
    const field = C.TARGET_FIELDS[key];
    if (!field) return null;
    const modes = Object.assign({}, state.settings.targetMode || {});
    if (mode === 'manual' && Number(value) > 0) {
      modes[key] = 'manual';
      state.settings[field] = key === 'water' ? Math.round(Number(value)) : Number(value);
      if (key === 'water') state.settings.waterInMl = true;
    } else {
      modes[key] = 'auto';
      state.settings[field] = C.TARGET_DEFAULTS[key];
    }
    state.settings.targetMode = modes;
    stampBody();
    commit();
    return modes[key];
  }
  function dismissProfileCard(on) {
    state.settings.profileCardDismissed = on === false ? '' : new Date().toISOString();
    stampBody();
    commit();
  }

  function addWorkout(workout) {
    const row = Object.assign({
      id: uid(),
      date: root.FitEngine.todayISO(),
      type: 'full',
      customType: '',
      exercises: [],
      duration: '',
      notes: ''
    }, workout);
    if (!row.id) row.id = uid();
    touch(row);
    state.workouts.push(row);
    commit();
    return row;
  }

  function updateWorkout(id, patch) {
    const row = state.workouts.find(function (w) { return w.id === id; });
    if (!row) return null;
    Object.assign(row, patch, { id: row.id });
    touch(row);
    commit();
    return row;
  }

  function deleteWorkout(id) {
    const row = state.workouts.find(function (w) { return w.id === id && !w.deletedAt; });
    if (!row) return null;
    row.deletedAt = new Date().toISOString();
    touch(row);
    commit();
    return row;
  }

  function getWorkout(id) {
    const row = state.workouts.find(function (w) { return w.id === id; }) || null;
    if (!row || row.deletedAt) return null;
    return row;
  }

  function applyCardioWhoopBackfill() {
    const E = root.FitEngine;
    if (!E || !E.backfillCardioWorkouts) return 0;
    const res = E.backfillCardioWorkouts(state.workouts || []);
    if (!res || !res.changed) return 0;
    state.workouts = res.workouts;
    (state.workouts || []).forEach(function (w) {
      if (w && res.touched && res.touched.indexOf(w.id) >= 0) touch(w);
    });
    commit();
    return (res.touched || []).length;
  }

  // ---- day nutrition (v56) ----
  // The day's protein/calories/carbs/fat are no longer kept as running sums
  // (each device added and subtracted on its own copy, so two devices could
  // lose or double amounts). They are computed: the day's food-log rows +
  // the meals marked eaten in the day menu + a manual adjustment (row.adj,
  // from «+25» / «עדכון ידני» and from old entries that had no log rows).
  // The row keeps the result too, so every screen and chart reads the same.
  // One row per date: id 'nut_<date>'.
  const MACROS = ['protein', 'calories', 'carbs', 'fat'];
  function r1n(v) { return Math.round((Number(v) || 0) * 10) / 10; }
  function rmac(k, v) { return k === 'calories' ? Math.round(Number(v) || 0) : r1n(v); }
  function dayBase(date, logsByDate) {
    const out = { protein: 0, calories: 0, carbs: 0, fat: 0, logs: 0, meals: 0 };
    const logs = logsByDate ? (logsByDate[date] || []) : (state.foodLog || []).filter(function (r) { return r.date === date && !r.deletedAt; });
    logs.forEach(function (r) { MACROS.forEach(function (k) { out[k] += Number(r[k]) || 0; }); out.logs++; });
    const day = getDayMenu(date);
    // v58: food logged «instead of» a planned meal replaces it: the meal is not
    // counted, even if another device still has it marked eaten (LWW merge)
    const repl = {};
    logs.forEach(function (r) { if (r.forMeal) repl[r.forMeal] = 1; });
    ((day && day.meals) || []).forEach(function (m) {
      if (m.status !== 'eaten' || repl[m.id]) return;
      const t = mealTotals(m);
      MACROS.forEach(function (k) { out[k] += Number(t[k]) || 0; });
      out.meals++;
    });
    MACROS.forEach(function (k) { out[k] = rmac(k, out[k]); });
    return out;
  }
  function logsIndex() {
    const by = {};
    (state.foodLog || []).forEach(function (r) { if (r && !r.deletedAt && r.date) (by[r.date] = by[r.date] || []).push(r); });
    return by;
  }
  function nutRow(date, create) {
    let row = state.nutrition.find(function (n) { return n.date === date; });
    if (!row && create) {
      row = { id: 'nut_' + date, date: date, protein: 0, calories: 0, carbs: 0, fat: 0, water: 0, notes: '', calc: 1, adj: {} };
      state.nutrition.push(row);
    }
    return row || null;
  }
  // write the computed totals into the row; true when something changed
  function settleDay(date, logsByDate) {
    const base = dayBase(date, logsByDate);
    let row = nutRow(date, false);
    if (!row) {
      if (!base.logs && !base.meals) return false;
      row = nutRow(date, true);
    }
    const adj = row.adj || {};
    let changed = false;
    MACROS.forEach(function (k) {
      const v = Math.max(0, rmac(k, base[k] + (Number(adj[k]) || 0)));
      if (Number(row[k]) !== v || row[k] === '' || row[k] == null) { row[k] = v; changed = true; }
    });
    if (changed) touch(row);
    return changed;
  }
  function recomputeDay(date) {
    if (settleDay(date)) commit();
  }
  // v56 migration of a row kept the old way: what the log rows + eaten meals
  // explain is computed from now on; anything more (typed by hand, «+25»,
  // or from before the food log) stays as an explicit adjustment. Amounts
  // are never subtracted from what the logs say (a lower total meant an
  // increment was lost on another device).
  function migrateNutRow(row, logsByDate) {
    if (!row || row.calc) return false;
    const base = dayBase(row.date, logsByDate);
    const adj = {};
    MACROS.forEach(function (k) {
      if (row[k] === '' || row[k] == null) return;
      const extra = rmac(k, (Number(row[k]) || 0) - base[k]);
      if (k === 'calories' ? extra >= 1 : extra >= 0.1) adj[k] = extra;
    });
    row.adj = adj;
    row.calc = 1;
    row.legacy = { protein: row.protein, calories: row.calories, carbs: row.carbs, fat: row.fat, at: new Date().toISOString() };
    return true;
  }
  // one row per date (rows from two devices had different ids), migrated,
  // totals recomputed. Rows that were merged away are sent as deletes.
  function settleNutrition() {
    state.nutrition = Array.isArray(state.nutrition) ? state.nutrition.filter(function (n) { return n && n.date; }) : [];
    state.nutritionDrop = Array.isArray(state.nutritionDrop) ? state.nutritionDrop : [];
    const by = logsIndex();
    const groups = {};
    state.nutrition.forEach(function (n) { (groups[n.date] = groups[n.date] || []).push(n); });
    const keep = [];
    let changed = false;
    Object.keys(groups).forEach(function (date) {
      const g = groups[date];
      let mine = g.length > 1;
      g.forEach(function (n) { if (migrateNutRow(n, by)) mine = true; });
      const want = 'nut_' + date;
      g.sort(function (a, b) {
        if ((a.id === want) !== (b.id === want)) return a.id === want ? -1 : 1;
        return (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0);
      });
      const main = g[0];
      g.slice(1).forEach(function (o) {
        main.water = Math.max(Number(main.water) || 0, Number(o.water) || 0);
        if (!main.notes && o.notes) main.notes = o.notes;
        main.adj = main.adj || {};
        MACROS.forEach(function (k) { const v = Number((o.adj || {})[k]) || 0; if (v > (Number(main.adj[k]) || 0)) main.adj[k] = v; });
        state.nutritionDrop.push({ id: o.id, date: date, at: new Date().toISOString() });
        changed = true;
      });
      if (main.id !== want) {
        state.nutritionDrop.push({ id: main.id, date: date, at: new Date().toISOString() });
        main.id = want;
        mine = true;
      }
      if (mine) { touch(main); changed = true; }
      keep.push(main);
    });
    state.nutrition = keep;
    const dates = {};
    keep.forEach(function (n) { dates[n.date] = 1; });
    Object.keys(by).forEach(function (d) { dates[d] = 1; });
    (state.dayMenus || []).forEach(function (d) { if (d && !d.deletedAt && (d.meals || []).some(function (m) { return m.status === 'eaten'; })) dates[d.date] = 1; });
    Object.keys(dates).forEach(function (d) { if (settleDay(d, by)) changed = true; });
    // a drop list entry is needed until the server has it (cleared after a push)
    const seen = {};
    state.nutritionDrop = state.nutritionDrop.filter(function (x) { if (!x || !x.id || seen[x.id] || x.id === 'nut_' + x.date) return false; seen[x.id] = 1; return true; });
    return changed;
  }
  function clearNutritionDrops(ids) {
    const set = {};
    (ids || []).forEach(function (id) { set[id] = 1; });
    const before = (state.nutritionDrop || []).length;
    state.nutritionDrop = (state.nutritionDrop || []).filter(function (x) { return !set[x.id]; });
    if (state.nutritionDrop.length !== before) persist();
  }

  // Water and notes are stored as given. protein/calories/carbs/fat in a
  // patch are the wanted day totals → kept as the adjustment over the logs.
  function upsertNutrition(date, patch) {
    patch = patch || {};
    const row = nutRow(date, true);
    if (!row.calc) migrateNutRow(row);
    const base = dayBase(date);
    row.adj = row.adj || {};
    MACROS.forEach(function (k) {
      if (!(k in patch)) return;
      const want = Math.max(0, Number(patch[k]) || 0);
      row.adj[k] = rmac(k, want - base[k]);
      if (!row.adj[k]) delete row.adj[k];
    });
    if ('water' in patch) row.water = Math.max(0, Number(patch.water) || 0);
    if ('notes' in patch) row.notes = String(patch.notes || '');
    Object.keys(patch).forEach(function (k) { if (MACROS.indexOf(k) < 0 && k !== 'water' && k !== 'notes' && k !== 'id' && k !== 'date' && k !== 'adj') row[k] = patch[k]; });
    settleDay(date);
    touch(row);
    commit();
    return row;
  }
  // the manual part of a day (for «הוזן ידנית») and clearing it
  function nutritionAdjust(date) {
    const row = nutRow(date, false);
    const a = (row && row.adj) || {};
    const out = {};
    MACROS.forEach(function (k) { if (Number(a[k])) out[k] = Number(a[k]); });
    return Object.keys(out).length ? out : null;
  }
  function clearNutritionAdjust(date) {
    const row = nutRow(date, false);
    if (!row || !row.adj) return null;
    const prev = Object.assign({}, row.adj);
    row.adj = {};
    settleDay(date);
    touch(row);
    commit();
    return prev;
  }
  function restoreNutritionAdjust(date, adj) {
    const row = nutRow(date, true);
    row.adj = Object.assign({}, adj || {});
    settleDay(date);
    touch(row);
    commit();
  }

  function getNutrition(date) {
    return state.nutrition.find(function (n) { return n.date === date; }) || null;
  }

  function upsertWeight(date, kg) {
    const value = Number(kg);
    if (!Number.isFinite(value) || value <= 0) return null;
    let row = state.weights.find(function (w) { return w.date === date; });
    if (!row) {
      row = { id: uid(), date: date, weight: value };
      state.weights.push(row);
    } else {
      row.weight = value;
    }
    touch(row);
    commit();
    return row;
  }

  function deleteWeight(id) {
    state.weights = state.weights.filter(function (w) { return w.id !== id; });
    commit();
  }

  function latestWeight() {
    if (!state.weights.length) return null;
    return state.weights.slice().sort(function (a, b) {
      return b.date.localeCompare(a.date);
    })[0];
  }

  /**
   * One metrics row per (date, source). A Whoop sync should call this with
   * source: 'whoop' and will not overwrite a manual row for the same day.
   */
  function upsertMetrics(date, patch, source) {
    const src = source || (patch && patch.source) || 'manual';
    let row = state.metrics.find(function (m) {
      return m.date === date && (m.source || 'manual') === src;
    });
    if (!row) {
      row = {
        id: uid(),
        date: date,
        source: src,
        sleepHours: null,
        recoveryPct: null,
        strain: null,
        hrv: null,
        notes: ''
      };
      state.metrics.push(row);
    }
    const fields = ['sleepHours', 'recoveryPct', 'strain', 'hrv', 'notes'];
    fields.forEach(function (key) {
      if (patch && Object.prototype.hasOwnProperty.call(patch, key)) {
        row[key] = patch[key];
      }
    });
    row.source = src;
    touch(row);
    commit();
    return row;
  }

  function getMetrics(date, source) {
    if (source) {
      return state.metrics.find(function (m) {
        return m.date === date && (m.source || 'manual') === source;
      }) || null;
    }
    const rows = state.metrics.filter(function (m) { return m.date === date; });
    if (!rows.length) return null;
    const manual = rows.find(function (m) { return (m.source || 'manual') === 'manual'; });
    return manual || rows[0];
  }

  // ---- the food library («ספריית מאכלים», v54: also «המוצרים שלי») ----
  // A row: per-serving values (protein/calories/carbs/fat, as before) and,
  // when known, the serving weight (grams), per-100 g values (per100), the
  // barcode (code), the table food (dbId), where it came from (source),
  // how often/when it was used (uses, lastUsedAt) and its chat id (fid).
  // Deletes are tombstones (deletedAt) so sync does not bring them back.
  function liveFoods() { return (state.foods || []).filter(function (f) { return f && !f.deletedAt; }); }
  const DAY_MS = 86400000;
  function foodScore(f, now) {
    const t = Date.parse(f.lastUsedAt || '') || 0;
    const age = t ? (now - t) / DAY_MS : 999;
    return (Number(f.uses) || 0) + (age <= 3 ? 6 : age <= 14 ? 3 : age <= 60 ? 1 : 0);
  }
  function listFoods() {
    const now = Date.now();
    return liveFoods().slice().sort(function (a, b) {
      const d = foodScore(b, now) - foodScore(a, now);
      if (d) return d;
      return String(a.name || '').localeCompare(String(b.name || ''), 'he');
    });
  }
  function num1(v) { return Math.round((Number(v) || 0) * 10) / 10; }
  function cleanPer100(p) {
    if (!p) return null;
    const k = Number(p.k != null ? p.k : p.kcal), pr = Number(p.p != null ? p.p : p.protein);
    const c = Number(p.c != null ? p.c : p.carbs), f = Number(p.f != null ? p.f : p.fat);
    if (!Number.isFinite(k) || !Number.isFinite(pr)) return null;
    return { k: Math.round(k), p: num1(pr), c: num1(c), f: num1(f) };
  }
  function foodRow(food) {
    food = food || {};
    const grams = Math.round(Number(food.grams) || 0);
    const per100 = cleanPer100(food.per100);
    const row = {
      id: food.id || uid(),
      name: String(food.name || '').replace(/\s*·\s*\d+\s*ג׳\s*$/, '').trim(),
      protein: Number(food.protein) || 0,
      calories: Number(food.calories) || 0,
      carbs: food.carbs !== '' && food.carbs != null ? Number(food.carbs) : '',
      fat: food.fat !== '' && food.fat != null ? Number(food.fat) : '',
      uses: Number(food.uses) || 0,
      starter: !!food.starter
    };
    if (grams > 0) row.grams = grams;
    if (per100) row.per100 = per100;
    if (per100 && grams > 0 && !(Number(food.calories) > 0)) {
      row.calories = Math.round(per100.k * grams / 100);
      row.protein = num1(per100.p * grams / 100);
      row.carbs = num1(per100.c * grams / 100);
      row.fat = num1(per100.f * grams / 100);
    }
    ['code', 'dbId', 'source', 'fid', 'unit', 'lastUsedAt'].forEach(function (k) { if (food[k]) row[k] = String(food[k]); });
    if (Array.isArray(food.tags) && food.tags.length) row.tags = food.tags.slice(0, 4);
    return row;
  }
  function addFood(food) {
    const row = touch(foodRow(food));
    state.foods = state.foods || [];
    state.foods.push(row);
    commit();
    return row;
  }

  function updateFood(id, patch) {
    const row = liveFoods().find(function (f) { return f.id === id; });
    if (!row) return null;
    Object.assign(row, patch, { id: row.id });
    touch(row);
    commit();
    return row;
  }

  function deleteFood(id) {
    const row = liveFoods().find(function (f) { return f.id === id; });
    if (!row) return;
    row.deletedAt = new Date().toISOString();
    touch(row);
    commit();
  }

  function getFood(id) {
    return liveFoods().find(function (f) { return f.id === id; }) || null;
  }

  // the same food? barcode, then chat id, then table food + serving, then name
  function normName(n) { return String(n || '').replace(/\s*·\s*\d+\s*ג׳\s*$/, '').replace(/["'׳״`]/g, '').replace(/\s+/g, ' ').trim(); }
  function foodKeyOf(it) {
    if (!it) return '';
    if (it.code) return 'code:' + String(it.code);
    if (it.dbId && /^(lib:|c_)/.test(it.dbId)) return 'fid:' + it.dbId;
    // v55: a table food is one food at any amount (2 eggs = 3 eggs)
    if (it.dbId) return 'db:' + it.dbId;
    return 'name:' + normName(it.label || it.name);
  }
  function findLibrary(it, all) {
    if (!it) return null;
    const list = all ? (state.foods || []) : liveFoods();
    if (it.libId) { const r = list.find(function (f) { return f.id === it.libId; }); if (r) return r; }
    const fid = it.fid || (it.dbId && /^(lib:|c_)/.test(it.dbId) ? it.dbId : '');
    if (fid) { const r = list.find(function (f) { return f.fid === fid; }); if (r) return r; }
    if (it.code) { const r = list.find(function (f) { return f.code && f.code === String(it.code); }); if (r) return r; }
    if (it.dbId && !fid) {
      const same = list.filter(function (f) { return f.dbId === it.dbId; });
      const g = Math.round(Number(it.grams) || 0);
      const r = same.find(function (f) { return !f.deletedAt && Math.round(Number(f.grams) || 0) === g; }) || same.find(function (f) { return !f.deletedAt; }) || same[0];
      if (r) return r;
    }
    const n = normName(it.label || it.name);
    return n ? list.find(function (f) { return !f.code && !f.dbId && normName(f.name) === n; }) || null : null;
  }
  // save (or refresh) a food in the library; returns the row
  function saveToLibrary(it, opts) {
    opts = opts || {};
    if (!it || !(it.name || it.label)) return null;
    const ex = findLibrary(it, true);
    if (ex && ex.deletedAt && !opts.revive) return null;      // the user deleted it: don't bring it back on its own
    if (ex) {
      if (ex.deletedAt) delete ex.deletedAt;
      const per100 = cleanPer100(it.per100);
      if (per100 && !ex.per100) ex.per100 = per100;
      if (it.code && !ex.code) ex.code = String(it.code);
      if (Number(it.grams) > 0 && !ex.grams) ex.grams = Math.round(Number(it.grams));
      if (opts.name && it.name) ex.name = normName(it.name);
      if (opts.use) { ex.uses = (Number(ex.uses) || 0) + 1; ex.lastUsedAt = new Date().toISOString(); }
      touch(ex);
      commit();
      return ex;
    }
    const row = foodRow(Object.assign({}, it, {
      name: it.name || it.label, uses: opts.use ? 1 : (Number(opts.uses) || 0),
      lastUsedAt: opts.use || opts.uses ? new Date().toISOString() : '',
      source: it.source || opts.source || ''
    }));
    if (!row.fid && row.grams && (row.per100 || row.calories)) row.fid = it.fid || ('lib:' + row.id);
    touch(row);
    state.foods = state.foods || [];
    state.foods.push(row);
    commit();
    return row;
  }
  function per100Of(it) {
    const p = cleanPer100(it && it.per100);
    if (p) return p;
    const g = Number(it && it.grams) || 0, k = Number(it && it.calories) || 0;
    if (!(g > 0) || !(k > 0)) return null;
    return { k: Math.round(k / g * 100), p: num1((Number(it.protein) || 0) / g * 100), c: num1((Number(it.carbs) || 0) / g * 100), f: num1((Number(it.fat) || 0) / g * 100) };
  }
  // the serving values follow per100 × grams
  function setServing(row, grams) {
    const g = Math.round(Number(grams) || 0);
    const p = per100Of(row);
    if (!(g > 0)) return row;
    row.grams = g;
    if (p) {
      row.per100 = p;
      row.calories = Math.round(p.k * g / 100);
      row.protein = num1(p.p * g / 100);
      row.carbs = num1(p.c * g / 100);
      row.fat = num1(p.f * g / 100);
    }
    return row;
  }
  // v55: edit a library food (name, per-100 g values, serving weight/unit)
  function editLibraryFood(id, patch) {
    const row = getFood(id);
    if (!row || !patch) return null;
    if (patch.name != null && String(patch.name).trim()) row.name = normName(patch.name).slice(0, 60);
    if (patch.unit != null) row.unit = String(patch.unit || '').trim().slice(0, 12);
    const p = cleanPer100(patch.per100);
    if (p) row.per100 = p;
    if (Array.isArray(patch.tags)) row.tags = patch.tags.slice(0, 4);
    if (patch.code != null && /^\d{6,14}$/.test(String(patch.code))) row.code = String(patch.code);
    const g = Math.round(Number(patch.grams) || 0) || Math.round(Number(row.grams) || 0) || 100;
    setServing(row, g);
    if (!row.fid && row.grams && row.per100 && !row.dbId) row.fid = 'lib:' + row.id;
    row.edited = true;
    touch(row);
    commit();
    return row;
  }
  // v55: one row per table food. v54 kept «2 ביצים» and «3 ביצים» apart;
  // merge them (uses add up, the latest amount stays). Idempotent.
  function mergeDupFoods() {
    const groups = {};
    liveFoods().forEach(function (f) {
      if (!f.dbId || /^(lib:|c_)/.test(f.dbId) || f.code) return;
      (groups[f.dbId] = groups[f.dbId] || []).push(f);
    });
    let n = 0;
    Object.keys(groups).forEach(function (k) {
      const g = groups[k];
      if (g.length < 2) return;
      g.sort(function (a, b) { return (Date.parse(b.lastUsedAt || '') || 0) - (Date.parse(a.lastUsedAt || '') || 0) || (Number(b.uses) || 0) - (Number(a.uses) || 0); });
      const keep = g[0];
      g.slice(1).forEach(function (f) {
        keep.uses = (Number(keep.uses) || 0) + (Number(f.uses) || 0);
        if (f.starter) keep.starter = true;
        f.deletedAt = new Date().toISOString();
        f.mergedInto = keep.id;
        touch(f);
        n++;
      });
      touch(keep);
    });
    if (n) commit();
    return n;
  }
  // v56: the starter foods («3 ביצים», «חזה עוף 200 גרם»…) point at their
  // table food, so they merge with what the log saves (unless edited by hand)
  function linkStarterFoods() {
    const F = root.FitFood;
    if (!F || !F.byId) return 0;
    let n = 0;
    (C.STARTER_FOODS || []).forEach(function (sf) {
      if (!sf.dbId || !F.byId[sf.dbId]) return;
      const row = liveFoods().find(function (f) { return f.id === 'food_' + sf.key; });
      if (!row || row.dbId || row.edited) return;
      if (Number(row.protein) !== Number(sf.protein) || Number(row.calories) !== Number(sf.calories)) return;   // changed by the user
      const t = F.byId[sf.dbId];
      row.dbId = sf.dbId;
      row.per100 = { k: t.k, p: t.p, c: t.c, f: t.f };
      setServing(row, sf.grams);
      touch(row);
      n++;
    });
    if (n) commit();
    return n;
  }
  function tidyLibrary() { return migrateCustomFoods() + linkStarterFoods() + mergeDupFoods(); }
  // v55: tombstones are only needed until every device has seen them; after
  // a successful sync (or with no account) the ones older than `days` go.
  function pruneTombstones(days) {
    const cut = Date.now() - (days || 90) * DAY_MS;
    let n = 0;
    ['foods', 'foodLog', 'workouts', 'dayMenus', 'programs'].forEach(function (col) {
      const arr = state[col];
      if (!Array.isArray(arr)) return;
      const keep = arr.filter(function (r) {
        const t = r && r.deletedAt ? Date.parse(r.deletedAt) || 0 : 0;
        if (!t || t >= cut || (col === 'foods' && r.starter)) return true;   // starters would come back as defaults
        n++;
        return false;
      });
      if (keep.length !== arr.length) state[col] = keep;
    });
    if (n) commit();
    return n;
  }

  // a library row → an item for the log / the "understood" list
  function libraryItem(f) {
    if (!f) return null;
    const g = Number(f.grams) || 0;
    const it = { name: f.name, label: g ? f.name + ' · ' + g + ' ג׳' : f.name, grams: g, calories: Number(f.calories) || 0, protein: Number(f.protein) || 0,
      carbs: Number(f.carbs) || 0, fat: Number(f.fat) || 0, per100: f.per100 || null, code: f.code || '', dbId: f.dbId || '', source: f.source || 'library', libId: f.id };
    if (f.unit && g > 0) { it.unit = f.unit; it.servingG = g; }
    if (!it.per100 && g > 0 && it.calories > 0) it.per100 = { k: Math.round(it.calories / g * 100), p: num1(it.protein / g * 100), c: num1(it.carbs / g * 100), f: num1(it.fat / g * 100) };
    return it;
  }
  // one tap in the library → a row in the day's log (v54: was a silent
  // addition to the totals that could not be seen or deleted)
  function useFood(id, date) {
    const food = getFood(id);
    if (!food) return null;
    addFoodLog(date || root.FitEngine.todayISO(), [libraryItem(food)]);
    return food;
  }

  // «נבחרו בעבר»: library rows + foods logged lately, best first.
  // query: a part of the name (optional).
  function pastPicks(query, limit) {
    const now = Date.now();
    const q = normName(query);
    const out = [];
    const seen = {};
    liveFoods().forEach(function (f) {
      if (f.starter && !(Number(f.uses) > 0)) return;      // never picked yet
      out.push({ kind: 'lib', id: f.id, name: f.name, item: libraryItem(f), score: foodScore(f, now), uses: Number(f.uses) || 0 });
      seen[foodKeyOf(libraryItem(f))] = 1;
      seen['name:' + normName(f.name)] = 1;
    });
    const logs = {};
    (state.foodLog || []).forEach(function (r) {
      if (r.deletedAt || !(r.name || r.label)) return;
      const k = foodKeyOf(r);
      const t = Date.parse(r.at || '') || 0;
      if (!logs[k]) logs[k] = { row: r, n: 0, t: 0 };
      logs[k].n++;
      if (t >= logs[k].t) { logs[k].t = t; logs[k].row = r; }
    });
    Object.keys(logs).forEach(function (k) {
      const L = logs[k];
      if (seen[k] || seen['name:' + normName(L.row.label || L.row.name)]) return;
      const age = L.t ? (now - L.t) / DAY_MS : 999;
      if (age > 120) return;
      const it = Object.assign({}, L.row);
      ['id', 'date', 'at', 'updatedAt', 'deletedAt'].forEach(function (x) { delete it[x]; });
      out.push({ kind: 'log', id: L.row.id, name: L.row.label || L.row.name, item: it, score: L.n + (age <= 3 ? 6 : age <= 14 ? 3 : age <= 60 ? 1 : 0), uses: L.n });
    });
    const hit = q ? out.filter(function (x) { const n = normName(x.name); return n.indexOf(q) >= 0 || q.split(' ').every(function (w) { return n.indexOf(w) >= 0; }); }) : out;
    return hit.sort(function (a, b) { return b.score - a.score || String(a.name).localeCompare(String(b.name), 'he'); }).slice(0, limit || 8);
  }

  // v53 «המוצרים שלי» lived in settings.customFoods → library rows (kept
  // their chat id, so saved menus still resolve). Idempotent.
  function migrateCustomFoods() {
    const list = (state.settings && state.settings.customFoods) || [];
    if (!Array.isArray(list) || !list.length) return 0;
    let n = 0;
    list.forEach(function (sp) {
      if (!sp || !sp.name || !sp.id) return;
      if ((state.foods || []).some(function (f) { return f.fid === sp.id || (sp.code && f.code === String(sp.code)); })) return;
      const g = Math.round(Number(sp.g) || 100);
      const row = foodRow({ name: sp.name, grams: g, per100: { k: sp.k, p: sp.p, c: sp.c, f: sp.f }, code: sp.code || '', fid: sp.id,
        unit: sp.un || '', tags: sp.tags || [], source: sp.code ? 'Open Food Facts' : 'label' });
      touch(row);
      state.foods = state.foods || [];
      state.foods.push(row);
      n++;
    });
    if (n) commit();
    return n;
  }

  // ---- per-item food log (quick logging). Each entry adds to the day's
  // nutrition totals; removing subtracts. Deletes are tombstones so cloud
  // sync does not bring them back.
  // v56: the day totals are recomputed from the rows (see settleDay)
  function nutritionDelta(date) { recomputeDay(date); }

  function addFoodLog(date, items) {
    const day = date || root.FitEngine.todayISO();
    state.foodLog = state.foodLog || [];
    const rows = [];
    (items || []).forEach(function (it) {
      if (!it || it.unmatched) return;
      const row = touch({
        id: uid(), date: day, at: new Date().toISOString(),
        name: it.name || it.label || '', label: it.label || it.name || '',
        grams: Number(it.grams) || 0,
        calories: Math.round(Number(it.calories) || 0),
        protein: Math.round((Number(it.protein) || 0) * 10) / 10,
        carbs: Math.round((Number(it.carbs) || 0) * 10) / 10,
        fat: Math.round((Number(it.fat) || 0) * 10) / 10,
        dbId: it.dbId || '', code: it.code || '', per100: it.per100 || null,
        source: it.source || ''
      });
      if (it.forMeal) { row.forMeal = String(it.forMeal); row.forMealName = String(it.forMealName || ''); }
      state.foodLog.push(row);
      rows.push(row);
      nutritionDelta(day, row, 1);
      noteFoodUse(it, row);
    });
    commit();
    return rows;
  }

  // v54: every logged food counts for the library: a library food → uses+1;
  // a product (barcode / Open Food Facts / added by hand) → saved at once;
  // anything else → saved the second time it is logged (within 90 days).
  // v56: what each addition did to the library, so «בטל» can put it back
  const useUndo = {};
  const LIB_FIELDS = ['uses', 'lastUsedAt', 'grams', 'calories', 'protein', 'carbs', 'fat', 'per100', 'auto'];
  function noteFoodUse(it, row) {
    const lib = findLibrary(Object.assign({}, row, { libId: it.libId, fid: it.fid }));
    const at = new Date().toISOString();
    if (lib) {
      const snap = {};
      LIB_FIELDS.forEach(function (k) { snap[k] = lib[k] === undefined ? undefined : JSON.parse(JSON.stringify(lib[k])); });
      useUndo[row.id] = { libId: lib.id, snap: snap };
      lib.uses = (Number(lib.uses) || 0) + 1;
      lib.lastUsedAt = at;
      // v55: a table food keeps the latest amount (one row for 2 or 3 eggs)
      if (lib.dbId && row.dbId === lib.dbId && Number(row.grams) > 0 && Math.round(Number(row.grams)) !== Math.round(Number(lib.grams) || 0)) {
        if (!lib.per100) lib.per100 = per100Of(row) || per100Of(lib);
        setServing(lib, row.grams);
        // a name with an amount in it («3 ביצים») would now be wrong
        if (/\d/.test(lib.name || '') && row.name && !/\d/.test(row.name)) lib.name = normName(row.name);
      }
      touch(lib);
      return;
    }
    const dead = findLibrary(Object.assign({}, row, { libId: it.libId, fid: it.fid }), true);
    if (dead && !dead.undone) return;   // deleted by the user
    const product = !!(row.code || /open food facts/i.test(row.source || '') || it.save);
    const key = foodKeyOf(row);
    const since = Date.now() - 90 * DAY_MS;
    const prior = (state.foodLog || []).filter(function (r) { return r !== row && !r.deletedAt && foodKeyOf(r) === key && (Date.parse(r.at || '') || 0) >= since; }).length;
    if (!product && prior < 1) return;
    const saved = saveToLibrary(Object.assign({}, it, row, { tags: it.tags }), { uses: prior + 1, revive: !!dead });
    if (saved) {
      delete saved.undone;
      saved.lastUsedAt = at;
      saved.auto = !product;
      saved.uses = prior + 1;
      useUndo[row.id] = { libId: saved.id, created: true };
    }
  }

  // v52: fix the grams of a logged food; the day totals follow
  function updateFoodLogGrams(id, grams) {
    const row = (state.foodLog || []).find(function (r) { return r.id === id && !r.deletedAt; });
    const g = Math.round(Number(grams) || 0);
    if (!row || !(g > 0) || g === Number(row.grams)) return null;
    const F = root.FitFood;
    let next = null;
    if (F && F.rescale && (row.dbId || row.per100 || Number(row.grams) > 0)) next = F.rescale(row, g);
    if (!next) return null;
    // v55: the row first, then one delta. Subtracting the old values first
    // committed (and re-rendered) mid-way: the grams box lost focus, fired
    // «change» again, and the day total took the new amount twice.
    const old = { calories: row.calories, protein: row.protein, carbs: row.carbs, fat: row.fat };
    row.grams = g;
    row.calories = Math.round(Number(next.calories) || 0);
    row.protein = Math.round((Number(next.protein) || 0) * 10) / 10;
    row.carbs = Math.round((Number(next.carbs) || 0) * 10) / 10;
    row.fat = Math.round((Number(next.fat) || 0) * 10) / 10;
    if (next.label) row.label = next.label;
    touch(row);
    nutritionDelta(row.date, {
      calories: row.calories - (Number(old.calories) || 0), protein: row.protein - (Number(old.protein) || 0),
      carbs: row.carbs - (Number(old.carbs) || 0), fat: row.fat - (Number(old.fat) || 0)
    }, 1);
    return row;
  }

  // undo an addition: the log rows go, and the library is as it was before
  function undoFoodLogAdd(ids) {
    (ids || []).slice().reverse().forEach(function (id) {
      removeFoodLog(id);
      const u = useUndo[id];
      delete useUndo[id];
      if (!u) return;
      const lib = (state.foods || []).find(function (f) { return f.id === u.libId; });
      if (!lib) return;
      if (u.created) {
        lib.deletedAt = new Date().toISOString();
        lib.undone = true;           // not «deleted by the user»: may be saved again later
      } else {
        LIB_FIELDS.forEach(function (k) { if (u.snap[k] === undefined) delete lib[k]; else lib[k] = u.snap[k]; });
      }
      touch(lib);
    });
    commit();
  }

  // v68: «ארוחות קבועות» — saved combos in settings.savedMeals (synced with settings)
  function mealItem(it) {
    return {
      name: it.name || it.label || '', label: it.label || it.name || '',
      grams: Number(it.grams) || 0,
      calories: Math.round(Number(it.calories) || 0),
      protein: Math.round((Number(it.protein) || 0) * 10) / 10,
      carbs: Math.round((Number(it.carbs) || 0) * 10) / 10,
      fat: Math.round((Number(it.fat) || 0) * 10) / 10,
      dbId: it.dbId || '', code: it.code || '', per100: it.per100 || null, source: it.source || ''
    };
  }
  function listSavedMeals() {
    const list = state.settings && Array.isArray(state.settings.savedMeals) ? state.settings.savedMeals : [];
    return list.filter(function (m) { return m && m.id && Array.isArray(m.items) && m.items.length; });
  }
  function saveMeal(name, items) {
    const clean = (items || []).filter(function (it) { return it && !it.unmatched; }).map(mealItem);
    if (!clean.length) return null;
    const label = String(name || '').trim().slice(0, 40) || clean.map(function (it) { return String(it.label || it.name).replace(/\s*·.*$/, ''); }).slice(0, 2).join(' + ');
    const row = { id: uid(), name: label, items: clean, at: new Date().toISOString() };
    const list = listSavedMeals().filter(function (m) { return m.name !== label; });
    list.unshift(row);
    updateSettings({ savedMeals: list.slice(0, 30) });
    return row;
  }
  function deleteSavedMeal(id) {
    const list = listSavedMeals();
    const row = list.find(function (m) { return m.id === id; });
    if (!row) return null;
    updateSettings({ savedMeals: list.filter(function (m) { return m.id !== id; }) });
    return row;
  }
  function restoreSavedMeal(row) {
    if (!row || !row.id) return;
    const list = listSavedMeals().filter(function (m) { return m.id !== row.id; });
    list.unshift(row);
    updateSettings({ savedMeals: list.slice(0, 30) });
  }
  function logSavedMeal(id, date) {
    const row = listSavedMeals().find(function (m) { return m.id === id; });
    if (!row) return [];
    return addFoodLog(date, row.items.map(function (it) { return Object.assign({}, it); }));
  }
  // v68: «העתק מאתמול»
  function copyFoodLog(fromDate, toDate) {
    const src = listFoodLog(fromDate);
    if (!src.length) return [];
    return addFoodLog(toDate, src.map(mealItem));
  }

  function listFoodLog(date) {
    return (state.foodLog || []).filter(function (r) { return r.date === date && !r.deletedAt; })
      .sort(function (a, b) { return String(a.at || '').localeCompare(String(b.at || '')); });
  }

  function removeFoodLog(id) {
    const row = (state.foodLog || []).find(function (r) { return r.id === id && !r.deletedAt; });
    if (!row) return null;
    row.deletedAt = new Date().toISOString();
    touch(row);
    nutritionDelta(row.date, row, -1);
    return row;
  }

  function restoreFoodLog(id) {
    const row = (state.foodLog || []).find(function (r) { return r.id === id && r.deletedAt; });
    if (!row) return null;
    delete row.deletedAt;
    nutritionDelta(row.date, row, 1);
    touch(row);
    commit();
    return row;
  }

  function undeleteWorkout(id) {
    const w = (state.workouts || []).find(function (row) { return row.id === id; });
    if (!w || !w.deletedAt) return null;
    delete w.deletedAt;
    touch(w);
    commit();
    return w;
  }

  // Distinct recent items (by label), newest first — for one-tap repeat.
  function recentFoodLog(limit) {
    const seen = {};
    const out = [];
    (state.foodLog || []).filter(function (r) { return !r.deletedAt; })
      .slice().sort(function (a, b) { return String(b.at || '').localeCompare(String(a.at || '')); })
      .forEach(function (r) {
        const k = r.label || r.name;
        if (!k || seen[k]) return;
        seen[k] = 1;
        out.push(r);
      });
    return out.slice(0, limit || 8);
  }

  function listTemplates() {
    return (state.templates || []).slice();
  }
  function getTemplate(id) {
    return (state.templates || []).find(function (t) { return t.id === id; }) || null;
  }
  // v61: deleted template ids wait here until the next sync records the delete on the server
  function dropRec(col, id) {
    state.recDrop = (state.recDrop || []).filter(function (x) { return !(x.col === col && x.id === id); });
    state.recDrop.push({ col: col, id: id, at: new Date().toISOString() });
  }
  function undropRec(col, id) {
    if (state.recDrop && state.recDrop.length) state.recDrop = state.recDrop.filter(function (x) { return !(x.col === col && x.id === id); });
  }
  function clearRecDrops(list) {
    const set = {};
    (list || []).forEach(function (x) { set[x.col + '|' + x.id + '|' + x.at] = 1; });
    const before = (state.recDrop || []).length;
    state.recDrop = (state.recDrop || []).filter(function (x) { return !set[x.col + '|' + x.id + '|' + x.at]; });
    if (state.recDrop.length !== before) persist();
  }
  function addTemplate(data) {
    const row = touch(normalizeTemplate(Object.assign({}, data, { id: (data && data.id) || uid() })));
    state.templates = state.templates || [];
    undropRec('templates', row.id);
    state.templates.push(row);
    commit();
    return row;
  }
  function updateTemplate(id, patch) {
    const row = getTemplate(id);
    if (!row) return null;
    const next = touch(normalizeTemplate(Object.assign({}, row, patch, { id: row.id })));
    state.templates = state.templates.map(function (t) { return t.id === id ? next : t; });
    commit();
    return next;
  }
  function deleteTemplate(id) {
    if (getTemplate(id)) dropRec('templates', id);
    state.templates = (state.templates || []).filter(function (t) { return t.id !== id; });
    commit();
  }
  function duplicateTemplate(id) {
    const src = getTemplate(id);
    if (!src) return null;
    const copy = normalizeTemplate(JSON.parse(JSON.stringify(src)));
    copy.id = uid();
    copy.name = (src.name || 'תבנית') + ' (עותק)';
    copy.exercises = (copy.exercises || []).map(function (ex) { ex.id = uid(); return ex; });
    touch(copy);
    state.templates.push(copy);
    commit();
    return copy;
  }

  // ---------- v62: programs (groups of workouts) ----------
  function liveProgramRows() { return (state.programs || []).filter(function (p) { return !p.deletedAt; }); }
  function listPrograms() {
    return liveProgramRows().slice().sort(function (a, b) { return (a.order - b.order) || (a.name < b.name ? -1 : 1); });
  }
  function getProgram(id) {
    return id ? (liveProgramRows().find(function (p) { return p.id === id; }) || null) : null;
  }
  function programName(raw) { return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim().slice(0, 40); }
  function addProgram(name, opts) {
    name = programName(name);
    if (!name) return null;
    state.programs = state.programs || [];
    const maxOrder = liveProgramRows().reduce(function (m, p) { return Math.max(m, p.order); }, 0);
    const row = touch(normalizeProgram({ id: (opts && opts.id) || uid(), name: name, order: maxOrder + 1 }));
    state.programs.push(row);
    commit();
    return row;
  }
  function renameProgram(id, name) {
    const row = getProgram(id);
    name = programName(name);
    if (!row || !name) return null;
    row.name = name;
    touch(row);
    commit();
    return row;
  }
  // moves one step in the order (dir -1 up, +1 down)
  function moveProgram(id, dir) {
    const list = listPrograms();
    const i = list.findIndex(function (p) { return p.id === id; });
    const j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return false;
    list.splice(j, 0, list.splice(i, 1)[0]);
    list.forEach(function (p, k) { if (p.order !== k + 1) { p.order = k + 1; touch(p); } });
    commit();
    return true;
  }
  // the workouts stay, ungrouped
  function deleteProgram(id) {
    const row = getProgram(id);
    if (!row) return 0;
    let n = 0;
    (state.templates || []).forEach(function (t) { if (t.programId === id) { t.programId = ''; touch(t); n++; } });
    row.deletedAt = new Date().toISOString();
    touch(row);
    commit();
    return n;
  }
  // a workout whose program is gone (deleted on another device) counts as ungrouped
  function templateProgram(t) { return t && t.programId ? getProgram(t.programId) : null; }
  function templatesOfProgram(id) { return (state.templates || []).filter(function (t) { return id && t.programId === id; }); }
  function ungroupedTemplates() { return (state.templates || []).filter(function (t) { return !templateProgram(t); }); }
  function setTemplateProgram(tplId, programId) {
    const row = getTemplate(tplId);
    if (!row) return null;
    const pid = programId && getProgram(programId) ? programId : '';
    if ((row.programId || '') === pid) return row;
    return updateTemplate(tplId, { programId: pid });
  }
  // several workouts at once, one commit
  function groupTemplates(ids, name) {
    const p = addProgram(name);
    if (!p) return null;
    (ids || []).forEach(function (id) { const t = getTemplate(id); if (t) { t.programId = p.id; touch(t); } });
    commit();
    return p;
  }

  // First token of «FBW A» / «Push-B»; '' when the name is one word or the first word is a single letter/number.
  function namePrefix(name) {
    const parts = String(name || '').trim().split(/[\s\-–—·:|\/]+/).filter(Boolean);
    if (parts.length < 2) return '';
    return parts[0].length >= 2 && !/^\d+$/.test(parts[0]) && !/^(יום|ימים|אימון|תבנית|תוכנית|day|workout|session)$/i.test(parts[0]) ? parts[0] : '';
  }
  const PPL_WORDS = [[/push|דחיפה|דחיפות/i, 'Push'], [/pull|משיכה|משיכות/i, 'Pull'], [/legs?\b|רגליים|רגל/i, 'Legs']];
  // a sensible name for a set of workouts the AI built
  function suggestProgramName(rows) {
    rows = rows || [];
    let name = '';
    const pre = rows.map(function (t) { return namePrefix(t.name); });
    if (rows.length >= 2 && pre[0] && pre.every(function (x) { return x.toLowerCase() === pre[0].toLowerCase(); })) name = pre[0];
    if (!name) {
      const hits = PPL_WORDS.filter(function (w) { return rows.some(function (t) { return w[0].test(t.name || ''); }); });
      if (hits.length >= 2) name = hits.map(function (h) { return h[1]; }).join(' ');
    }
    if (!name) {
      const types = rows.map(function (t) { return t.type; });
      if (rows.length >= 2 && types.every(function (x) { return x === 'full'; })) name = 'גוף מלא';
      else if (rows.length === 2 && rows.some(function (t) { return /עליון|upper/i.test(t.name || ''); }) && rows.some(function (t) { return /תחתון|lower/i.test(t.name || ''); })) name = 'עליון תחתון';
      else name = 'תוכנית ' + rows.length + ' ימים';
    }
    let out = name, k = 2;
    const taken = listPrograms().map(function (p) { return p.name.toLowerCase(); });
    while (taken.indexOf(out.toLowerCase()) >= 0) out = name + ' ' + (k++);
    return out;
  }
  // One suggestion at a time for ungrouped workouts that look like a set (never applied silently).
  // → { key, ids, names, name } or null. `skip` = keys the user dismissed.
  function programSuggestion(skip) {
    skip = skip || [];
    const free = ungroupedTemplates();
    const used = {};
    const out = [];
    const mine = free.filter(function (t) { return t.plan === 'mine'; });
    if (mine.length >= 2) out.push({ ids: mine.map(function (t) { return t.id; }), rows: mine, name: suggestProgramName(mine) });
    mine.length >= 2 && mine.forEach(function (t) { used[t.id] = 1; });
    const groups = {};
    free.filter(function (t) { return !used[t.id]; }).forEach(function (t) {
      const k = namePrefix(t.name).toLowerCase();
      if (k) (groups[k] = groups[k] || []).push(t);
    });
    Object.keys(groups).filter(function (k) { return groups[k].length >= 2; })
      .sort(function (a, b) { return groups[b].length - groups[a].length || (a < b ? -1 : 1); })
      .forEach(function (k) {
        const rows = groups[k];
        rows.forEach(function (t) { used[t.id] = 1; });
        out.push({ ids: rows.map(function (t) { return t.id; }), rows: rows, name: namePrefix(rows[0].name) });
      });
    const letters = free.filter(function (t) { return !used[t.id] && /^[A-Za-z\u05d0-\u05ea]$/.test(String(t.name || '').trim()); });
    if (letters.length >= 2) out.push({ ids: letters.map(function (t) { return t.id; }), rows: letters, name: letters.map(function (t) { return t.name.trim(); }).join(' ') });
    const hit = out.map(function (g) {
      return { key: String(g.name).toLowerCase(), ids: g.ids, names: g.rows.map(function (t) { return t.name; }), name: g.name };
    }).find(function (g) { return skip.indexOf(g.key) < 0; });
    return hit || null;
  }

  function listMenus() {
    return (state.menus || []).slice();
  }
  function getMenu(id) {
    return (state.menus || []).find(function (m) { return m.id === id; }) || null;
  }
  function addMenu(data) {
    const row = normalizeMenu(Object.assign({}, data, { id: (data && data.id) || uid() }));
    state.menus = state.menus || [];
    state.menus.push(row);
    commit();
    return row;
  }
  function updateMenu(id, patch) {
    const row = getMenu(id);
    if (!row) return null;
    const next = normalizeMenu(Object.assign({}, row, patch, { id: row.id }));
    state.menus = state.menus.map(function (m) { return m.id === id ? next : m; });
    commit();
    return next;
  }
  function deleteMenu(id) {
    state.menus = (state.menus || []).filter(function (m) { return m.id !== id; });
    commit();
  }
  function duplicateMenu(id) {
    const src = getMenu(id);
    if (!src) return null;
    const copy = normalizeMenu(JSON.parse(JSON.stringify(src)));
    copy.id = uid();
    copy.name = (src.name || 'תפריט') + ' (עותק)';
    copy.meals = (copy.meals || []).map(function (m) {
      m.id = uid();
      m.foods = (m.foods || []).map(function (f) { f.id = uid(); return f; });
      return m;
    });
    state.menus.push(copy);
    commit();
    return copy;
  }

  function getDayMenu(date) {
    return (state.dayMenus || []).find(function (d) { return d.date === date && !d.deletedAt; }) || null;
  }

  function applyMenuToDate(menuId, date) {
    const menu = getMenu(menuId);
    if (!menu) return null;
    const clone = {
      id: 'day_' + date,
      date: date,
      menuId: menu.id,
      menuName: menu.name,
      meals: (menu.meals || []).map(function (m) {
        const meal = normalizeMeal(JSON.parse(JSON.stringify(m)));
        meal.id = meal.id || uid();
        meal.status = 'pending';
        meal.foods = (meal.foods || []).map(function (f) { f.id = uid(); return f; });
        return meal;
      })
    };
    // v56: meals already eaten that day stay counted (as an adjustment)
    const old = getDayMenu(date);
    // v58: food logged for a replaced meal stays in the log, but no longer points at a meal
    if (old) (old.meals || []).forEach(function (m) { if (m.status === 'replaced') mealReplacement(date, m.id).forEach(function (r) { delete r.forMeal; delete r.forMealName; touch(r); }); });
    const eatenOld = old ? (old.meals || []).filter(function (m) { return m.status === 'eaten'; }) : [];
    if (eatenOld.length) {
      const row = nutRow(date, true);
      if (!row.calc) migrateNutRow(row);
      row.adj = row.adj || {};
      eatenOld.forEach(function (m) { const t = mealTotals(m); MACROS.forEach(function (k) { row.adj[k] = rmac(k, (Number(row.adj[k]) || 0) + (Number(t[k]) || 0)); }); });
      touch(row);
    }
    state.dayMenus = (state.dayMenus || []).filter(function (d) { return d.date !== date; });
    touch(clone);
    state.dayMenus.push(clone);
    settleDay(date);
    commit();
    return clone;
  }

  function clearDayMenu(date) {
    // a tombstone, so another device's copy does not come back on sync
    const at = new Date().toISOString();
    (state.dayMenus || []).forEach(function (d) { if (d.date === date && !d.deletedAt) { d.deletedAt = at; d.updatedAt = at; } });
    settleDay(date);
    commit();
  }

  function updateDayMenu(date, patch) {
    const row = getDayMenu(date);
    if (!row) return null;
    Object.assign(row, patch, { date: row.date });
    touch(row);
    settleDay(date);
    commit();
    return row;
  }

  // v58: live log rows that stand in for a planned meal
  function mealReplacement(date, mealId) {
    return (state.foodLog || []).filter(function (r) { return r.date === date && !r.deletedAt && r.forMeal === mealId; });
  }
  function dropReplacement(date, mealId) {
    const rows = mealReplacement(date, mealId);
    rows.slice().reverse().forEach(function (r) { undoFoodLogAdd([r.id]); });
    return rows.length;
  }

  function setMealStatus(date, mealId, status) {
    const day = getDayMenu(date);
    if (!day) return null;
    const meal = (day.meals || []).find(function (m) { return m.id === mealId; });
    if (!meal) return null;
    const prev = meal.status || 'pending';
    // leaving «replaced» takes the replacement food back out of the log
    if (prev === 'replaced' || (prev === 'eaten' && mealReplacement(date, mealId).length)) {
      if (status === 'replaced') return meal;
      dropReplacement(date, mealId);
      delete meal.replacedBy;
    }
    if (status === 'eaten' && prev !== 'eaten') {
      meal.status = 'eaten';
      touch(day);
      settleDay(date); commit();
      return meal;
    }
    if (status === 'skipped' || status === 'pending') {
      meal.status = status;
      touch(day);
      settleDay(date); commit();
      return meal;
    }
    return meal;
  }

  // v58: «החלפה»: the chosen foods are logged for this meal's slot and the planned
  // meal stops counting. One call = one undo (setMealStatus(…, 'pending')).
  function replaceMeal(date, mealId, items) {
    const day = getDayMenu(date);
    if (!day) return null;
    const meal = (day.meals || []).find(function (m) { return m.id === mealId; });
    if (!meal || !(items || []).length) return null;
    const prev = meal.status || 'pending';
    if (prev === 'replaced' || mealReplacement(date, mealId).length) { dropReplacement(date, mealId); }
    const rows = addFoodLog(date, (items || []).map(function (it) { return Object.assign({}, it, { forMeal: mealId, forMealName: meal.name || '' }); }));
    if (!rows.length) return null;
    meal.status = 'replaced';
    meal.replacedBy = rows.map(function (r) { return r.id; });
    touch(day);
    settleDay(date); commit();
    return { meal: meal, rows: rows };
  }

  function patchDayMeal(date, mealId, patch) {
    const day = getDayMenu(date);
    if (!day) return null;
    const meal = (day.meals || []).find(function (m) { return m.id === mealId; });
    if (!meal) return null;
    Object.assign(meal, patch, { id: meal.id });
    touch(day);
    settleDay(date);
    commit();
    return meal;
  }

  function replaceDayMealFood(date, mealId, foodId, nextFood) {
    const day = getDayMenu(date);
    if (!day) return null;
    const meal = (day.meals || []).find(function (m) { return m.id === mealId; });
    if (!meal) return null;
    meal.foods = (meal.foods || []).map(function (f) {
      return f.id === foodId ? normalizeMenuFood(Object.assign({}, f, nextFood, { id: f.id })) : f;
    });
    // the dish title/prep described the old food; rename from what is there now
    if (meal.dish) {
      meal.dish = (root.FitFood && root.FitFood.dishName) ? root.FitFood.dishName(meal.foods) : '';
      meal.prep = '';
    }
    touch(day);
    settleDay(date);
    commit();
    return meal;
  }

  function pickAutoMenu(date) {
    const menus = state.menus || [];
    if (!menus.length) return null;
    const dow = root.FitEngine.parseISO(date).getDay();
    const trained = (state.workouts || []).some(function (w) { return w.date === date; });
    let found = menus.find(function (m) { return (m.days || []).map(Number).indexOf(dow) >= 0; });
    if (found) return found;
    if (trained) found = menus.find(function (m) { return m.applyOn === 'workout'; });
    else found = menus.find(function (m) { return m.applyOn === 'rest'; });
    return found || null;
  }

  function autoApplyMenu(date) {
    if (getDayMenu(date)) return getDayMenu(date);
    const menu = pickAutoMenu(date);
    if (!menu) return null;
    return applyMenuToDate(menu.id, date);
  }


  function listMeasures() {
    return (state.measures || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  }

  function upsertMeasure(row) {
    row = normalizeMeasureRow(Object.assign({ id: uid(), date: root.FitEngine.todayISO() }, row || {}));
    const i = state.measures.findIndex(function (m) { return m.id === row.id || (m.date === row.date && !row._forceNew); });
    if (i >= 0) state.measures[i] = touch(Object.assign({}, state.measures[i], row, { id: state.measures[i].id }));
    else state.measures.push(touch(row));
    commit();
    return row;
  }

  function deleteMeasure(id) {
    state.measures = (state.measures || []).filter(function (m) { return m.id !== id; });
    commit();
  }

  function exportJSON() {
    return {
      app: 'fit-tracker',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: {
        settings: state.settings,
        workouts: state.workouts,
        nutrition: state.nutrition,
        weights: state.weights,
        metrics: state.metrics,
        foods: state.foods,
        templates: state.templates,
        programs: state.programs,
        menus: state.menus,
        dayMenus: state.dayMenus,
        measures: state.measures,
        exercises: state.exercises,
        substitutions: state.substitutions,
        foodLog: state.foodLog
      }
    };
  }

  function importJSON(payload) {
    const raw = payload && payload.data ? payload.data : payload;
    if (!raw || typeof raw !== 'object') throw new Error('invalid');
    const hasAny = raw.settings || raw.workouts || raw.nutrition || raw.weights || raw.metrics || raw.foods || raw.templates || raw.programs || raw.menus || raw.measures || raw.exercises || raw.substitutions || raw.foodLog;
    if (!hasAny) throw new Error('invalid');
    state = normalize(raw);
    settleNutrition();
    commit();
    return state;
  }

  function clearAll() {
    state = defaultState();
    commit();
  }

  const FitStore = {
    uid: uid,
    defaultState: defaultState,
    load: load,
    getState: getState,
    subscribe: subscribe,
    updateSettings: updateSettings,
    getProfile: getProfile,
    setProfile: setProfile,
    setProfileWeight: setProfileWeight,
    setTarget: setTarget,
    dismissProfileCard: dismissProfileCard,
    BODY_KEYS: BODY_KEYS,
    addWorkout: addWorkout,
    updateWorkout: updateWorkout,
    deleteWorkout: deleteWorkout,
    getWorkout: getWorkout,
    applyCardioWhoopBackfill: applyCardioWhoopBackfill,
    upsertNutrition: upsertNutrition,
    recomputeDay: recomputeDay,
    settleNutrition: settleNutrition,
    dayBase: dayBase,
    nutritionAdjust: nutritionAdjust,
    clearNutritionAdjust: clearNutritionAdjust,
    restoreNutritionAdjust: restoreNutritionAdjust,
    clearNutritionDrops: clearNutritionDrops,
    clearRecDrops: clearRecDrops,
    listPrograms: listPrograms, getProgram: getProgram, addProgram: addProgram, renameProgram: renameProgram, moveProgram: moveProgram,
    deleteProgram: deleteProgram, templateProgram: templateProgram, templatesOfProgram: templatesOfProgram, ungroupedTemplates: ungroupedTemplates,
    setTemplateProgram: setTemplateProgram, groupTemplates: groupTemplates, suggestProgramName: suggestProgramName, programSuggestion: programSuggestion,
    getNutrition: getNutrition,
    upsertWeight: upsertWeight,
    deleteWeight: deleteWeight,
    latestWeight: latestWeight,
    upsertMetrics: upsertMetrics,
    getMetrics: getMetrics,
    exportJSON: exportJSON,
    importJSON: importJSON,
    clearAll: clearAll,
    listFoods: listFoods,
    addFood: addFood,
    updateFood: updateFood,
    deleteFood: deleteFood,
    getFood: getFood,
    useFood: useFood,
    saveToLibrary: saveToLibrary,
    findLibrary: findLibrary,
    libraryItem: libraryItem,
    pastPicks: pastPicks,
    migrateCustomFoods: migrateCustomFoods,
    mergeDupFoods: mergeDupFoods,
    tidyLibrary: tidyLibrary,
    pruneTombstones: pruneTombstones,
    editLibraryFood: editLibraryFood,
    addFoodLog: addFoodLog,
    listFoodLog: listFoodLog,
    removeFoodLog: removeFoodLog,
    undoFoodLogAdd: undoFoodLogAdd,
    updateFoodLogGrams: updateFoodLogGrams,
    restoreFoodLog: restoreFoodLog,
    undeleteWorkout: undeleteWorkout,
    recentFoodLog: recentFoodLog,
    isDemoMode: isDemoMode,
    enterDemoMode: enterDemoMode,
    exitDemoMode: exitDemoMode,
    listTemplates: listTemplates,
    getTemplate: getTemplate,
    listSavedMeals: listSavedMeals,
    saveMeal: saveMeal,
    deleteSavedMeal: deleteSavedMeal,
    restoreSavedMeal: restoreSavedMeal,
    logSavedMeal: logSavedMeal,
    copyFoodLog: copyFoodLog,
    addTemplate: addTemplate,
    updateTemplate: updateTemplate,
    deleteTemplate: deleteTemplate,
    duplicateTemplate: duplicateTemplate,
    listMenus: listMenus,
    getMenu: getMenu,
    addMenu: addMenu,
    updateMenu: updateMenu,
    deleteMenu: deleteMenu,
    duplicateMenu: duplicateMenu,
    getDayMenu: getDayMenu,
    clearDayMenu: clearDayMenu,
    applyMenuToDate: applyMenuToDate,
    updateDayMenu: updateDayMenu,
    setMealStatus: setMealStatus,
    replaceMeal: replaceMeal,
    mealReplacement: mealReplacement,
    patchDayMeal: patchDayMeal,
    replaceDayMealFood: replaceDayMealFood,
    pickAutoMenu: pickAutoMenu,
    autoApplyMenu: autoApplyMenu,
    mealTotals: mealTotals,
    menuTotals: menuTotals,
    listMeasures: listMeasures,
    upsertMeasure: upsertMeasure,
    deleteMeasure: deleteMeasure,
    normalizeTemplate: normalizeTemplate,
    normalizeMenu: normalizeMenu,
    addExerciseName: addExerciseName,
    recordSubstitution: recordSubstitution,
    substitutesFor: substitutesFor,
    exerciseCatalog: exerciseCatalog
  };

  root.FitStore = FitStore;
  if (typeof module !== 'undefined' && module.exports) module.exports = FitStore;
})(typeof window !== 'undefined' ? window : globalThis);
