/* פיט — UI layer. Reads from FitStore / FitEngine; does not own persistence. */
(function (root) {
  'use strict';

  const C = root.FitConfig;
  const E = root.FitEngine;
  const P = root.FitPlanParse || {};
  const Store = root.FitStore;
  const Charts = root.FitCharts;

  const ui = {
    tab: 'home',
    nutritionDate: null,
    modal: null,
    toastTimer: 0,
    exerciseName: null,
    view: null,
    summaryStart: null,
    photoList: null,
    photoUrls: {},
    measureKey: 'waist',
    compareMode: 'side',
    compareA: null,
    compareB: null,
    comparePos: 50,
    exerciseBack: 'progress',
    exerciseSort: 'recent',
    editingTemplate: null,
    editingMenu: null,
    celebQueue: [],
    seenXP: null,
    suppressCeleb: false,
    animHome: false,
    homeDate: null,
    swapMeal: null,
    cardio: null,
    cardioTimer: 0,
    cardioWake: null,
    widgetRange: 30,
    pendingUndo: null,
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ltr(s) {
    return '<span dir="ltr">' + esc(s) + '</span>';
  }

  function state() { return Store.getState(); }

  function typeLabel(workout) {
    if (!workout) return '';
    if (workout.type === 'cardio') {
      if (workout.customType) return workout.customType;
      const act = E.cardioActivityById && workout.activityId ? E.cardioActivityById(workout.activityId) : null;
      return (act && act.label) || 'קרדיו';
    }
    if (workout.type === 'custom' && workout.customType) return workout.customType;
    const found = C.WORKOUT_TYPES.find(function (t) { return t.id === workout.type; });
    return found ? found.label : (workout.customType || workout.type || '');
  }

  function hpClass(score, hasData) {
    if (!hasData) return 'hp-empty';
    if (score >= 0.7) return 'hp-green';
    if (score >= 0.4) return 'hp-yellow';
    return 'hp-red';
  }

  function hpBar(score, size, hasData) {
    const pct = Math.max(0, Math.min(100, (score || 0) * 100));
    const cls = hpClass(score, hasData !== false);
    return '<div class="hp-track ' + size + ' ' + cls + '" role="progressbar" aria-valuenow="' + Math.round(pct) + '" aria-valuemin="0" aria-valuemax="100">' +
      '<div class="hp-fill" style="width:' + pct + '%"></div>' +
      '<div class="hp-ticks"></div>' +
      '</div>';
  }

  function fmtExpected(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone === true;
  }

  function installDismissed() {
    try { return localStorage.getItem(C.INSTALL_DISMISS_KEY) === '1'; } catch (e) { return false; }
  }

  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    // v57: a message right after an undo toast (same tap) keeps the undo; a later
    // one (e.g. «ברקוד לא תקין» a few seconds after «נוסף · בטל») used to be
    // swallowed silently: now it replaces the undo toast, like a snackbar
    if (ui.pendingUndo) {
      if (Date.now() - (ui.pendingUndo.at || 0) < 800) return;
      commitPendingUndo();
    }
    el.classList.remove('has-undo');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(function () { el.hidden = true; }, 1900);
  }

  function commitPendingUndo() {
    const p = ui.pendingUndo;
    if (!p) return;
    ui.pendingUndo = null;
    if (p.timer) clearTimeout(p.timer);
    const el = document.getElementById('toast');
    if (el) { el.hidden = true; el.classList.remove('has-undo'); el.textContent = ''; }
    if (typeof p.commit === 'function') {
      try { p.commit(); } catch (err) { /* ignore */ }
    }
  }

  function toastUndo(label, restore, commit) {
    commitPendingUndo();
    const el = document.getElementById('toast');
    if (!el) {
      if (typeof commit === 'function') commit();
      return;
    }
    clearTimeout(ui.toastTimer);
    el.classList.add('has-undo');
    el.innerHTML = esc(label || 'נמחק') + ' · <button type="button" class="toast-undo" data-action="toast-undo">בטל</button>';
    el.hidden = false;
    const pending = { restore: restore, commit: commit, timer: 0, at: Date.now() };
    pending.timer = setTimeout(function () { commitPendingUndo(); }, 5000);
    ui.pendingUndo = pending;
  }

  function undoLast() {
    const p = ui.pendingUndo;
    if (!p) return;
    ui.pendingUndo = null;
    if (p.timer) clearTimeout(p.timer);
    const el = document.getElementById('toast');
    if (el) { el.hidden = true; el.classList.remove('has-undo'); el.textContent = ''; }
    if (typeof p.restore === 'function') {
      try { p.restore(); } catch (err) { /* ignore */ }
    }
    toast('בוטל');
    haptic();
    render();
  }

  const FitHaptic = (function () {
    function isIOS() {
      const ua = (navigator.userAgent || '');
      return /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    }
    function pulse() {
      if (reducedMotion()) return;
      if (isIOS()) {
        const lab = document.getElementById('haptic-switch-label');
        if (lab && typeof lab.click === 'function') {
          try { lab.click(); } catch (err) { /* ignore */ }
          return;
        }
      }
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* ignore */ }
    }
    return { pulse: pulse, isIOS: isIOS };
  })();
  root.FitHaptic = FitHaptic;

  function openModal(type, props) {
    const already = !!(ui.modal);
    const gen = already && ui.modal.gen ? ui.modal.gen : (ui.modalGen = (ui.modalGen || 0) + 1);
    ui.modal = { type: type, props: props || {}, gen: gen };
    // one history entry per modal session so the system back closes it;
    // do not push again if a sheet is already open (avoids a stack of back targets)
    if (!already) {
      try { history.pushState({ fitModal: gen, tab: ui.tab }, ''); } catch (e) { /* ignore */ }
    }
    render();
  }

  function closeModal() {
    const typ = ui.modal && ui.modal.type;
    stopScan();
    ui.modal = null;
    render();
    if (typ === 'levelup' || typ === 'unlock') showNextCeleb();
    // drop the modal flag so a later (or iOS-spurious) popstate does not re-handle this entry
    try {
      if (history.state && history.state.fitModal) history.replaceState({ fitModal: 0, tab: ui.tab }, '');
    } catch (e) { /* ignore */ }
  }

  function bindSheetDrag(overlay) {
    const sheet = overlay && overlay.querySelector('.sheet');
    if (!sheet) return;
    const handle = sheet.querySelector('.sheet-handle') || sheet.querySelector('.sheet-head');
    let startY = 0;
    let startX = 0;
    let dragging = false;
    function fromControl(el) {
      return !!(el && el.closest && el.closest('input, textarea, select, button, a, label, [contenteditable="true"]'));
    }
    function onStart(ev) {
      // iOS: a downward jump of the touch coords when the keyboard opens used to
      // dismiss the sheet, which felt like jumping back to the previous screen.
      if (document.body.classList.contains('kb-open')) return;
      if (fromControl(ev.target)) return;
      const tch = ev.touches ? ev.touches[0] : ev;
      if (handle && !handle.contains(ev.target)) {
        const r = sheet.getBoundingClientRect();
        if (tch.clientY > r.top + 56) return;
      }
      startY = tch.clientY;
      startX = tch.clientX;
      dragging = true;
    }
    function onMove(ev) {
      if (!dragging) return;
      const tch = ev.touches ? ev.touches[0] : ev;
      const dy = tch.clientY - startY;
      if (dy > 0) sheet.style.transform = 'translateY(' + dy + 'px)';
    }
    function onEnd(ev) {
      if (!dragging) return;
      dragging = false;
      const tch = ev.changedTouches ? ev.changedTouches[0] : ev;
      const dy = tch.clientY - startY;
      const dx = tch.clientX - startX;
      sheet.style.transform = '';
      if (dy > 80 && dy > Math.abs(dx) * 1.2) closeModal();
    }
    sheet.addEventListener('touchstart', onStart, { passive: true });
    sheet.addEventListener('touchmove', onMove, { passive: true });
    sheet.addEventListener('touchend', onEnd);
  }

  function showChartTip(target, text) {
    document.querySelectorAll('.chart-tip').forEach(function (n) { n.remove(); });
    if (!text) return;
    const wrap = target.closest('.chart-wrap') || target.closest('section') || target.parentElement;
    if (!wrap) return;
    if (!wrap.style || getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.textContent = text;
    wrap.appendChild(tip);
    setTimeout(function () { tip.remove(); }, 2200);
  }


  /* ---------- screens ---------- */

  function demoBanner() {
    if (!Store.isDemoMode()) return '';
    return '<div class="banner demo-banner">' +
      '<p><strong>מצב דמו</strong> — הנתונים להדגמה בלבד. האמיתיים שלך לא הוחלפו.</p>' +
      '<button type="button" class="btn tiny" data-action="exit-demo">צא ממצב דמו</button>' +
      '</div>';
  }

  // v52: a signed-in (real) account never gets the demo-data invite
  function signedInNow() {
    const st = root.FitSync && FitSync.status ? FitSync.status() : null;
    return !!(st && (st.signedIn || st.maybeSignedIn));
  }

  function emptyDemoCta() {
    if (Store.isDemoMode() || signedInNow()) return '';
    const s = state();
    const has = (s.workouts && s.workouts.length) || (s.nutrition && s.nutrition.length) || (s.weights && s.weights.length);
    if (has) return '';
    return '<section class="card demo-cta"><p>רוצים לראות איך האפליקציה נראית עם היסטוריה, גרפים ושיאים? טענו נתוני דמו. אפשר לצאת בכל רגע — הנתונים האמיתיים יישארו כמו שהם.</p>' +
      '<button type="button" class="btn primary wide" data-action="enter-demo">טען נתוני דמו</button></section>';
  }

  function prTags(types) {
    const map = { weight: 'שיא משקל', e1rm: 'שיא 1RM', volume: 'שיא נפח', reps: 'שיא חזרות', time: 'שיא החזקה', hold: 'שיא החזקה' };
    return (types || []).map(function (tp) {
      return '<span class="pr-tag">' + (map[tp] || tp) + '</span>';
    }).join('');
  }

  function isMaxReps(ex) {
    return E.isMaxReps ? E.isMaxReps(ex) : !!(ex && ex.repsMode === 'max');
  }
  function isBwEx(ex, name) {
    return E.isBodyweightEx ? E.isBodyweightEx(ex, name) : !!(ex && ex.bodyweight);
  }
  function isStaticEx(ex, name) {
    return E.isStaticEx ? E.isStaticEx(ex, name) : !!(ex && ex.static);
  }
  function formatSecs(sec) {
    if (P.formatDurationHe) return P.formatDurationHe(sec);
    const n = Math.max(0, Math.round(Number(sec) || 0));
    if (n < 60) return n + ' שנ׳';
    const m = Math.floor(n / 60);
    const s = n % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function bwBadge(ex, name) {
    return isBwEx(ex, name) ? '<span class="bw-badge">משקל גוף</span>' : '';
  }
  function maxBadge(ex) {
    return isMaxReps(ex) ? '<span class="max-badge">MAX</span>' : '';
  }
  function staticBadge(ex, name) {
    return isStaticEx(ex, name) ? '<span class="static-badge">סטטי</span>' : '';
  }
  function repsTargetLabel(ex) {
    if (isStaticEx(ex)) {
      if (isMaxReps(ex)) return 'MAX · עד כשל';
      const a = Number(ex.secsMin || ex.targetSecs || 0);
      const b = Number(ex.secsMax || ex.targetSecs || a);
      if (!a && !b) return '—';
      if (!b || a === b) return formatSecs(a || b);
      return formatSecs(a) + '–' + formatSecs(b);
    }
    if (isMaxReps(ex)) return 'MAX · עד כשל';
    const a = ex.repsMin;
    const b = ex.repsMax;
    if (a == null && b == null) return '—';
    if (a === b) return String(a);
    return a + '–' + b;
  }
  function loadLabel(weight, bodyweight) {
    const w = Number(weight) || 0;
    if (bodyweight) return w > 0 ? ('משקל גוף +' + w + ' ק״ג') : 'משקל גוף';
    return w + ' ק״ג';
  }
  function setShort(s, ex) {
    const st = isStaticEx(ex, ex && ex.name) || (Number(s.secs) || 0) > 0;
    const bw = isBwEx(ex, ex && ex.name);
    const w = Number(s.weight) || 0;
    if (st) {
      const hold = formatSecs(s.secs || 0);
      if (bw) return w > 0 ? ('+' + w + ' · ' + hold) : hold;
      return w > 0 ? (w + ' ק״ג · ' + hold) : hold;
    }
    if (bw) return w > 0 ? ('+' + w + '×' + s.reps) : (s.reps + ' חזרות');
    return w + '×' + s.reps;
  }


  const THEME_KEY = (C && C.THEME_KEY) || 'hazi-fit-theme';
  const DAY_LABELS = (C && C.DAY_NAMES) || [];

  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  function haptic() {
    if (root.FitHaptic && root.FitHaptic.pulse) root.FitHaptic.pulse();
  }

  function getThemePref() {
    try { return localStorage.getItem(THEME_KEY) || 'system'; } catch (e) { return 'system'; }
  }

  function resolvedTheme(pref) {
    pref = pref || getThemePref();
    if (pref === 'light' || pref === 'dark') return pref;
    try { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (e) { return 'dark'; }
  }

  function applyTheme(pref) {
    pref = pref || getThemePref();
    try { localStorage.setItem(THEME_KEY, pref); } catch (e) { /* ignore */ }
    const resolved = resolvedTheme(pref);
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-pref', pref);
    const color = resolved === 'light' ? '#f6f1fa' : '#0c0714';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', color);
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', resolved);
    applyRecoveryTint();
  }

  const RECOVERY_THEME_COLOR = {
    dark: { green: '#0a100c', yellow: '#120e08', red: '#140a0a', none: '#0c0714' },
    light: { green: '#f3f8f4', yellow: '#faf6ee', red: '#faf3f0', none: '#f6f1fa' }
  };

  function applyRecoveryTint() {
    const rootEl = document.documentElement;
    if (!rootEl) return;
    var zone = null;
    try {
      const s = Store.getState && Store.getState();
      const on = !s || !s.settings || s.settings.recoveryTint !== false;
      if (on && E.metricSnapshot) {
        const snap = E.metricSnapshot(s, E.todayISO());
        zone = snap && snap.recoveryPct != null ? E.recoveryZone(snap.recoveryPct) : null;
      }
    } catch (err) {
      zone = null;
    }
    if (zone) rootEl.setAttribute('data-recovery', zone);
    else rootEl.removeAttribute('data-recovery');
    const resolved = resolvedTheme();
    const colors = RECOVERY_THEME_COLOR[resolved] || RECOVERY_THEME_COLOR.dark;
    const color = colors[zone || 'none'] || colors.none;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', color);
  }

  function iconGear() {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.4a3.6 3.6 0 1 1 0 7.2 3.6 3.6 0 0 1 0-7.2Z"/><path d="M19.2 13.1a7.6 7.6 0 0 0 .08-2.2l1.9-1.5-1.8-3.2-2.3.9a7.4 7.4 0 0 0-1.9-1.1L14.8 3h-5.6l-.4 3a7.4 7.4 0 0 0-1.9 1.1l-2.3-.9-1.8 3.2 1.9 1.5a7.6 7.6 0 0 0 .08 2.2l-1.9 1.5 1.8 3.2 2.3-.9a7.4 7.4 0 0 0 1.9 1.1l.4 3h5.6l.4-3a7.4 7.4 0 0 0 1.9-1.1l2.3.9 1.8-3.2-1.9-1.5Z"/></svg>';
  }

  function pageHead(titleHtml, actionsHtml, opts) {
    opts = opts || {};
    const gear = opts.noGear ? '' : '<button type="button" class="head-btn" data-action="tab" data-tab="settings" aria-label="הגדרות">' + iconGear() + '</button>';
    return '<header class="page-head">' + titleHtml + '<div class="actions">' + (actionsHtml || '') + gear + '</div></header>';
  }

  function emptyArt(kind) {
    const map = {
      workout: '<svg class="empty-art" viewBox="0 0 120 88" aria-hidden="true"><rect x="8" y="30" width="14" height="28" rx="4" fill="currentColor" opacity=".35"/><rect x="98" y="30" width="14" height="28" rx="4" fill="currentColor" opacity=".35"/><rect x="26" y="38" width="68" height="12" rx="6" fill="currentColor" opacity=".55"/></svg>',
      food: '<svg class="empty-art" viewBox="0 0 120 88" aria-hidden="true"><ellipse cx="60" cy="58" rx="34" ry="14" fill="currentColor" opacity=".2"/><path d="M30 58c0-20 13-36 30-36s30 16 30 36" fill="none" stroke="currentColor" stroke-width="4" opacity=".55"/></svg>',
      chart: '<svg class="empty-art" viewBox="0 0 120 88" aria-hidden="true"><path d="M20 68V28h12v40H20zm22 0V40h12v28H42zm22 0V20h12v48H64zm22 0V48h12v20H86z" fill="currentColor" opacity=".45"/></svg>'
    };
    return map[kind] || '';
  }

  function waterIcon(kind, cls) {
    const bottle = kind === 'bottle';
    if (bottle) {
      return '<svg class="water-ico ' + (cls || '') + '" viewBox="0 0 32 44" aria-hidden="true">' +
        '<rect class="water-cap" x="12" y="1.2" width="8" height="4.2" rx="1.2" />' +
        '<path class="water-body" d="M13.2 5.4h5.6v3.6c2.5 1.15 4 3.4 4 7.1v19.6A3.7 3.7 0 0 1 19.2 39.4h-6.4A3.7 3.7 0 0 1 9.2 35.7V16.1c0-3.7 1.5-5.95 4-7.1V5.4z"/>' +
        '<path class="water-fill" d="M12.6 18.5h6.8v16.4A2 2 0 0 1 17.5 37h-3a2 2 0 0 1-1.9-2.1V18.5z"/>' +
        '</svg>';
    }
    return '<svg class="water-ico ' + (cls || '') + '" viewBox="0 0 32 40" aria-hidden="true">' +
      '<path class="water-body" d="M7.2 5.2h17.6l-1.55 24.5A4.3 4.3 0 0 1 19 34.2h-6a4.3 4.3 0 0 1-4.25-4.5L7.2 5.2z"/>' +
      '<path class="water-rim" d="M6.2 5.2h19.6"/>' +
      '<path class="water-fill" d="M9.6 14.2h12.8l-1.05 14.4A2.4 2.4 0 0 1 19 31.1h-6a2.4 2.4 0 0 1-2.35-2.4L9.6 14.2z"/>' +
      '</svg>';
  }

  function vesselOf(s) {
    return E.waterVessel ? E.waterVessel(s || state()) : { kind: 'cup', ml: 250, label: 'כוס', labelPlural: 'כוסות', labelOne: 'כוס' };
  }

  function waterLabel(current, target, s) {
    const v = vesselOf(s);
    const prog = E.formatWaterProgress ? E.formatWaterProgress(current, target) : ((current || 0) + ' / ' + (target || 0) + ' מ״ל');
    const units = E.formatWaterUnits ? E.formatWaterUnits(current, v) : '';
    return { progress: prog, units: units, vessel: v };
  }

  function fmtMacros(t, compact) {
    if (!t) return '';
    const bits = [Math.round(t.protein) + ' ג׳ חלבון', Math.round(t.calories) + ' קק״ל'];
    if (t.hasCarbs) bits.push(Math.round(t.carbs) + ' פחמ׳');
    if (t.hasFat) bits.push(Math.round(t.fat) + ' שומן');
    return bits.join(compact ? ' · ' : ' · ');
  }

  // one short line: "53 חל׳ · 779 קק״ל · 85 פחמ׳ · 23 שומן"
  function mealMacroLine(t) {
    if (!t) return '';
    const r = Math.round;
    const bits = ['<b>' + r(t.protein) + '</b> חל׳', '<b>' + r(t.calories) + '</b> קק״ל'];
    if (t.hasCarbs) bits.push(r(t.carbs) + ' פחמ׳');
    if (t.hasFat) bits.push(r(t.fat) + ' שומן');
    return bits.join(' · ');
  }

  function daysChips(selected, action) {
    return '<div class="chips">' + DAY_LABELS.map(function (d) {
      const on = (selected || []).map(Number).indexOf(d.id) >= 0;
      return '<button type="button" class="chip' + (on ? ' active' : '') + '" data-action="' + action + '" data-day="' + d.id + '">' + esc(d.short) + '</button>';
    }).join('') + '</div>';
  }

  function activityRing(pct, color, label, value) {
    const r = 26;
    const c = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(1, pct || 0));
    const off = c * (1 - p);
    return '<div class="ring-item"><svg viewBox="0 0 72 72" aria-hidden="true">' +
      '<circle class="ring-track" cx="36" cy="36" r="' + r + '"/>' +
      '<circle class="ring-fill" cx="36" cy="36" r="' + r + '" stroke="' + color + '" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/>' +
      '</svg><div class="ring-val">' + value + '</div><div class="ring-label">' + esc(label) + '</div></div>';
  }

  function renderRecentPRs(s) {
    const index = E.exerciseIndex(s) || [];
    const prs = [];
    index.forEach(function (it) {
      const list = E.attachPRs(E.sessionsForExercise(s, it.name));
      const last = list.filter(function (x) { return x.isPR; }).pop();
      if (last) prs.push({ name: it.name, date: last.date, types: last.prTypes || last.types, weight: last.topWeight });
    });
    prs.sort(function (a, b) { return b.date.localeCompare(a.date); });
    const top = prs.slice(0, 4);
    if (!top.length) return '';
    return '<div class="section-title"><h2>שיאים אחרונים</h2></div><section class="card">' +
      top.map(function (p) {
        return '<div class="pr-row"><div><strong>' + esc(p.name) + '</strong><div class="kicker">' + esc(E.formatDay(p.date)) + '</div></div>' +
          '<div>' + ltr(String(p.weight)) + ' ק״ג ' + prTags(p.types) + '</div></div>';
      }).join('') + '</section>';
  }

  function floatXP(amount) {
    if (!amount || reducedMotion()) {
      if (amount) toast('+' + amount + ' XP');
      return;
    }
    const el = document.createElement('div');
    el.className = 'xp-float';
    el.textContent = '+' + amount + ' XP';
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 1200);
  }

  function burstConfetti(count) {
    if (reducedMotion()) return;
    const canvas = document.getElementById('fx-layer');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = window.innerWidth;
    const h = canvas.height = window.innerHeight;
    const colors = ['#d36bff', '#ff3dce', '#ffc46b', '#8ab4ff', '#f3eaff'];
    const parts = [];
    const n = Math.max(12, Math.min(80, Number(count) || 80));
    for (let i = 0; i < n; i++) {
      parts.push({
        x: w * 0.5 + (Math.random() - 0.5) * 80,
        y: h * 0.32,
        vx: (Math.random() - 0.5) * 9,
        vy: Math.random() * -8 - 2,
        g: 0.18 + Math.random() * 0.08,
        s: 4 + Math.random() * 5,
        c: colors[i % colors.length],
        a: 1,
        r: Math.random() * 6
      });
    }
    let frame = 0;
    function tick() {
      frame += 1;
      ctx.clearRect(0, 0, w, h);
      parts.forEach(function (p) {
        p.vy += p.g;
        p.x += p.vx;
        p.y += p.vy;
        p.a *= 0.985;
        ctx.globalAlpha = Math.max(0, p.a);
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x, p.y, p.s, p.s * 0.7);
      });
      ctx.globalAlpha = 1;
      if (frame < 90) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    }
    requestAnimationFrame(tick);
  }

  function snapshotXP() {
    const s = state();
    const xp = E.computeXP(s);
    const badges = E.computeAchievements(s, xp);
    ui.seenXP = {
      total: xp.level.total,
      level: xp.level.level,
      badges: badges.filter(function (b) { return b.unlocked; }).map(function (b) { return b.id; })
    };
  }

  function queueCeleb(type, props) {
    ui.celebQueue = ui.celebQueue || [];
    ui.celebQueue.push({ type: type, props: props || {} });
    const cur = ui.modal && ui.modal.type;
    if (cur !== 'levelup' && cur !== 'unlock') showNextCeleb();
  }

  function showNextCeleb() {
    if (!ui.celebQueue || !ui.celebQueue.length) return;
    const next = ui.celebQueue.shift();
    burstConfetti();
    haptic(30);
    openModal(next.type, next.props);
  }

  function maybeCelebrate() {
    /* XP celebrations are hidden; progress is shown on the metric rings. */
    snapshotXP();
  }

  function badgeArt(b) {
    const label = esc((b && b.icon) || '★');
    return '<svg class="badge-art" viewBox="0 0 96 96" aria-hidden="true">' +
      '<defs><linearGradient id="bgold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0b8ff"/><stop offset="1" stop-color="#d36bff"/></linearGradient></defs>' +
      '<circle cx="48" cy="48" r="44" fill="url(#bgold)" opacity=".25"/>' +
      '<circle cx="48" cy="48" r="32" fill="none" stroke="#d36bff" stroke-width="3"/>' +
      '<text x="48" y="58" text-anchor="middle" font-size="28">' + label + '</text></svg>';
  }

  function exercisesByMuscle() {
    const groups = {};
    (C.MUSCLES || []).forEach(function (m) { groups[m.id] = { id: m.id, label: m.label, items: [] }; });
    const other = { id: 'other', label: 'אחר', items: [] };
    Object.keys(C.EXERCISE_MUSCLES || {}).forEach(function (name) {
      const prim = ((C.EXERCISE_MUSCLES[name] || {}).primary || [])[0];
      if (prim && groups[prim]) groups[prim].items.push(name);
      else other.items.push(name);
    });
    (E.exerciseNames(state()) || []).forEach(function (n) {
      const known = Object.keys(C.EXERCISE_MUSCLES || {}).some(function (k) { return E.normName(k) === E.normName(n); });
      if (!known) other.items.push(n);
    });
    return Object.keys(groups).map(function (k) { return groups[k]; }).filter(function (g) { return g.items.length; }).concat(other.items.length ? [other] : []);
  }


  function homeDay() {
    const today = E.todayISO();
    var day = ui.homeDate || today;
    if (day > today) day = today;
    const min = E.addDays(today, -60);
    if (day < min) day = min;
    if (day === today) ui.homeDate = null;
    else ui.homeDate = day;
    return { today: today, day: day, isToday: day === today };
  }

  function scoreRing(opts) {
    const compact = !!opts.compact;
    const size = compact ? 78 : 108;
    const r = compact ? 28 : 42;
    const sw = compact ? 6.5 : 7.5;
    const c = 2 * Math.PI * r;
    const empty = !!opts.empty;
    const p = empty ? 0 : Math.max(0, Math.min(1, Number(opts.pct) || 0));
    const off = c * (1 - p);
    const color = opts.color || 'var(--accent)';
    const mid = size / 2;
    const action = opts.action ? (' data-action="' + esc(opts.action) + '"') : '';
    const kind = opts.kind ? (' data-kind="' + esc(opts.kind) + '"') : '';
    const valHtml = empty ? '—' : (opts.value || '');
    const btn = '<button type="button" class="score-ring"' + action + kind + ' aria-label="' + esc(opts.label || '') + (empty ? '' : (', ' + String(opts.value || '').replace(/<[^>]+>/g, ''))) + '">' +
      '<span class="score-dial">' +
      '<svg viewBox="0 0 ' + size + ' ' + size + '" aria-hidden="true">' +
      '<circle class="ring-track" cx="' + mid + '" cy="' + mid + '" r="' + r + '" stroke-width="' + sw + '"/>' +
      (empty ? '' : ('<circle class="ring-fill" cx="' + mid + '" cy="' + mid + '" r="' + r + '" stroke="' + color + '" stroke-width="' + sw + '" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/>')) +
      '</svg>' +
      '<span class="score-num' + (empty ? ' empty' : '') + '"' + (empty ? '' : (' style="color:' + color + '"')) + '>' + valHtml + '</span>' +
      '</span>' +
      '<span class="score-label">' + esc(opts.label || '') + (opts.chev === false ? '' : '<i class="chev" aria-hidden="true">›</i>') + '</span>' +
      '</button>';
    if (opts.kind && opts.info !== false) {
      return '<div class="score-ring-wrap">' + btn +
        '<button type="button" class="info-btn" data-action="metric-info" data-kind="' + esc(opts.kind) + '" aria-label="מה זה ' + esc(opts.label || '') + '">ⓘ</button></div>';
    }
    return btn;
  }

  function recoveryColor(zone) {
    if (E.RING_COLOR) {
      if (zone === 'green') return E.RING_COLOR.green;
      if (zone === 'yellow') return E.RING_COLOR.amber;
      if (zone === 'red') return E.RING_COLOR.red;
      return E.RING_COLOR.empty;
    }
    if (zone === 'green') return 'var(--ring-green, var(--whoop-green))';
    if (zone === 'yellow') return 'var(--ring-amber, var(--whoop-yellow))';
    if (zone === 'red') return 'var(--ring-red, var(--whoop-red))';
    return 'var(--ring-empty, var(--text-dim))';
  }

  function ringColorFor(kind, value, empty, opts) {
    if (empty) return (E.RING_COLOR && E.RING_COLOR.empty) || 'var(--ring-empty, var(--text-dim))';
    if (E.ringColor) return E.ringColor(kind, value, opts || {});
    return 'var(--ring-empty, var(--text-dim))';
  }

  function whoopSportLabel(name) {
    const map = {
      walking: 'הליכה', running: 'ריצה', cycling: 'רכיבה', weightlifting: 'משקולות',
      dance: 'ריקוד', swimming: 'שחייה', yoga: 'יוגה', hiking: 'טיול', activity: 'פעילות'
    };
    const key = String(name || '').toLowerCase();
    return map[key] || name || 'Whoop';
  }

  function fmtPct(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '';
    return Math.round(v) + '%';
  }

  function fmtStrain(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '';
    return String(Math.round(v * 10) / 10);
  }

  function fmtHrv(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '';
    return String(Math.round(v * 10) / 10);
  }

  function renderLoadRecLine(rec, applyAction, extra) {
    if (!rec || !rec.label) return '';
    extra = extra || '';
    return '<div class="load-rec">' +
      '<button type="button" class="load-rec-main"' +
      (applyAction ? (' data-action="' + applyAction + '" ' + extra) : ' disabled') + '>' +
      'המלצה: ' + esc(rec.label) + '</button>' +
      '<button type="button" class="load-rec-info" data-action="load-rec-info" data-reason="' + esc(rec.reason || '') + '" aria-label="הסבר ההמלצה">i</button>' +
      '</div>';
  }

  function trendChangeHtml(s) {
    if (s.change == null && s.changeAbs == null) return '<span class="trend-delta muted">—</span>';
    const up = (s.changeAbs != null ? s.changeAbs > 0 : s.change > 0);
    const down = (s.changeAbs != null ? s.changeAbs < 0 : s.change < 0);
    const good = s.upIsGood == null ? null : ((up && s.upIsGood) || (down && s.upIsGood === false));
    const cls = good == null ? 'neutral' : (good ? 'good' : 'bad');
    const arrow = up ? '↑' : (down ? '↓' : '→');
    let bit = arrow + ' ';
    if (s.changeAbs != null && s.unit === '%') bit += (s.changeAbs > 0 ? '+' : '') + (Math.round(s.changeAbs * 10) / 10) + '%';
    else if (s.change != null) bit += (s.change > 0 ? '+' : '') + Math.round(s.change * 100) + '%';
    else bit += (s.changeAbs > 0 ? '+' : '') + String(Math.round(s.changeAbs * 10) / 10);
    return '<span class="trend-delta ' + cls + '" dir="ltr">' + bit + '</span>';
  }

  function formatTrendValue(s) {
    if (s.current == null) return '—';
    const n = Number(s.current);
    if (s.unit === 'bpm' || s.unit === '%') return String(Math.round(n));
    if (s.unit === 'שע׳') return (E.formatHoursClock ? E.formatHoursClock(n) : (Math.round(n * 10) / 10));
    if (Math.abs(n) >= 100) return String(Math.round(n));
    return String(Math.round(n * 10) / 10);
  }

  function renderTrendCard(s) {
    if (!s || s.points < 3) {
      return '<section class="card trend-card sparse"><div class="trend-head"><h3>' + esc(s.title) + '</h3>' +
        '<p class="hp-legend">אין מספיק נתונים בטווח הזה</p></div></section>';
    }
    return '<section class="card trend-card">' +
      '<div class="trend-head"><div><h3>' + esc(s.title) + '</h3>' +
      '<p class="trend-now">' + esc(formatTrendValue(s)) + (s.unit && s.current != null ? (' <span class="unit">' + esc(s.unit) + '</span>') : '') +
      '</p></div>' + trendChangeHtml(s) + '</div>' +
      Charts.lineChart({
        labels: s.labels,
        values: s.values,
        color: s.upIsGood === false ? '#ff8a7a' : (s.id === 'weight' || s.id === 'calories' ? '#8ab4ff' : '#d36bff'),
        tighten: true,
        height: 140,
        aria: s.title
      }) +
      '<p class="hp-legend">ממוצע נע של 7 ימים' + (s.id === 'weeklyVolume' ? ' · סה״כ שבועי' : '') + '</p></section>';
  }

  function renderTrends(s) {
    if (!E.computeTrends) return '';
    const days = Number(ui.trendRange) || 90;
    const tr = E.computeTrends(s, days);
    const chips = [[30, '30 ימים'], [90, '90 ימים'], [365, 'שנה']].map(function (pair) {
      return '<button type="button" class="chip' + (days === pair[0] ? ' active' : '') + '" data-action="trend-range" data-days="' + pair[0] + '">' + pair[1] + '</button>';
    }).join('');
    const main = (tr.series || []).map(renderTrendCard).join('');
    const e1 = (tr.e1rm || []).map(renderTrendCard).join('');
    return '<section class="trends-block"><div class="section-title"><h2>מגמות</h2>' +
      '<button type="button" class="info-btn" data-action="metric-info" data-kind="trends" aria-label="מה זה מגמות">ⓘ</button></div>' +
      '<div class="chips trend-range">' + chips + '</div>' +
      main + (e1 ? '<p class="section-kicker">1RM משוער<button type="button" class="info-btn" data-action="metric-info" data-kind="e1rm" aria-label="מה זה 1RM משוער">ⓘ</button></p>' + e1 : '') +
      '</section>';
  }

  function renderDatePill(info) {
    const label = info.isToday ? 'היום' : E.formatDay(info.day);
    return '<div class="date-pill" role="group" aria-label="בחירת יום">' +
      '<button type="button" data-action="home-prev-day" aria-label="יום קודם">‹</button>' +
      '<button type="button" class="date-pill-label' + (info.isToday ? ' is-today' : '') + '" data-action="home-today">' + esc(label) + '</button>' +
      '<button type="button" data-action="home-next-day" aria-label="יום הבא"' + (info.isToday ? ' disabled' : '') + '>›</button>' +
      '</div>';
  }

  function weekWorkoutStats(s, iso) {
    const list = E.workoutsInWeek ? E.workoutsInWeek(s, iso) : (E.workoutsOn(s, iso) || []);
    const target = Number(s.settings.weeklyWorkoutTarget) || 4;
    const done = list.length;
    return { list: list, done: done, target: target, pct: target ? done / target : 0 };
  }

  function renderHomeDashboard(s, info, cons) {
    const snap = E.metricSnapshot ? E.metricSnapshot(s, info.day) : {};
    const st = window.FitSync ? FitSync.status() : { signedIn: false, whoop: {} };
    const whoopSt = st.whoop || {};
    const signedIn = !!(st.signedIn || st.maybeSignedIn);
    // Server-side truth only: «חבר Whoop» shows just when the server said the
    // link is gone (invalid_grant / no tokens), never while unknown.
    const wState = st.whoopState || (window.FitSync && FitSync.whoopConnState ? FitSync.whoopConnState(whoopSt) : 'unknown');
    const rec = snap.recoveryPct;
    const sleepP = snap.sleepPerformance;
    const strain = snap.strain;
    const zone = E.recoveryZone ? E.recoveryZone(rec) : null;
    // v51: no sleep score (manual/demo data, or Whoop still scoring) → show the hours
    const sleepHrs = snap.sleepHours != null && Number.isFinite(Number(snap.sleepHours)) ? Number(snap.sleepHours) : null;
    const hasSleep = sleepP != null || sleepHrs != null;
    const hasRec = rec != null;
    const hasStrain = strain != null;

    const pTarget = E.proteinTarget(s);
    const wTarget = E.waterTarget(s);
    const cTarget = E.calorieTarget(s);
    const nut = E.nutritionOn(s, info.day);
    const protein = nut ? Number(nut.protein) || 0 : 0;
    const calories = nut ? Number(nut.calories) || 0 : 0;
    const water = nut ? Number(nut.water) || 0 : 0;
    const nutPct = cTarget ? (calories / cTarget) : (pTarget ? protein / pTarget : 0);
    const nutVal = cTarget ? (Math.round(calories) + '') : (Math.round(protein) + '');
    const nutEmpty = cTarget ? !calories : !protein;
    const waterPct = wTarget ? water / wTarget : 0;
    const consPct = cons && cons.hasData ? cons.combined : 0;
    const week = weekWorkoutStats(s, info.day);

    const rings = '<p class="kicker home-below-kicker">התאוששות ושינה</p><div class="home-rings" aria-label="מדדי היום">' +
      scoreRing({
        compact: true, label: 'שינה', action: 'open-whoop-ring', kind: 'sleep',
        empty: !hasSleep, pct: sleepP != null ? Number(sleepP) / 100 : (sleepHrs != null ? Math.min(1, sleepHrs / 8) : 0),
        value: sleepP != null ? esc(fmtPct(sleepP)) : (sleepHrs != null ? esc(E.formatHoursClock ? E.formatHoursClock(sleepHrs) : String(Math.round(sleepHrs * 10) / 10)) : '—'),
        color: sleepP != null ? ringColorFor('sleep', sleepP, false) : ringColorFor('sleep', sleepHrs != null ? Math.min(100, sleepHrs / 8 * 100) : null, !hasSleep)
      }) +
      scoreRing({
        compact: true, label: 'התאוששות', action: 'open-whoop-ring', kind: 'recovery',
        empty: !hasRec, pct: hasRec ? Number(rec) / 100 : 0,
        value: hasRec ? esc(fmtPct(rec)) : '—',
        color: ringColorFor('recovery', rec, !hasRec)
      }) +
      scoreRing({
        compact: true, label: 'מאמץ', action: 'open-whoop-ring', kind: 'strain',
        empty: !hasStrain, pct: hasStrain ? Number(strain) / 21 : 0,
        value: hasStrain ? esc(fmtStrain(strain)) : '—',
        color: ringColorFor('strain', strain, !hasStrain)
      }) +
      scoreRing({
        compact: true, label: 'עקביות', action: 'open-fit-ring', kind: 'consistency',
        empty: !(cons && cons.hasData), pct: consPct,
        value: (cons && cons.hasData) ? esc(Math.round(cons.combined * 100) + '%') : '—',
        color: ringColorFor('consistency', consPct, !(cons && cons.hasData))
      }) +
      '</div>';

    var actions = '';
    if (!signedIn) {
      actions = '<div class="whoop-empty-actions"><button type="button" class="btn primary" data-action="tab" data-tab="settings">התחברות לחשבון</button></div>';
    } else if (wState === 'reconnect' || wState === 'disconnected') {
      actions = '<div class="whoop-empty-actions"><button type="button" class="btn primary" data-action="whoop-connect">' + (wState === 'reconnect' ? 'חיבור Whoop מחדש' : 'חבר Whoop') + '</button></div>';
    } else if (wState === 'connected' && !hasSleep && !hasRec && !hasStrain) {
      actions = '<div class="whoop-empty-actions"><button type="button" class="btn" data-action="whoop-refresh">משיכת נתונים</button></div>';
    }

    const insight = (E.homeInsight ? E.homeInsight(s, info.day) : { title: '', body: '', tone: 'empty' });
    const insightCard = '<section class="card insight-card tone-' + esc(insight.tone || 'empty') + '">' +
      '<h2>' + esc(insight.title) + '</h2>' +
      '<p>' + esc(insight.body) + '</p></section>';

    const hrv = snap.hrv;
    const rhr = snap.rhr;
    const sleepH = snap.sleepHours;
    const tile2 = (rhr != null)
      ? { kind: 'rhr', kicker: 'דופק מנוחה', val: String(Math.round(rhr)), unit: 'bpm', empty: false }
      : (sleepH != null
        ? { kind: 'sleep', kicker: 'משך שינה', val: E.formatHoursClock(sleepH), unit: 'שעות', empty: false }
        : { kind: 'sleep', kicker: 'משך שינה', val: '—', unit: '', empty: true });
    const tiles = '<div class="dash-tiles">' +
      '<div class="dash-tile-wrap"><button type="button" class="dash-tile" data-action="open-whoop-ring" data-kind="hrv">' +
      '<p class="kicker">HRV</p>' +
      '<div class="dash-tile-val' + (hrv == null ? ' empty' : '') + '">' + (hrv == null ? '—' : esc(fmtHrv(hrv))) + (hrv == null ? '' : ' <span>ms</span>') + '</div></button>' +
      '<button type="button" class="info-btn" data-action="metric-info" data-kind="hrv" aria-label="מה זה HRV">ⓘ</button></div>' +
      '<div class="dash-tile-wrap"><button type="button" class="dash-tile" data-action="open-whoop-ring" data-kind="' + tile2.kind + '">' +
      '<p class="kicker">' + esc(tile2.kicker) + '</p>' +
      '<div class="dash-tile-val' + (tile2.empty ? ' empty' : '') + '">' + esc(tile2.val) + (tile2.unit && !tile2.empty ? (' <span>' + esc(tile2.unit) + '</span>') : '') + '</div></button>' +
      '<button type="button" class="info-btn" data-action="metric-info" data-kind="' + esc(tile2.kind) + '" aria-label="מה זה ' + esc(tile2.kicker) + '">ⓘ</button></div>' +
      '</div>';

    return rings + actions + insightCard + tiles;
  }

  function metricRow(label, value) {
    if (value == null || value === '') return '';
    return '<div class="metric-row"><span class="label">' + esc(label) + '</span><span class="value">' + value + '</span></div>';
  }

  function formatWidgetNumber(kind, n, unit) {
    if (n == null || !Number.isFinite(Number(n))) return '—';
    const v = Number(n);
    const rounded = (kind === 'rhr' || kind === 'calories' || kind === 'workout' || kind === 'water')
      ? String(Math.round(v))
      : String(Math.round(v * 10) / 10);
    return rounded + (unit ? '\u00a0' + unit : '');
  }

  // "85.7 %" / "64 ms" in the RTL page flip to "% 85.7"; isolate them as LTR.
  // Hebrew units ("שע'", "גרם") read fine as they are.
  function widgetNumHtml(kind, n, unit, prefix) {
    const t = (prefix || '') + formatWidgetNumber(kind, n, unit);
    return unit && !/[\u0590-\u05FF]/.test(unit) ? '<span dir="ltr" class="num-ltr">' + esc(t) + '</span>' : esc(t);
  }

  function detailValueStyle(kind, stats, s) {
    if (!stats || stats.current == null) return '';
    var color = '';
    if (kind === 'recovery' || kind === 'strain') color = ringColorFor(kind, stats.current, false);
    else if (kind === 'sleep' || kind === 'sleepHours') color = ringColorFor(kind, stats.current, false, { unit: stats.unit });
    else if (kind === 'consistency') color = ringColorFor('consistency', stats.current, false, { unit: stats.unit || '%' });
    else if (kind === 'protein' || kind === 'nutrition') {
      const t = E.proteinTarget ? E.proteinTarget(s) : 0;
      if (t > 0) color = ringColorFor('protein', Number(stats.current) / t, false);
    } else if (kind === 'calories') {
      const t = E.calorieTarget ? E.calorieTarget(s) : 0;
      if (t > 0) color = ringColorFor('calories', Number(stats.current) / t, false);
    } else if (kind === 'water') {
      const t = E.waterTarget ? E.waterTarget(s) : 0;
      if (t > 0) color = ringColorFor('water', Number(stats.current) / t, false);
    } else if (kind === 'workout') {
      const t = Number(s && s.settings && s.settings.weeklyWorkoutTarget) || 0;
      if (t > 0) color = ringColorFor('workout', Number(stats.current) / t, false);
    }
    if (!color || color.indexOf('ring-empty') >= 0) return '';
    return ' style="color:' + color + '"';
  }

  function stockDeltaHtml(stats) {
    if (!stats || stats.delta == null) return '<span class="stock-delta muted">אין מספיק נתונים להשוואה</span>';
    const up = stats.delta > 0;
    const down = stats.delta < 0;
    const good = stats.upIsGood == null || stats.delta === 0 ? null : ((up && stats.upIsGood) || (down && stats.upIsGood === false));
    const cls = good == null ? 'neutral' : (good ? 'up' : 'down');
    const arrow = up ? '▲' : (down ? '▼' : '–');
    const num = widgetNumHtml(stats.kind, stats.delta, stats.unit, stats.delta > 0 ? '+' : '');
    return '<span class="stock-delta ' + cls + '">' + arrow + ' ' + num + ' מול ממוצע 7 הימים הקודמים</span>';
  }

  function renderMetricInfoSheet() {
    const props = (ui.modal && ui.modal.props) || {};
    const kind = props.kind || 'recovery';
    const info = E.metricInfo ? E.metricInfo(kind) : null;
    const title = (info && info.title) || 'מה זה אומר';
    const body = (info && info.body) || 'אין הסבר זמין למדד הזה.';
    const extra = props.reason ? ('<p class="hp-legend">' + esc(props.reason) + '</p>') : '';
    return '<div class="sheet" role="dialog" aria-label="' + esc(title) + '"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(title) + '</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<p class="metric-info-body">' + esc(body) + '</p>' + extra + '</div>';
  }

  function renderMetricDetailSheet(kind) {
    const props = (ui.modal && ui.modal.props) || {};
    kind = kind || props.kind || 'recovery';
    const s = state();
    const infoDay = props.date || homeDay().day;
    const range = Number(ui.widgetRange) || 30;
    const stats = E.widgetStats ? E.widgetStats(s, kind, range, E.parseISO(infoDay), infoDay) : { title: kind, current: null, values: [], labels: [] };
    const chips = [[7, '7 ימים'], [30, '30 ימים'], [90, '90 ימים']].map(function (pair) {
      return '<button type="button" class="chip' + (range === pair[0] ? ' active' : '') + '" data-action="widget-range" data-days="' + pair[0] + '">' + pair[1] + '</button>';
    }).join('');
    const peakLabel = stats.upIsGood === false ? 'הנמוך' : 'שיא';
    const avgLine = (stats.avg7 == null && stats.peak == null)
      ? ''
      : ('<p class="stock-stat">ממוצע 7 ימים ' + widgetNumHtml(kind, stats.avg7, stats.unit) +
        (stats.peak == null ? '' : (', ' + peakLabel + ' ' + widgetNumHtml(kind, stats.peak, stats.unit))) + '</p>');
    const info = E.metricInfo ? E.metricInfo(kind === 'sleepHours' ? 'sleep' : kind) : null;
    const rows = renderMetricRows(kind, s, infoDay);
    return '<div class="sheet stock-sheet" role="dialog" aria-label="' + esc(stats.title || 'מדד') + '"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(stats.title || 'מדד') +
      (info ? ' <button type="button" class="info-btn" data-action="metric-info" data-kind="' + esc(kind) + '" aria-label="מה זה ' + esc(stats.title || '') + '">ⓘ</button>' : '') +
      '</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<p class="kicker">' + esc(E.formatDayLong ? E.formatDayLong(infoDay) : infoDay) + '</p>' +
      '<div class="stock-hero"><div class="stock-value"' + detailValueStyle(kind, stats, s) + '>' + widgetNumHtml(kind, stats.current, stats.unit) + '</div>' +
      stockDeltaHtml(stats) + '</div>' +
      '<div class="chips widget-range">' + chips + '</div>' +
      '<div id="widget-chart"></div>' +
      avgLine +
      '<div class="metric-rows">' + rows + '</div></div>';
  }

  function renderMetricRows(kind, s, infoDay) {
    const snap = E.metricSnapshot ? E.metricSnapshot(s, infoDay) : {};
    const cons = E.computeConsistency(s, E.parseISO(infoDay));
    const nut = E.nutritionOn(s, infoDay);
    const pTarget = E.proteinTarget(s);
    const wTarget = E.waterTarget(s);
    const cTarget = E.calorieTarget(s);
    const protein = nut ? Number(nut.protein) || 0 : 0;
    const calories = nut ? Number(nut.calories) || 0 : 0;
    const water = nut ? Number(nut.water) || 0 : 0;
    const workouts = E.workoutsOn(s, infoDay) || [];
    var body = '';
    if (kind === 'sleep' || kind === 'sleepHours') {
      body += metricRow('ביצועי שינה', snap.sleepPerformance != null ? ltr(Math.round(snap.sleepPerformance) + '%') : '');
      body += metricRow('משך שינה', snap.sleepHours != null ? ltr((E.formatHoursClock ? E.formatHoursClock(snap.sleepHours) : snap.sleepHours) + ' שע׳') : '');
    } else if (kind === 'recovery') {
      const zone = E.recoveryZone ? E.recoveryZone(snap.recoveryPct) : null;
      const zoneLabel = zone === 'green' ? 'ירוק' : (zone === 'yellow' ? 'צהוב' : (zone === 'red' ? 'אדום' : ''));
      body += metricRow('התאוששות', snap.recoveryPct != null ? ltr(Math.round(snap.recoveryPct) + '%') : '');
      if (zoneLabel) body += metricRow('אזור', esc(zoneLabel));
    } else if (kind === 'strain') {
      body += metricRow('מאמץ', snap.strain != null ? ltr(fmtStrain(snap.strain) + ' / 21') : '');
    } else if (kind === 'hrv') {
      body += metricRow('HRV', snap.hrv != null ? ltr(fmtHrv(snap.hrv) + ' ms') : '');
    } else if (kind === 'rhr') {
      body += metricRow('דופק מנוחה', snap.rhr != null ? ltr(Math.round(snap.rhr) + ' bpm') : '');
    } else if (kind === 'consistency') {
      body += metricRow('מד עקביות', cons.hasData ? ltr(Math.round(cons.combined * 100) + '%') : '—');
      body += metricRow('אימונים ב־14 יום', ltr((cons.workoutsDone || 0) + ' / ' + (cons.expectedWorkouts || 0)));
      body += metricRow('ימים ביעד חלבון', ltr((cons.proteinHits || 0) + ' / ' + (cons.days || 0)));
      body += metricRow('רצף נוכחי', ltr(String(cons.streak || 0)));
    } else if (kind === 'nutrition' || kind === 'protein' || kind === 'calories') {
      body += metricRow('חלבון', ltr(Math.round(protein) + ' / ' + pTarget + ' גרם'));
      if (cTarget) body += metricRow('קלוריות', ltr(Math.round(calories) + ' / ' + cTarget + ' קק״ל'));
    } else if (kind === 'water') {
      const wl = waterLabel(water, wTarget, s);
      body += metricRow('כמות', ltr(wl.progress));
      if (wl.units) body += metricRow('יחידות', esc(wl.units));
    } else if (kind === 'workout') {
      const week = weekWorkoutStats(s, infoDay);
      body += metricRow('השבוע', ltr(week.done + ' / ' + week.target + ' אימונים'));
      if (!workouts.length) body += '<p class="hp-legend">עדיין לא תועד אימון ביום הזה.</p>';
      body += workouts.map(function (w) {
        return metricRow(typeLabel(w), esc((w.duration ? (w.duration + ' דק׳') : (w.source === 'whoop' ? whoopSportLabel(w.customType) : 'תועד'))));
      }).join('');
    }
    return body;
  }

  function paintWidgetChart() {
    const host = document.getElementById('widget-chart');
    if (!host || !Charts || !Charts.lineChart) return;
    const props = (ui.modal && ui.modal.props) || {};
    const kind = props.kind || 'recovery';
    const infoDay = props.date || homeDay().day;
    const range = Number(ui.widgetRange) || 30;
    const stats = E.widgetStats ? E.widgetStats(state(), kind, range, E.parseISO(infoDay), infoDay) : null;
    if (!stats) return;
    const color = kind === 'rhr' ? '#ff8a7a' : (kind === 'calories' || kind === 'strain' ? '#8ab4ff' : '#d36bff');
    host.innerHTML = Charts.lineChart({
      labels: stats.labels,
      values: stats.values,
      color: color,
      tighten: true,
      height: 160,
      aria: stats.title || kind
    });
  }

  function renderWhoopDetailSheet() {
    const props = (ui.modal && ui.modal.props) || {};
    return renderMetricDetailSheet(props.kind || 'recovery');
  }

  function renderFitDetailSheet() {
    const props = (ui.modal && ui.modal.props) || {};
    return renderMetricDetailSheet(props.kind || 'consistency');
  }

  function renderHome() {
    const s = state();
    const info = homeDay();
    const day = info.day;
    const cons = E.computeConsistency(s, E.parseISO(day));
    const pTarget = E.proteinTarget(s);
    const wTarget = E.waterTarget(s);
    const cTarget = E.calorieTarget(s);
    const nut = E.nutritionOn(s, day);
    const protein = nut ? Number(nut.protein) || 0 : 0;
    const calories = nut ? Number(nut.calories) || 0 : 0;
    const water = nut ? Number(nut.water) || 0 : 0;
    const workouts = E.workoutsOn(s, day);
    const lastW = Store.latestWeight();
    const weightToday = (s.weights || []).find(function (w) { return w.date === day; });

    let install = '';
    if (!isStandalone() && !installDismissed()) {
      install = '<div class="banner" id="install-banner">' +
        '<p>להוספה למסך הבית: באייפון לחצו על שיתוף ואז «הוסף למסך הבית». באנדרואיד — תפריט ואז «התקן אפליקציה».</p>' +
        '<button type="button" class="close" data-action="dismiss-install" aria-label="סגירה">×</button>' +
        '</div>';
    }

    const rows = [];
    if (false && !workouts.length) {
      rows.push('<div class="today-row"><div class="today-ico">🏋️</div><div>' +
        '<div class="label">אימון</div>' +
        '<div class="value muted">עדיין לא תועד אימון ביום הזה</div></div>' +
        '<button type="button" class="btn tiny primary" data-action="open-start">התחלה</button></div>');
    }
    if (protein < pTarget) {
      rows.push('<div class="today-row"><div class="today-ico">🥩</div><div>' +
        '<div class="label">חלבון</div>' +
        '<div class="value">' + ltr(protein + ' / ' + pTarget) + ' <span class="unit">גרם</span></div>' +
        '<div class="protein-mini"><i style="width:' + Math.min(100, pTarget ? protein / pTarget * 100 : 0) + '%"></i></div>' +
        '</div><div class="today-side">' +
        '<button type="button" class="btn tiny" data-action="bump-protein" data-date="' + day + '" data-delta="25">+25</button>' +
        '<button type="button" class="btn tiny" data-action="bump-protein" data-date="' + day + '" data-delta="50">+50</button>' +
        '</div></div>');
    }
    if (false && water < wTarget) {
      const wl = waterLabel(water, wTarget, s);
      rows.push('<div class="today-row"><div class="today-ico water-ico-wrap">' + waterIcon(vesselOf(s).kind) + '</div><div>' +
        '<div class="label">מים</div>' +
        '<div class="value">' + ltr(wl.progress) +
        ' <span class="unit">' + esc(wl.units) + '</span></div></div>' +
        '<div class="today-side"><button type="button" class="btn tiny" data-action="bump-water" data-date="' + day + '" data-delta="1">+1</button></div></div>');
    }
    if (false && cTarget && calories < cTarget) {
      rows.push('<div class="today-row"><div class="today-ico">🔥</div><div><div class="label">קלוריות</div>' +
        '<div class="value">' + ltr(calories + ' / ' + cTarget) + ' <span class="unit">קק״ל</span></div></div>' +
        '<button type="button" class="btn tiny" data-action="tab" data-tab="nutrition">תיעוד</button></div>');
    }
    const dayMenu = s.settings.menuOff ? null : (Store.getDayMenu(day) || (Store.autoApplyMenu ? Store.autoApplyMenu(day) : null));
    if (dayMenu && dayMenu.meals && dayMenu.meals.length) {
      const eaten = dayMenu.meals.filter(function (m) { return m.status === 'eaten' || m.status === 'replaced'; }).length;
      if (eaten < dayMenu.meals.length) {
        rows.push('<div class="today-row"><div class="today-ico">🍽️</div><div>' +
          '<div class="label">תפריט · ' + esc(dayMenu.menuName || '') + '</div>' +
          '<div class="value">' + eaten + ' מתוך ' + dayMenu.meals.length + ' ארוחות</div></div>' +
          '<button type="button" class="btn tiny" data-action="tab" data-tab="nutrition">פתיחה</button></div>');
      }
    }
    if (!weightToday) {
      rows.push('<div class="today-row"><div class="today-ico">⚖️</div><div>' +
        '<div class="label">משקל</div>' +
        '<div class="value' + (lastW ? '' : ' muted') + '">' +
        (lastW ? 'אחרון: ' + ltr(String(lastW.weight)) + ' ק״ג (' + esc(E.formatDay(lastW.date)) + ')' : 'טרם תועד') +
        '</div></div>' +
        '<button type="button" class="btn tiny" data-action="open-weight">+ משקל</button></div>');
    }

    const todayCard = rows.length
      ? ('<section class="card today-card"><h2>היום שלי</h2>' + rows.join('') + '</section>')
      : (info.isToday
        ? ''
        : '');

    const liveOpen = !!(root.FitLive && root.FitLive.getSession && root.FitLive.getSession());
    loadCardioSession();
    const cardioOpen = !!(ui.cardio && ui.cardio.activityId && (ui.cardio.running || Number(ui.cardio.elapsedMs) > 0 || Number(ui.cardio.durationMin) > 0));
    const primary = E.homePrimaryAction
      ? E.homePrimaryAction(s, new Date(), { liveOpen: liveOpen && info.isToday, cardioOpen: cardioOpen && info.isToday, date: day })
      : { label: 'התחל אימון', action: 'open-start' };
    const smartBtn = '<button type="button" class="btn primary home-smart" data-action="home-smart" data-do="' +
      esc(primary.action) + '" data-kind="' + esc(primary.kind || '') + '">' + esc(primary.label) + '</button>';

    const greet = E.personalGreeting
      ? E.personalGreeting(s, new Date())
      : { hello: (s.settings.displayName || '').trim() ? ('שלום, ' + s.settings.displayName.trim()) : 'שלום', line: '' };
    const hello = '<div class="home-hello"><h1 class="home-greet">' + esc(greet.hello) + '</h1>' +
      (greet.line ? '<p class="home-line">' + esc(greet.line) + '</p>' : '') +
      '</div>';

    // v68: layered home. Above the fold: today's nutrition + water vs target, workouts this
    // week and quick actions. Below (scroll): Whoop rings/insight and the avatar.
    return install + emptyDemoCta() +
      '<div class="home-top">' + hello + renderDatePill(info) +
      renderHomeToday(s, info, smartBtn) + '</div>' +
      renderMilestoneCard(s) +
      renderProfileCard(s) +
      todayCard +
      '<div class="home-below">' +
      renderHomeDashboard(s, info, cons) +
      (root.FitAvatar && root.FitAvatar.homeHero ? root.FitAvatar.homeHero(s, '<p class="kicker av-hero-kicker">הדמות שלי</p>') : '') +
      '</div>' +
      renderWeeklyCard(s);
  }

  function renderHomeToday(s, info, smartBtn) {
    const day = info.day;
    const T = E.nutritionTargets ? E.nutritionTargets(s) : { protein: E.proteinTarget(s), carbs: 0, fat: 0 };
    const cTarget = E.calorieTarget(s);
    const pTarget = E.proteinTarget(s);
    const wTarget = E.waterTarget(s);
    const nut = E.nutritionOn(s, day) || {};
    const cal = Math.round(Number(nut.calories) || 0);
    const pro = Math.round(Number(nut.protein) || 0);
    const carbs = Math.round(Number(nut.carbs) || 0);
    const fat = Math.round(Number(nut.fat) || 0);
    const water = Number(nut.water) || 0;
    const week = weekWorkoutStats(s, day);
    const pctW = function (v, t) { return t > 0 ? Math.max(0, Math.min(100, v / t * 100)) : 0; };
    const bar = function (cls, label, v, t, unit) {
      return '<div class="ht-bar ' + cls + '"><div class="ht-bar-head"><span>' + label + '</span><span class="ht-num">' + ltr(v + (t ? ' / ' + Math.round(t) : '')) + ' ' + unit + '</span></div>' +
        '<div class="ht-track"><i style="width:' + pctW(v, t).toFixed(1) + '%"></i></div></div>';
    };
    const wl = waterLabel(water, wTarget, s);
    const dots = [];
    for (let i = 0; i < Math.max(week.target, week.done); i++) dots.push('<i class="' + (i < week.done ? 'on' : '') + '"></i>');
    return '<section class="card home-today" aria-label="היום שלי">' +
      '<div class="ht-grid">' +
      '<button type="button" class="ht-tile ht-nut" data-action="tab" data-tab="nutrition">' +
      '<span class="kicker">תזונה</span>' +
      '<span class="ht-big">' + ltr(String(cal)) + '</span><span class="ht-unit">' + (cTarget ? 'מתוך ' + cTarget + ' ' : '') + 'קק״ל</span>' +
      '<span class="ht-track"><i style="width:' + pctW(cal, cTarget).toFixed(1) + '%"></i></span></button>' +
      '<div class="ht-tile ht-water"><span class="kicker">מים</span>' +
      '<span class="ht-big">' + (water < 1000 ? Math.round(water) + '<small> מ״ל</small>' : esc(E.formatLiters ? E.formatLiters(water) : String(Math.round(water / 100) / 10)) + '<small> ל׳</small>') + '</span>' +
      '<span class="ht-unit">מתוך ' + esc(E.formatLiters ? E.formatLiters(wTarget) : String(Math.round(wTarget / 100) / 10)) + ' ל׳</span>' +
      '<span class="ht-track"><i style="width:' + pctW(water, wTarget).toFixed(1) + '%"></i></span></div>' +
      '<button type="button" class="ht-tile ht-week" data-action="tab" data-tab="workouts">' +
      '<span class="kicker">אימונים</span>' +
      '<span class="ht-big">' + week.done + '</span><span class="ht-unit">מתוך ' + week.target + ' בשבוע</span>' +
      '<span class="ht-dots">' + dots.join('') + '</span></button>' +
      '</div>' +
      '<div class="ht-macros">' +
      bar('p', 'חלבון', pro, pTarget, 'ג׳') + bar('c', 'פחמימות', carbs, T.carbs, 'ג׳') + bar('f', 'שומן', fat, T.fat, 'ג׳') +
      '</div>' +
      '<div class="ht-actions">' + smartBtn +
      '<button type="button" class="btn ht-act" data-action="home-log-food">🍽️ תיעוד אוכל</button>' +
      '<button type="button" class="btn ht-act" data-action="bump-water" data-date="' + day + '" data-delta="1">💧 + ' + esc(vesselOf(s).label) + '</button>' +
      '</div></section>';
  }

  function renderMilestoneCard(s) {
    if (!E.detectMilestones) return '';
    const seen = (s.settings && s.settings.seenMilestones) || [];
    const list = E.detectMilestones(s, new Date(), seen);
    const m = list[0];
    if (!m) return '';
    if (ui.shownMilestone !== m.id) {
      ui.shownMilestone = m.id;
      try { setTimeout(function () { burstConfetti(36); }, 40); } catch (err) { /* ignore */ }
    }
    return '<section class="card milestone-card" aria-label="אבן דרך">' +
      '<button type="button" class="dismiss" data-action="dismiss-milestone" data-id="' + esc(m.id) + '" aria-label="סגירה">×</button>' +
      '<p class="kicker">אבן דרך</p>' +
      '<h2>' + esc(m.title || m.text) + '</h2></section>';
  }

  function renderTodayMetrics(m) {
    if (!m || !(m.hasAny || m.sleepHours != null || m.recoveryPct != null || m.strain != null || m.hrv != null || m.sleepPerformance != null)) {
      return '<div class="today-row"><div class="today-ico">❤️</div><div>' +
        '<div class="label">מדדים</div>' +
        '<div class="value muted">שינה, התאוששות, HRV — עדיין לא תועדו ביום הזה</div></div>' +
        '<button type="button" class="btn tiny" data-action="open-metrics">תיעוד</button></div>';
    }
    const bits = [];
    if (m.sleepPerformance != null) bits.push(Math.round(m.sleepPerformance) + '% שינה');
    else if (m.sleepHours != null) bits.push((E.formatHoursClock ? E.formatHoursClock(m.sleepHours) : m.sleepHours) + ' שע׳ שינה');
    if (m.recoveryPct != null) bits.push(Math.round(m.recoveryPct) + '% התאוששות');
    if (m.strain != null) bits.push('מאמץ ' + (Math.round(Number(m.strain) * 10) / 10));
    if (m.hrv != null) bits.push('HRV ' + (Math.round(Number(m.hrv) * 10) / 10));
    return '<div class="today-row"><div class="today-ico">❤️</div><div>' +
      '<div class="label">מדדים</div>' +
      '<div class="value">' + esc(bits.join(' · ') || 'תועד') + '</div></div>' +
      '<button type="button" class="btn tiny" data-action="open-metrics">עריכה</button></div>';
  }

  function renderBadge(b) {
    return '<button type="button" class="badge ' + (b.unlocked ? 'on' : '') + '" data-action="badge-info" data-id="' + b.id + '">' +
      '<span class="badge-ico" aria-hidden="true">' + b.icon + '</span>' +
      '<span class="badge-name">' + esc(b.title) + '</span></button>';
  }

  function workoutMoreMenu(id, label) {
    const open = ui.woMore === id;
    return '<div class="wo-more-wrap">' +
      '<button type="button" class="wo-more-btn" data-action="wo-more" data-id="' + esc(id) +
      '" aria-haspopup="true" aria-expanded="' + (open ? 'true' : 'false') +
      '" aria-label="עוד פעולות לאימון ' + esc(label || '') + '">⋯</button>' +
      (open ? '<button type="button" class="mc-more-backdrop" data-action="wo-more-close" aria-label="סגירה"></button>' +
        '<div class="wo-more-menu" role="menu">' +
        '<button type="button" class="mc-more-item danger" role="menuitem" data-action="wo-delete" data-id="' + esc(id) + '">מחיקה</button>' +
        '</div>' : '') +
      '</div>';
  }

  function renderWorkouts() {
    const s = state();
    const list = (E.activeWorkouts ? E.activeWorkouts(s) : (s.workouts || [])).slice().sort(function (a, b) {
      return b.date.localeCompare(a.date) || (b.id < a.id ? -1 : 1);
    });
    let body;
    if (!list.length) {
      body = '<div class="empty card"><span class="emoji">🏋️</span><p>אין אימונים עדיין. תעדו את האימון הראשון שלכם.</p>' +
        '<button type="button" class="btn primary" data-action="open-workout">אימון חדש</button>' +
        emptyDemoCta() + '</div>';
    } else {
      let lastDate = '';
      const parts = [];
      list.forEach(function (w) {
        if (w.date !== lastDate) {
          parts.push('<div class="list-date">' + esc(E.formatDayLong(w.date)) + '</div>');
          lastDate = w.date;
        }
        const named = (w.exercises || []).filter(function (e) { return e.name; });
        const names = named.map(function (e) { return e.name; });
        const sum = named.length
          ? (named.length === 1 ? 'תרגיל אחד' : named.length + ' תרגילים') +
            (names.length ? ' · ' + names.slice(0, 3).join(' · ') + (names.length > 3 ? ' …' : '') : '')
          : '';
        const meta = [];
        if (w.duration) meta.push(w.duration + ' דק׳');
        if (w.distanceKm) meta.push(w.distanceKm + ' ק״מ');
        if (w.avgHr) meta.push(w.avgHr + ' bpm');
        if (w.maxHr) meta.push('מקס׳ ' + w.maxHr);
        if (w.kcal) meta.push(w.kcal + ' קק״ל');
        if (w.strain) meta.push('Strain ' + w.strain);
        const whoopBadge = (w.source === 'whoop' || (w.fromWhoop && Object.keys(w.fromWhoop).length) || w.whoopId)
          ? '<span class="whoop-tag">מ-Whoop</span>' : '';
        parts.push(
          '<div class="list-item workout-card">' +
          '<div class="workout-card-row">' +
          '<button type="button" class="workout-main" data-action="edit-workout" data-id="' + esc(w.id) + '">' +
          '<div class="meta">' + esc(meta.join(' · ') || 'אימון') + whoopBadge + '</div>' +
          '<div class="title">' + esc(typeLabel(w)) + '</div>' +
          (w.notes ? '<div class="sub">' + esc(w.notes) + '</div>' : '') +
          '</button>' +
          workoutMoreMenu(w.id, typeLabel(w)) +
          '</div>' +
          (sum ? '<div class="wo-sum">' + esc(sum) + '</div>' : '') +
          '</div>'
        );
      });
      body = '<div class="list">' + parts.join('') + '</div>';
    }
    return pageHead('<h1>אימונים</h1>',
      '<button type="button" class="btn primary" data-action="open-start">אימון חי</button>' +
      '<button type="button" class="btn" data-action="open-workout">תיעוד ידני</button>') +
      renderTemplateList() + body;
  }

  // ---------- Quick food logging ----------
  function qlState() {
    if (!ui.quick) ui.quick = { text: '', items: [], code: '', barcode: false, search: null };
    return ui.quick;
  }

  function macroLine(t) {
    return Math.round(t.calories || 0) + ' קק״ל · ' + Math.round(t.protein || 0) + ' חל׳ · ' +
      Math.round(t.carbs || 0) + ' פחמ׳ · ' + Math.round(t.fat || 0) + ' שומן';
  }

  // Server timestamps are UTC ISO; show them in the phone's local time.
  function fmtSyncAt(iso) {
    const d = new Date(String(iso).replace(' ', 'T'));
    if (isNaN(d.getTime())) return String(iso).slice(0, 16);
    const hm = d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', hour12: false });
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return 'היום ' + hm;
    const y = new Date(today.getTime() - 86400000);
    if (d.toDateString() === y.toDateString()) return 'אתמול ' + hm;
    return d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }) + ' ' + hm;
  }

  // Second small line under a cookable food: the weight in the other state
  // ("אחרי בישול · לפני: ≈ 55 ג׳"). Works for old saved items too (dbId + grams).
  function cookAltHtml(f, qty) {
    const F = root.FitFood;
    if (!f || !f.dbId || !F || !F.cookAlt) return '';
    const alt = F.cookAlt(f.dbId, (Number(f.grams) || 0) * (Number(qty) || 1));
    return alt ? '<div class="cook-alt">' + esc(alt.text) + '</div>' : '';
  }

  // v54: search suggestions under the text box. Empty box → «נבחרו בעבר»
  // (one tap logs it). Typing one food → «נבחרו בעבר», then the built-in
  // table, then Open Food Facts on request (its search is rate limited, so
  // never as-you-type). A tap puts the food in the "understood" list.
  function qlSearchText(t) {
    t = String(t || '').trim();
    // one food name, not a sentence to parse («2 ביצים ופרוסת לחם»)
    return t.length >= 2 && t.length <= 40 && !/[,،;\n+\d]/.test(t) && t.split(/\s+/).length <= 4 ? t : '';
  }
  // v55: serving sizes for a product (label serving, whole pack, 100 g);
  // the grams box stays for any other amount
  function qlServingsHtml(it, i) {
    const F = root.FitFood;
    if (!F || !F.servingOptions || !(it.servingG || it.packG || /open food facts/i.test(it.source || ''))) return '';
    const opts = F.servingOptions(it);
    if (opts.length < 2) return '';
    const g = Math.round(Number(it.grams) || 0);
    return '<div class="ql-srv" role="group" aria-label="גודל מנה">' + opts.map(function (o) {
      return '<button type="button" class="chip ql-srv-chip' + (o.g === g ? ' active' : '') + '" data-action="ql-srv" data-i="' + i + '" data-g="' + o.g + '"' + (o.g === g ? ' aria-pressed="true"' : '') + '>' +
        esc(o.label) + (/ג׳$/.test(o.label) ? '' : ' · ' + o.g + ' ג׳') + '</button>';
    }).join('') + '</div>';
  }
  function libEditBtn(it, name) {
    if (!it) return '';
    let row = null;
    if (it.id && Store.getFood) row = Store.getFood(it.id);
    if (!row && Store.findLibrary) row = Store.findLibrary(it);
    if (!row) return '';
    return '<button type="button" class="icon-btn ql-lib-edit" data-action="edit-food" data-id="' + esc(row.id) + '" aria-label="עריכת ' + esc(name || row.name) + '">✎</button>';
  }
  function savedMealsHtml(date) {
    const list = Store.listSavedMeals ? Store.listSavedMeals() : [];
    if (!list.length) return '';
    const manage = !!ui.smManage;
    return '<div class="field ql-saved"><span class="kicker">ארוחות קבועות · לחיצה מוסיפה הכול' +
      ' <button type="button" class="linkish sm-manage" data-action="sm-manage">' + (manage ? 'סיום' : 'ניהול') + '</button></span><div class="food-chips">' +
      list.map(function (m) {
        const kc = m.items.reduce(function (a, it) { return a + (Number(it.calories) || 0); }, 0);
        return '<span class="food-chip-wrap">' +
          '<button type="button" class="chip food-chip sm-chip" data-action="sm-log" data-id="' + esc(m.id) + '" data-date="' + date + '">⭐ ' + esc(m.name) + ' <span>' + Math.round(kc) + '</span></button>' +
          (manage ? '<button type="button" class="icon-btn sm-del" data-action="sm-del" data-id="' + esc(m.id) + '" aria-label="מחיקת ' + esc(m.name) + '">×</button>' : '') + '</span>';
      }).join('') + '</div></div>';
  }
  function qlSuggestHtml(q, date) {
    const F = root.FitFood;
    const items = q.items || [];
    const t = qlSearchText(q.text);
    ui.qlSugg = [];
    const push = function (src, item) { ui.qlSugg.push({ src: src, item: item }); return ui.qlSugg.length - 1; };
    if (!String(q.text || '').trim()) {
      if (items.length) return '';
      const saved = savedMealsHtml(date);
      const picks = Store.pastPicks ? Store.pastPicks('', 8) : [];
      if (!picks.length) return saved;
      return saved + '<div class="field ql-past"><span class="kicker">נבחרו בעבר · לחיצה מוסיפה ליומן</span><div class="food-chips">' +
        picks.map(function (pk) {
          const k = push(pk.kind, pk.item);
          return '<span class="food-chip-wrap">' +
            '<button type="button" class="chip food-chip" data-action="ql-past-log" data-k="' + k + '" data-date="' + date + '">' +
            esc(pk.name) + ' <span>' + Math.round(pk.item.calories || 0) + '</span></button>' +
            libEditBtn(pk.kind === 'lib' ? { id: pk.id } : pk.item, pk.name) + '</span>';
        }).join('') + '</div></div>';
    }
    if (!t) return '';
    const row = function (k, title, sub, badge) {
      return '<button type="button" class="list-item ql-sugg-item" data-action="ql-sugg-pick" data-k="' + k + '">' +
        '<div class="title">' + esc(title) + (badge ? ' <span class="badge-mini">' + esc(badge) + '</span>' : '') + '</div><div class="sub">' + esc(sub) + '</div></button>';
    };
    const mine = Store.pastPicks ? Store.pastPicks(t, 4) : [];
    const mineNames = {};
    mine.forEach(function (pk) { mineNames[String(pk.item.dbId || '') + '|' + pk.name] = 1; });
    const local = F && F.searchLocal ? F.searchLocal(t, 4).filter(function (it) { return !mine.some(function (pk) { return pk.item.dbId && pk.item.dbId === it.dbId; }); }) : [];
    let html = '';
    if (mine.length) {
      html += '<p class="ql-sec">נבחרו בעבר</p><div class="list">' + mine.map(function (pk) {
        return '<div class="ql-sugg-row">' + row(push(pk.kind, pk.item), pk.name, (pk.item.grams ? pk.item.grams + ' ג׳ · ' : '') + macroLine(pk.item), pk.uses > 1 ? pk.uses + ' פעמים' : '') +
          libEditBtn(pk.kind === 'lib' ? { id: pk.id } : pk.item, pk.name) + '</div>';
      }).join('') + '</div>';
    }
    if (local.length) {
      html += '<p class="ql-sec">מהמאגר המובנה</p><div class="list">' + local.map(function (it) {
        return row(push('db', it), it.label, macroLine(it), '');
      }).join('') + '</div>';
    }
    const off = q.off && q.off.q === t ? q.off : null;
    if (off && off.loading) html += '<p class="kicker ql-off-wait"><span class="spin" aria-hidden="true"></span> מחפש ב-Open Food Facts…</p>';
    else if (off && off.error) html += '<p class="kicker">' + esc(off.error) + '</p><button type="button" class="btn tiny" data-action="ql-off" data-q="' + esc(t) + '">נסה שוב</button>';
    else if (off && off.results) {
      html += '<p class="ql-sec">Open Food Facts</p>' + (off.results.length ? '<div class="list">' + off.results.map(function (it) {
        return row(push('off', it), it.name, it.grams + ' ג׳ · ' + macroLine(it), '');
      }).join('') + '</div>' : '<p class="kicker">לא נמצא ב-Open Food Facts. אפשר לסרוק את הברקוד או להוסיף מהתווית.</p>' +
        '<button type="button" class="btn tiny" data-action="prod-new" data-name="' + esc(t) + '">הוספת מוצר מהתווית</button>') +
        '<p class="hp-legend off-attr">נתונים: Open Food Facts</p>';
    } else {
      html += '<button type="button" class="btn tiny ql-off-btn" data-action="ql-off" data-q="' + esc(t) + '">חיפוש «' + esc(t) + '» ב-Open Food Facts</button>';
    }
    return '<div class="ql-sugg">' + html + '</div>';
  }
  function refreshQlSugg() {
    const el = document.getElementById('ql-sugg');
    if (el) el.innerHTML = qlSuggestHtml(qlState(), el.dataset.date || ui.nutritionDate || E.todayISO());
  }

  function renderQuickLog(date) {
    const q = qlState();
    const F = root.FitFood;
    const items = q.items || [];
    const rows = items.map(function (it, i) {
      if (it.unmatched) {
        const sr = q.search && q.search.i === i ? q.search : null;
        let res = '';
        if (sr && sr.loading) res = '<p class="kicker">מחפש…</p>';
        else if (sr && sr.error) res = '<p class="kicker">' + esc(sr.error) + '</p>';
        else if (sr && sr.results) {
          res = sr.results.length ? '<div class="list">' + sr.results.map(function (r, ri) {
            return '<button type="button" class="list-item" data-action="ql-pick" data-i="' + i + '" data-r="' + ri + '">' +
              '<div class="title">' + esc(r.name) + '</div><div class="sub">' + esc(r.grams + ' ג׳ · ' + macroLine(r)) + '</div></button>';
          }).join('') + '</div>' : '<p class="kicker">לא נמצא במאגר המוצרים. אפשר לנסח אחרת.</p>';
        }
        return '<div class="ql-item miss"><div class="ql-name">לא זיהיתי: «' + esc(it.query || it.text) + '»</div>' +
          '<div class="ql-ctl"><button type="button" class="btn tiny" data-action="ql-search" data-i="' + i + '">חיפוש במאגר המוצרים</button>' +
          '<button type="button" class="icon-btn" data-action="ql-del" data-i="' + i + '" aria-label="הסרה">×</button></div>' + res + '</div>';
      }
      return '<div class="ql-item"><div class="ql-name">' + esc(it.label || it.name) + cookAltHtml(it) + '</div>' +
        '<div class="ql-macros">' + esc(macroLine(it)) + '</div>' +
        '<div class="ql-ctl"><button type="button" class="btn tiny ql-step" data-action="ql-step" data-i="' + i + '" data-d="-1" aria-label="פחות">−</button>' +
        '<label class="ql-grams"><input type="number" min="1" step="5" inputmode="numeric" data-ql-grams="' + i + '" value="' + (it.grams || '') + '" aria-label="גרמים" /> ג׳</label>' +
        '<button type="button" class="btn tiny ql-step" data-action="ql-step" data-i="' + i + '" data-d="1" aria-label="יותר">+</button>' +
        '<button type="button" class="icon-btn" data-action="ql-del" data-i="' + i + '" aria-label="הסרה">×</button></div>' + qlServingsHtml(it, i) + '</div>';
    }).join('');
    const ok = items.filter(function (it) { return !it.unmatched; });
    const tot = F ? F.totals(ok) : { calories: 0, protein: 0, carbs: 0, fat: 0 };
    return '<section class="card quick-log">' +
      '<div class="section-title ql-head" style="margin-top:0"><h2>מה אכלת?</h2><div class="ql-head-btns">' +
      '<button type="button" class="linkish" data-action="edit-food" data-id="">+ מאכל משלי</button>' +
      '<button type="button" class="linkish" data-action="ql-barcode">' + (q.barcode ? 'סגירה' : 'הקלדת ברקוד') + '</button>' +
      '<button type="button" class="btn tiny ql-scan" data-action="scan-open" data-target="ql">סריקת ברקוד</button></div></div>' +
      '<textarea id="ql-text" rows="2" placeholder="למשל: 2 ביצים ופרוסת לחם מלא, קוטג׳">' + esc(q.text || '') + '</textarea>' +
      '<div id="ql-sugg" data-date="' + date + '">' + qlSuggestHtml(q, date) + '</div>' +
      (q.barcode ? '<div class="reps-editor ql-barcode"><input type="text" id="ql-code" inputmode="numeric" placeholder="מספר הברקוד שעל האריזה" value="' + esc(q.code || '') + '" />' +
        '<button type="button" class="btn tiny" data-action="ql-code-go">חיפוש</button></div>' : '') +
      '<div class="live-actions"><button type="button" class="btn primary" data-action="ql-parse"' + (q.busy ? ' disabled' : '') + '>' + (q.busy ? 'מחשב…' : 'חישוב') + '</button>' +
      (items.length ? '<button type="button" class="btn" data-action="ql-clear">ניקוי</button>' : '') + '</div>' +
      (rows ? '<p class="ql-understood">' + (ok.length ? 'זה מה שהבנתי · אפשר לתקן גרמים לפני שמוסיפים' : 'לא הבנתי את זה עדיין') + '</p><div class="ql-list">' + rows + '</div>' : '') +
      (ok.length ? '<p class="ql-total">סה״כ: ' + esc(macroLine(tot)) + '</p>' +
        '<button type="button" class="btn primary wide" data-action="ql-add" data-date="' + date + '">הוספה ליומן</button>' +
        '<button type="button" class="linkish sm-save-ql" data-action="sm-save" data-src="ql">⭐ שמירה כארוחה קבועה</button>' : '') +
      '<p class="hp-legend">ערכים: USDA FoodData Central, תוויות יצרן ו-Open Food Facts.</p>' +
      '</section>';
  }

  function renderFoodLogList(date) {
    const rows = Store.listFoodLog ? Store.listFoodLog(date) : [];
    const adj = Store.nutritionAdjust ? Store.nutritionAdjust(date) : null;
    let copyBtn = '';
    if (!rows.length) {
      const prev = E.addDays(date, -1);
      const n = Store.listFoodLog ? Store.listFoodLog(prev).length : 0;
      copyBtn = n ? '<div class="copy-prev"><button type="button" class="btn tiny" data-action="copy-yesterday" data-date="' + date + '">↺ העתק מאתמול · ' + n + ' פריטים</button></div>' : '';
      if (!adj) return copyBtn;
    }
    const tot = root.FitFood ? root.FitFood.totals(rows) : null;
    // v56: amounts typed by hand (or from before the food log) are shown as
    // their own line, so the day total always adds up and can be cleared
    const sign = function (v, unit) { v = Math.round(Number(v) * 10) / 10; return (v > 0 ? '+' : '−') + Math.abs(v) + unit; };
    const adjHtml = adj ? '<div class="ql-item nut-adj"><div class="ql-name">הוזן ידנית</div>' +
      '<div class="ql-macros">' + esc([adj.calories ? sign(adj.calories, ' קק״ל') : '', adj.protein ? sign(adj.protein, ' חל׳') : '', adj.carbs ? sign(adj.carbs, ' פחמ׳') : '', adj.fat ? sign(adj.fat, ' שומן') : ''].filter(Boolean).join(' · ')) + '</div>' +
      '<div class="ql-ctl"><button type="button" class="linkish" data-action="nut-adj-clear" data-date="' + date + '">איפוס</button></div></div>' : '';
    return copyBtn + '<section class="card"><div class="section-title" style="margin-top:0"><h2>נרשם ' + (date === E.todayISO() ? 'היום' : 'ביום הזה') + '</h2>' +
      (tot ? '<span class="kicker">' + esc(Math.round(tot.calories) + ' קק״ל · ' + Math.round(tot.protein) + ' חל׳') + '</span>' : '') + '</div>' +
      (rows.length ? '<button type="button" class="linkish sm-save-log" data-action="sm-save" data-src="log" data-date="' + date + '">⭐ שמירה כארוחה קבועה</button>' : '') +
      rows.map(function (r) {
        // v52: the grams of a logged food can be fixed in place
        const g = Number(r.grams) || 0;
        return '<div class="ql-item"><div class="ql-name">' + esc(r.label || r.name) + cookAltHtml(r) + '</div>' +
          '<div class="ql-macros">' + esc(macroLine(r)) + '</div>' +
          '<div class="ql-ctl">' + (g > 0 ? '<label class="ql-grams"><input type="number" min="1" step="5" inputmode="numeric" data-log-grams="' + esc(r.id) + '" value="' + g + '" aria-label="גרמים" /> ג׳</label>' : '') +
          // v55: no «לספרייה» for what is already there (auto-saved, scanned…)
          libEditBtn(r, r.label || r.name) +
          (Store.findLibrary && Store.findLibrary(r) ? '' : '<button type="button" class="linkish" data-action="ql-fav" data-id="' + esc(r.id) + '">⭐ לספרייה</button>') +
          '<button type="button" class="icon-btn" data-action="ql-remove" data-id="' + esc(r.id) + '" aria-label="מחיקה">×</button></div></div>';
      }).join('') + adjHtml + '</section>';
  }

  // ---------- Menu chat (v48): the one AI flow for the menu ----------
  function MCx() { return root.FitMenuChat || null; }
  function memoryPrefs() { return MCx() ? MCx().prefs(state()) : {}; }

  // «מה אני יודע עליך» (v49): one free-text field, like a system prompt.
  // Collapsed by default; the model adds/removes lines from the chat.
  function MemX() { return ui.planChat && root.FitWorkoutChat ? root.FitWorkoutChat : MCx(); }
  function renderMemoryCard() {
    const M = MemX();
    if (!M) return '';
    const wk = !!ui.planChat;
    const text = M.memoryText(state());
    const list = M.memory(state());
    const open = !!ui.memOpen;
    const draft = ui.memDraft != null ? ui.memDraft : text;
    const dirty = ui.memDraft != null && ui.memDraft !== text;
    let body = '';
    if (open) {
      body = '<textarea id="mem-text" class="mem-text" rows="8" maxlength="' + (M.MEM_MAX || 3000) + '" dir="auto" ' +
        'placeholder="' + esc(wk ? 'למשל:\nכאב בכתף ימין, בלי לחיצת כתפיים מעל הראש\nמתאמן 4 פעמים בשבוע, 60 דקות\nיש לי חדר כושר בבניין, בלי מכונות כבלים\nמעדיף סופרסטים כשאין זמן' : 'למשל:\nלא אוכל טונה\nאין לי זמן לבשל בבוקר\nמתאמן ב-18:00, ארוחה גדולה אחרי האימון') + '">' + esc(draft) + '</textarea>' +
        '<div class="mem-row"><span class="mem-state">' + (dirty ? 'לא נשמר' : 'נשמר') + '</span>' +
        '<button type="button" class="btn primary sm" data-action="mem-save">שמירה</button>' +
        '<button type="button" class="linkish" data-action="mem-cancel">ביטול</button></div>' +
        '<ul class="mem-help"><li>' + (wk ? 'שורה לכל דבר: פציעות, ציוד, ימים וזמן, מה אוהב ומה לא.' : 'שורה לכל דבר: מה לא אוכל, מה אוהב, הרגלים ושעות.') + '</li>' +
        '<li>נשלח ל-AI עם כל הודעה, כמו שהוא.</li>' +
        '<li>' + (wk ? 'גם מה שתכתוב בצ׳אט («כואב לי הכתף») יתווסף לכאן.' : 'גם מה שתכתוב בצ׳אט («אני לא אוכל טונה») יתווסף לכאן.') + '</li>' +
        '<li>בלי שם, טלפון או פרטים מזהים.</li></ul>';
    }
    const sum = list.length ? list.slice(0, 3).join(' · ') + (list.length > 3 ? ' …' : '') : 'עוד ריק · לחץ כדי לכתוב מה חשוב לך באימונים'.replace('באימונים', wk ? 'באימונים' : 'באוכל');
    return '<section class="card mem-card' + (open ? ' open' : '') + (dirty ? ' dirty' : '') + '"><button type="button" class="mem-head" data-action="mem-toggle" aria-expanded="' + open + '">' +
      '<span class="mem-title"><strong>מה אני יודע עליך</strong> <span class="mem-count">' + list.length + '</span>' +
      (open ? '' : '<span class="mem-sum">' + esc(sum) + '</span>') + '</span><span class="chev" aria-hidden="true">‹</span></button>' + body + '</section>';
  }
  function saveMemoryDraft(quiet) {
    const M = MemX();
    if (!M || ui.memDraft == null) return false;
    const el = document.getElementById('mem-text');
    const v = el ? el.value : ui.memDraft;
    const changed = v !== M.memoryText(state());
    ui.memDraft = null;
    if (changed) M.setMemoryText(v);
    if (changed && !quiet) toast('נשמר');
    return changed;
  }

  // leaving the memory editor: no pending save, no focus, chat back
  function leaveMemoryText() {
    clearTimeout(ui.memSaveT);
    ui.memSaveT = null;
    const ae = document.activeElement;
    if (ae && ae.id === 'mem-text' && ae.blur) { ui.memDraft = ae.value; ae.blur(); }
    document.body.classList.remove('mem-editing');
  }
  function saveMemoryInPlace() {
    ui.memSaveT = null;
    if (ui.memDraft == null) return;
    ui.memQuiet = true;
    try { saveMemoryDraft(); } finally { ui.memQuiet = false; }
    const card = document.querySelector('.mem-card');
    if (card) {
      card.classList.remove('dirty');
      const st = card.querySelector('.mem-state');
      if (st) st.textContent = 'נשמר';
      const cnt = card.querySelector('.mem-count');
      if (cnt && MemX()) cnt.textContent = String(MemX().memory(state()).length);
    }
    syncMemEditing();
  }
  // body.mem-editing (chat sheet hidden) only while the textarea has focus
  function syncMemEditing() {
    const ae = document.activeElement;
    document.body.classList.toggle('mem-editing', !!(ae && ae.id === 'mem-text' && document.getElementById('mem-text') === ae));
  }

  function chatMsgHtml(m, isLast) {
    const M = MCx();
    if (m.role === 'user') return '<div class="mc-msg user">' + esc(m.text) + '</div>';
    if (m.error) {
      // v52: one clear line, no "the AI failed. The AI is unavailable." echo
      const why = String(m.text || '');
      const generic = !why || /AI לא זמין|לא הצליח|ממשיכים בלי/.test(why);
      return '<div class="mc-msg model err"><p>לא הצלחתי לענות כרגע.' + (generic ? '' : ' <span class="muted">' + esc(why) + '</span>') + '</p>' +
        (isLast ? '<div class="mc-row"><button type="button" class="btn primary sm" data-action="mc-retry" data-id="' + esc(m.id) + '">נסה שוב</button>' +
          (M.currentMeals() ? '' : '<button type="button" class="btn sm" data-action="mc-basic">תפריט בסיסי בלי AI</button>') + '</div>' : '') + '</div>';
    }
    let extra = '';
    // v53: «ביטול» only on what the latest reply changed; older replies keep
    // the description (the header «ביטול הכל» still reverts the whole chat)
    const canUndo = !M.latestModelId || M.latestModelId() === m.id;
    if (m.swapped && m.swapped.length) {
      extra += '<div class="mc-note mc-named">' + m.swapped.map(function (x) {
        return 'שמתי ' + esc(x.to) + ' כמו שביקשת (במקום ' + esc(x.from) + ').';
      }).join('<br>') + '</div>';
    }
    if (m.missing && m.missing.length) {
      extra += '<div class="mc-note mc-missing">' + m.missing.map(function (x) {
        return 'לא מצאתי במאגר את «' + esc(x.phrase) + '»' + (x.used && x.base ? ', אז שמתי ' + esc(x.base) + ' במקום.' : '.');
      }).join('<br>') + ' <button type="button" class="linkish" data-action="mc-add-product" data-id="' + esc(m.id) + '">הוספת המוצר</button></div>';
    }
    const ch = m.change ? M.change(m.change) : null;
    if (ch) {
      // v52: what changed, slot by slot: «ערב: X ← Y · ביטול»
      const lines = M.changeLines ? M.changeLines(ch) : [];
      if (ch.before && lines.length && !canUndo) {
        // menu-declutter: older replies keep one quiet line, no list
        extra += '<div class="mc-note muted">' + (ch.undone ? 'בוטל · ' : 'שונו: ') + esc(lines.map(function (l) { return l.name; }).join(', ')) + '</div>';
      } else if (ch.before && lines.length) {
        extra += '<div class="mc-note mc-changes">' + lines.map(function (l) {
          const what = l.removed ? 'הוסרה (' + esc(l.from) + ')' : (!l.from ? 'נוספה: ' + esc(l.to)
            : (l.from === l.to ? esc(l.to) + ' · כמויות עודכנו' : esc(l.from) + ' ← ' + esc(l.to)));
          return '<div class="mc-change' + (l.undone ? ' undone' : '') + '"><span><b>' + esc(l.name) + ':</b> ' + what + '</span>' +
            (l.undone ? '<span class="muted">בוטל</span>' : (canUndo ? '<button type="button" class="mc-undo-ic" data-action="mc-undo-slot" data-id="' + esc(ch.id) + '" data-slot="' + esc(l.name) + '" aria-label="ביטול השינוי ב' + esc(l.name) + '" title="ביטול">↺</button>' : '')) + '</div>';
        }).join('') + '</div>';
      } else {
        extra += '<div class="mc-note muted"><span>' + (ch.before ? 'שונו: ' + esc(M.changedNames(ch).join(', ')) : 'נבנה תפריט חדש') + '</span>' +
          (ch.undone ? ' · <span>בוטל</span>' : '') + '</div>';
      }
      // v57: the header banner already says it while today is locked
      if (m.today === false && !ch.undone && !(M.todayLocked && M.todayLocked())) extra += '<div class="mc-note muted">השינויים יחולו ממחר, כי היום כבר סימנת ארוחה.</div>';
    }
    if (m.mem && m.mem.length) {
      extra += '<div class="mc-note mem mc-change"><span>' + m.mem.map(function (op) {
        return (op.op === 'add' ? 'נשמר בזיכרון: ' : 'הוסר מהזיכרון: ') + esc(op.text || (op.item && op.item.text) || '');
      }).join('<br>') + '</span>' + (m.memUndone ? '<span class="muted">בוטל</span>' : (canUndo ? '<button type="button" class="mc-undo-ic" data-action="mc-mem-undo" data-id="' + esc(m.id) + '" aria-label="ביטול השמירה בזיכרון" title="ביטול">↺</button>' : '')) + '</div>';
    }
    return '<div class="mc-msg model' + (m.ask ? ' ask' : '') + '">' + esc(m.text) + extra + '</div>';
  }

  // While the model writes, its reply shows up word by word (v49 streaming).
  function streamBubble(text, action) {
    if (!text) return '<div class="mc-msg model typing" id="mc-stream"><span class="spin" aria-hidden="true"></span> חושב…</div>';
    const working = action === 'build' || action === 'edit';
    return '<div class="mc-msg model streaming' + (working ? ' working' : '') + '" id="mc-stream"><span class="mc-stream-text">' + esc(text) + '</span>' +
      (working ? '<span class="mc-working"><span class="spin" aria-hidden="true"></span> ' + (action === 'build' ? 'בונה את התפריט…' : 'מעדכן את התפריט…') + '</span>' : '') + '</div>';
  }
  function onMenuStream(text, action) {
    const el = document.getElementById('mc-stream');
    if (!el) return;
    const log = document.getElementById('mc-log');
    const atEnd = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const span = el.querySelector('.mc-stream-text');
    const working = action === 'build' || action === 'edit';
    if (text && span && el.classList.contains('working') === working) span.textContent = text;
    else el.outerHTML = streamBubble(text, action);
    if (log && atEnd) log.scrollTop = log.scrollHeight;
  }

  function renderChatSheet() {
    const M = MCx();
    const msgs = M.messages();
    const busy = M.isBusy();
    const avail = M.available();
    const open = ui.mcOpen !== false;
    const hasMenu = !!M.currentMeals();
    const shown = open ? msgs.slice(-40) : msgs.slice(-1);
    let log = '';
    if (!msgs.length) {
      const st = M.state ? M.state() : {};
      if (st.autoReset) log += '<div class="mc-sys muted">שיחה חדשה · הקודמת נסגרה אחרי 6 שעות בלי הודעות. התפריט והזיכרון נשמרו.</div>';
      log += '<div class="mc-msg model">' + (hasMenu
        ? 'התפריט שלך למעלה. כתוב מה לשנות, למשל «ערב קל יותר», ואעדכן אותו מיד.'
        : 'היי! ספר לי מה אתה אוהב, מה לא ומה ההרגלים שלך, ואבנה תפריט. אפשר גם ללחוץ על הצעה.') +
        (M.memory(state()).length ? '' : '<div class="mc-note muted">מה שחשוב לך נשמר ב«מה אני יודע עליך» (💡 למעלה).</div>') + '</div>';
    }
    log += shown.map(function (m, i) { return chatMsgHtml(m, i === shown.length - 1 && !busy); }).join('');
    if (busy) log += streamBubble(M.streamText(), M.streamAction ? M.streamAction() : '');
    const chips = avail && !busy && open ? '<div class="mc-chips">' + M.chips().slice(0, 3).map(function (c) {
      return '<button type="button" class="chip" data-action="mc-chip" data-text="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('') + '</div>' : '';
    const form = avail
      ? '<div class="mc-form"><textarea id="mc-input" rows="1" maxlength="500" enterkeyhint="send" placeholder="' + (hasMenu ? 'מה לשנות?' : 'מה בא לך לאכול?') + '">' + esc(ui.mcDraft || '') + '</textarea>' +
        '<button type="button" class="btn primary mc-send" data-action="mc-send" aria-label="שליחה"' + (busy ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>'
      : '<div class="mc-off"><p class="hp-legend">הצ׳אט עם ה-AI זמין אחרי התחברות לחשבון (הגדרות ← סנכרון).</p>' +
        (hasMenu ? '' : '<button type="button" class="btn" data-action="mc-basic">תפריט בסיסי בלי AI</button>') + '</div>';
    return '<div class="mc-sheet' + (open ? ' open' : '') + '" id="mc-sheet">' +
      '<button type="button" class="mc-handle" data-action="mc-toggle" aria-expanded="' + open + '"><span class="mc-grip"></span>' +
      (open ? '<span class="sr-only">הקטנת השיחה</span>' : '<span>הצגת השיחה' + (msgs.length ? ' (' + msgs.length + ')' : '') + '</span>') + '</button>' +
      '<div class="mc-log" id="mc-log" aria-live="polite">' + log + '</div>' + chips + form + '</div>';
  }

  // Menu on top (dish titles, tap for ingredients), chat as a bottom sheet
  // that rides above the keyboard, so the menu stays in view while talking.
  function renderMenuChat() {
    const M = MCx();
    const meals = M.currentMeals();
    const t = M.targets(state());
    const hl = M.highlights();
    let menuHtml;
    if (meals) {
      const tot = Store.menuTotals({ meals: meals });
      const r = Math.round;
      // v52: the four day totals on one compact line (was four boxes); the
      // fraction is isolated LTR so it reads 147/150, not 150/147 or "65/"
      const stat = function (label, v, goal) {
        const off = goal ? Math.abs(v - goal) / goal > 0.12 : false;
        return '<span class="mc-stat' + (off ? ' off' : '') + '">' + label + ' <b dir="ltr">' + r(v) + (goal ? '/' + r(goal) : '') + '</b></span>';
      };
      menuHtml = '<div class="mc-stats" aria-label="סה״כ ליום מול היעד">' + stat('חל׳', tot.protein, t.protein) + stat('קק״ל', tot.calories, t.calories) +
        '<span class="mc-stats-minor">' + stat('פחמ׳', tot.carbs, t.carbs) + stat('שומן', tot.fat, t.fat) + '</span></div>' +
        meals.map(function (meal, i) {
          return mealDishCard(meal, 'c' + i, { compact: true, cls: hl[i] ? 'mc-' + hl[i] : '' });
        }).join('');
    } else {
      menuHtml = '<div class="mc-empty-ph">התפריט יופיע כאן</div>';
    }
    const banner = meals && M.todayLocked && M.todayLocked()
      ? '<div class="mc-banner" role="status">היום כבר סימנת ארוחה · השינויים יחולו ממחר</div>' : '';
    // menu-declutter: rare actions live behind one ⋯ menu; memory is an icon
    const msgs = M.messages();
    const latest = M.latestModelId ? M.latestModelId() : null;
    const lastMsg = latest ? msgs.filter(function (m) { return m.id === latest; })[0] : null;
    const lastCh = lastMsg && lastMsg.change ? M.change(lastMsg.change) : null;
    const items = [];
    if (lastCh && !lastCh.undone && lastCh.before) items.push('<button type="button" class="mc-more-item" data-action="mc-undo" data-id="' + esc(lastCh.id) + '">↺ ביטול התשובה האחרונה</button>');
    if (M.canUndoAll()) items.push('<button type="button" class="mc-more-item" data-action="mc-undo-all">↺ ביטול כל השינויים מהשיחה</button>');
    if (msgs.length) items.push('<button type="button" class="mc-more-item" data-action="mc-new">שיחה חדשה</button>');
    if (meals) items.push('<button type="button" class="mc-more-item" data-action="mc-fresh">תפריט חדש מאפס</button>');
    const memN = M.memory(state()).length;
    const more = items.length ? '<div class="mc-more-wrap"><button type="button" class="head-btn mc-more-btn" data-action="mc-more" aria-haspopup="true" aria-expanded="' + !!ui.mcMore + '" aria-label="עוד פעולות">⋯</button>' +
      (ui.mcMore ? '<button type="button" class="mc-more-backdrop" data-action="mc-more" aria-label="סגירה"></button><div class="mc-more-menu" role="menu">' + items.join('') + '</div>' : '') + '</div>' : '';
    return pageHead('<h1>התפריט שלי</h1>',
      '<button type="button" class="head-btn mc-mem-btn' + (ui.memOpen ? ' on' : '') + '" data-action="mem-toggle" aria-expanded="' + !!ui.memOpen + '" aria-label="מה אני יודע עליך (' + memN + ')" title="מה אני יודע עליך"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3.5a6.5 6.5 0 0 0-3.9 11.7c.6.5.9 1.1.9 1.8V18h6v-1c0-.7.3-1.3.9-1.8A6.5 6.5 0 0 0 12 3.5ZM9.5 21h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' + (memN ? '<span class="mc-mem-n">' + memN + '</span>' : '') + '</button>' +
      more + '<button type="button" class="btn mc-done" data-action="mc-close">סיום</button>', { noGear: true }) +
      banner + (ui.memOpen ? renderMemoryCard() : '') + '<div class="mc-menu">' + menuHtml + '</div><div class="mc-spacer"></div>' + renderChatSheet();
  }


  // ---------- workout-plan chat (v61) ----------
  // Same layout as the menu chat: the plan (or the one workout being edited)
  // on top, the chat as a bottom sheet. Scope: the plan, or one template.
  function WCx() { return root.FitWorkoutChat || null; }
  const WD_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
  function wcChangedNames(ch) {
    const out = {};
    if (!ch || ch.undone) return out;
    (ch.after || []).forEach(function (t) {
      const b = (ch.before || []).find(function (x) { return x.id === t.id; });
      (t.exercises || []).forEach(function (e) {
        const o = b ? (b.exercises || []).find(function (x) { return x.name === e.name; }) : null;
        if (!o || o.sets !== e.sets || o.repsMin !== e.repsMin || o.repsMax !== e.repsMax) out[t.id + '|' + e.name] = 1;
      });
      if (b && b.name !== t.name) out[t.id + '|'] = 1;
    });
    return out;
  }
  function wcLatestChange() {
    const W = WCx();
    const latest = W.latestModelId();
    const msg = latest ? W.messages().filter(function (m) { return m.id === latest; })[0] : null;
    return msg && msg.change ? W.change(msg.change) : null;
  }
  function wcMsgHtml(m, isLast) {
    const W = WCx();
    if (m.role === 'user') return '<div class="mc-msg user">' + esc(m.text) + '</div>';
    if (m.error) {
      return '<div class="mc-msg model err"><p>לא הצלחתי לענות כרגע. <span class="muted">' + esc(m.text) + '</span></p>' +
        (isLast ? '<div class="mc-row"><button type="button" class="btn primary sm" data-action="wc-retry" data-id="' + esc(m.id) + '">נסה שוב</button></div>' : '') + '</div>';
    }
    const canUndo = W.latestModelId() === m.id;
    let extra = '';
    if (m.missing && m.missing.length) {
      const x = m.missing[0];
      const mine = W.catalog().some(function (c) { return c.mine && c.name === x.phrase; });
      extra += '<div class="mc-note mc-missing">' + m.missing.map(function (y) { return 'לא מצאתי במאגר את «' + esc(y.phrase) + '».'; }).join('<br>');
      if (mine) extra += ' <span class="muted">נוסף לתרגילים שלי · שלח שוב את הבקשה</span>';
      else if (ui.wcAddEx === m.id) {
        const ML = (root.FitExercises && root.FitExercises.MUSCLE_LABEL) || {};
        extra += '<div class="wc-muscles" role="group" aria-label="איזה שריר?"><span class="muted">איזה שריר עובד ב«' + esc(x.phrase) + '»?</span><div class="chips">' +
          ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'full'].map(function (k) {
            return '<button type="button" class="chip" data-action="wc-add-ex-m" data-m="' + k + '" data-phrase="' + esc(x.phrase) + '">' + esc(ML[k]) + '</button>';
          }).join('') + '</div></div>';
      } else extra += ' <button type="button" class="linkish" data-action="wc-add-ex" data-id="' + esc(m.id) + '">הוספת תרגיל</button>';
      extra += '</div>';
    }
    if (m.dropped) extra += '<div class="mc-note muted">' + m.dropped + ' תרגילים שלא מהמאגר לא נכנסו.</div>';
    const ch = m.change ? W.change(m.change) : null;
    if (ch) {
      if (!canUndo) {
        extra += '<div class="mc-note muted">' + (ch.undone ? 'בוטל · ' : 'שונו: ') + esc(ch.lines.map(function (l) { return l.day; }).join(', ')) + '</div>';
      } else {
        extra += '<div class="mc-note mc-changes">' + ch.lines.map(function (l) {
          return '<div class="mc-change' + (ch.undone ? ' undone' : '') + '"><span><b>' + esc(l.day) + ':</b> ' + esc(l.text) + '</span></div>';
        }).join('') + '<div class="mc-change">' + (ch.undone ? '<span class="muted">בוטל</span>'
          : '<button type="button" class="btn sm wc-undo" data-action="wc-undo" data-id="' + esc(ch.id) + '">↺ ביטול השינוי</button>') + '</div></div>';
      }
    }
    if (m.mem && m.mem.length) {
      extra += '<div class="mc-note mem mc-change"><span>' + m.mem.map(function (op) { return (op.op === 'add' ? 'נשמר בזיכרון: ' : 'הוסר מהזיכרון: ') + esc(op.text); }).join('<br>') + '</span>' +
        (m.memUndone ? '<span class="muted">בוטל</span>' : (canUndo ? '<button type="button" class="mc-undo-ic" data-action="wc-mem-undo" data-id="' + esc(m.id) + '" aria-label="ביטול השמירה בזיכרון" title="ביטול">↺</button>' : '')) + '</div>';
    }
    return '<div class="mc-msg model' + (m.ask ? ' ask' : '') + '">' + esc(m.text) + extra + '</div>';
  }
  function wcDayHtml(t, open, hl, fixed) {
    const rows = (t.exercises || []).map(function (ex) {
      const stat = ex.static || (!ex.repsMin && !ex.repsMax);
      const reps = ex.repsMode === 'max' ? 'MAX' : (stat ? (ex.secsMin ? ex.secsMin + ' שנ׳' : 'החזקה') : (ex.repsMin === ex.repsMax ? ex.repsMin : ex.repsMin + '–' + ex.repsMax));
      let rec = null;
      try { rec = E.recommendNextLoad(state(), ex.name, { sets: ex.sets, repsMin: ex.repsMin, repsMax: ex.repsMax, static: ex.static, bodyweight: ex.bodyweight }); } catch (e) { rec = null; }
      return '<div class="wc-ex' + (hl[t.id + '|' + ex.name] ? ' mc-fresh' : '') + '"><div class="wc-ex-main"><span class="wc-ex-name">' + esc(ex.name) + (ex.supersetId ? ' <span class="kicker">· סופרסט</span>' : '') + '</span>' +
        '<span class="wc-ex-dose" dir="ltr">' + ex.sets + '×' + esc(reps) + '</span></div>' +
        (rec && rec.label ? '<div class="wc-ex-sub">המלצה: ' + esc(rec.label) + '</div>' : '') + '</div>';
    }).join('');
    const wds = (t.days || []).map(function (d) { return WD_SHORT[d] || ''; }).filter(Boolean);
    const any = Object.keys(hl).some(function (k) { return k.indexOf(t.id + '|') === 0; });
    const head = '<span class="wc-wd">' + esc(wds[0] || '·') + '</span><span class="wc-day-title"><strong>' + esc(t.name || 'אימון') + '</strong>' +
      '<span class="muted">' + (t.exercises || []).length + ' תרגילים · ~' + WCx().minutesOf(t) + ' דק׳' + (wds.length > 1 ? ' · ' + esc(wds.join(' ')) : '') + '</span></span>';
    return '<section class="card wc-day' + (open ? ' open' : '') + (any ? ' mc-fresh' : '') + '" data-tid="' + esc(t.id) + '">' +
      (fixed ? '<div class="wc-day-head">' + head + '</div>'
        : '<button type="button" class="wc-day-head" data-action="wc-day" data-id="' + esc(t.id) + '" aria-expanded="' + open + '">' + head + '<span class="chev" aria-hidden="true">‹</span></button>') +
      (open ? '<div class="wc-ex-list">' + (rows || '<p class="muted">אין תרגילים עדיין</p>') + '</div>' : '') + '</section>';
  }
  function wcStreamBubble(text, action) {
    const W = WCx();
    if (!text) return '<div class="mc-msg model typing" id="mc-stream"><span class="spin" aria-hidden="true"></span> חושב…</div>';
    const working = action === 'build' || action === 'edit';
    const what = W.scopeKind() === 'template' ? 'מעדכן את האימון…' : (action === 'build' ? 'בונה את התוכנית…' : 'מעדכן את התוכנית…');
    return '<div class="mc-msg model streaming' + (working ? ' working' : '') + '" id="mc-stream"><span class="mc-stream-text">' + esc(text) + '</span>' +
      (working ? '<span class="mc-working"><span class="spin" aria-hidden="true"></span> ' + what + '</span>' : '') + '</div>';
  }
  function onPlanStream(text, action) {
    const el = document.getElementById('mc-stream');
    if (!el || !ui.planChat) return;
    const log = document.getElementById('mc-log');
    const atEnd = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const span = el.querySelector('.mc-stream-text');
    const working = action === 'build' || action === 'edit';
    if (text && span && el.classList.contains('working') === working) span.textContent = text;
    else el.outerHTML = wcStreamBubble(text, action);
    if (log && atEnd) log.scrollTop = log.scrollHeight;
  }
  function renderPlanChatSheet() {
    const W = WCx();
    const msgs = W.messages();
    const busy = W.isBusy();
    const avail = W.available();
    const open = ui.mcOpen !== false;
    const sc = W.scopeKind() === 'template' ? W.scope() : null; // texts that talk about «the workout»
    const has = W.rows().length > 0;
    const shown = open ? msgs.slice(-40) : msgs.slice(-1);
    let log = '';
    if (!msgs.length) {
      const st = W.state();
      if (st.autoReset) log += '<div class="mc-sys muted">שיחה חדשה · הקודמת נסגרה אחרי 6 שעות בלי הודעות. ' + (sc ? 'האימון' : 'התוכנית') + ' והזיכרון נשמרו.</div>';
      log += '<div class="mc-msg model">' + (sc ? 'זה האימון שלך למעלה. כתוב מה לשנות, למשל «תחליף את הלחיצה בכתפיים» או «תקצר ל-45 דקות», ואעדכן אותו מיד.'
        : (has ? 'התוכנית שלך למעלה. כתוב מה לשנות, למשל «בלי דדליפט» או «יום רגליים קצר יותר», ואעדכן מיד.'
          : 'היי! ספר לי כמה ימים בשבוע אתה מתאמן, באיזה ציוד, כמה זמן יש לך, מה המטרה ואם יש פציעות, ואבנה תוכנית. אפשר גם ללחוץ על הצעה.')) +
        (W.memory(state()).length ? '' : '<div class="mc-note muted">מה שחשוב לך נשמר ב«מה אני יודע עליך» (💡 למעלה).</div>') + '</div>';
    }
    log += shown.map(function (m, i) { return wcMsgHtml(m, i === shown.length - 1 && !busy); }).join('');
    if (busy) log += wcStreamBubble(W.streamText(), W.streamAction());
    const chips = avail && !busy && open ? '<div class="mc-chips">' + W.chips().slice(0, 3).map(function (c) {
      return '<button type="button" class="chip" data-action="wc-chip" data-text="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('') + '</div>' : '';
    const form = avail
      ? '<div class="mc-form"><textarea id="wc-input" rows="1" maxlength="500" enterkeyhint="send" placeholder="' + (sc || has ? 'מה לשנות?' : 'איזו תוכנית בא לך?') + '">' + esc(ui.wcDraft || '') + '</textarea>' +
        '<button type="button" class="btn primary mc-send" data-action="wc-send" aria-label="שליחה"' + (busy ? ' disabled' : '') + '><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>'
      : '<div class="mc-off"><p class="hp-legend">הצ׳אט עם ה-AI זמין אחרי התחברות לחשבון (הגדרות ← סנכרון).</p></div>';
    return '<div class="mc-sheet' + (open ? ' open' : '') + '" id="mc-sheet"><button type="button" class="mc-handle" data-action="mc-toggle" aria-expanded="' + open + '"><span class="mc-grip"></span>' +
      (open ? '<span class="sr-only">הקטנת השיחה</span>' : '<span>הצגת השיחה' + (msgs.length ? ' (' + msgs.length + ')' : '') + '</span>') + '</button>' +
      '<div class="mc-log" id="mc-log" aria-live="polite">' + log + '</div>' + chips + form + '</div>';
  }
  function renderPlanChat() {
    const W = WCx();
    const kind = W.scopeKind();
    const sc = kind === 'template' ? W.scope() : null;
    if (W.scopeMissing()) {
      return pageHead('<h1>עריכה עם AI</h1>', '<button type="button" class="btn mc-done" data-action="wc-close">סיום</button>', { noGear: true }) +
        '<section class="card"><p>' + (kind === 'program' ? 'התוכנית הזאת נמחקה, אז אין מה לערוך.' : 'האימון הזה נמחק, אז אין מה לערוך.') + '</p></section>';
    }
    const rows = W.rows();
    const msgs = W.messages();
    const lastCh = wcLatestChange();
    const hl = wcChangedNames(lastCh);
    let planHtml;
    if (sc) {
      planHtml = rows.map(function (t) { return wcDayHtml(t, true, hl, true); }).join('');
    } else if (rows.length) {
      const ws = W.weeklySets(rows);
      const ML = (root.FitExercises && root.FitExercises.MUSCLE_LABEL) || {};
      const order = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core'];
      const total = rows.reduce(function (s, t) { return s + (t.exercises || []).length; }, 0);
      const stat = function (k) { const v = ws[k] || 0; const off = k !== 'core' && k !== 'arms' && (v < 8 || v > 22); return '<span class="mc-stat' + (off ? ' off' : '') + '">' + ML[k] + ' <b dir="ltr">' + v + '</b></span>'; };
      planHtml = '<div class="mc-stats" aria-label="סטים בשבוע לכל קבוצת שריר"><span class="mc-stat">' + rows.length + ' ימים · ' + total + ' תרגילים · סטים בשבוע:</span>' +
        '<span class="mc-stats-minor">' + order.map(stat).join('') + '</span></div>' +
        rows.map(function (t, i) {
          const changed = Object.keys(hl).some(function (k) { return k.indexOf(t.id + '|') === 0; });
          const open = ui.wcOpen && ui.wcOpen[t.id] != null ? !!ui.wcOpen[t.id] : (changed || (!Object.keys(hl).length && i === 0));
          return wcDayHtml(t, open, hl, false);
        }).join('');
      const others = Store.listTemplates().filter(function (t) { return !rows.some(function (r) { return r.id === t.id; }) && (t.days || []).some(function (d) { return rows.some(function (r) { return (r.days || []).indexOf(d) >= 0; }); }); });
      if (others.length) planHtml += '<p class="hp-legend wc-overlap">יש לך עוד ' + others.length + ' תבניות שקבועות לאותם ימים (' + esc(others.map(function (t) { return t.name; }).slice(0, 3).join(', ')) + '). אפשר לערוך או למחוק אותן במסך התבניות.</p>';
    } else planHtml = '<div class="mc-empty-ph">התוכנית תופיע כאן</div>';
    const items = [];
    if (lastCh && !lastCh.undone) items.push('<button type="button" class="mc-more-item" data-action="wc-undo" data-id="' + esc(lastCh.id) + '">↺ ביטול התשובה האחרונה</button>');
    if (W.canUndoAll()) items.push('<button type="button" class="mc-more-item" data-action="wc-undo-all">↺ ביטול כל השינויים מהשיחה</button>');
    if (msgs.length) items.push('<button type="button" class="mc-more-item" data-action="wc-new">שיחה חדשה</button>');
    if (!sc && rows.length) items.push('<button type="button" class="mc-more-item" data-action="wc-fresh">תוכנית חדשה מאפס</button>');
    const memN = W.memory(state()).length;
    const more = items.length ? '<div class="mc-more-wrap"><button type="button" class="head-btn mc-more-btn" data-action="wc-more" aria-haspopup="true" aria-expanded="' + !!ui.mcMore + '" aria-label="עוד פעולות">⋯</button>' +
      (ui.mcMore ? '<button type="button" class="mc-more-backdrop" data-action="wc-more" aria-label="סגירה"></button><div class="mc-more-menu" role="menu">' + items.join('') + '</div>' : '') + '</div>' : '';
    const pr = kind === 'program' ? W.scopeProgram() : null;
    const title = sc ? '<h1>' + esc((rows[0] && rows[0].name) || 'אימון') + '</h1><p class="kicker">עריכה עם AI</p>'
      : (pr ? '<h1>' + esc(pr.name) + '</h1><p class="kicker">עריכה עם AI</p>' : '<h1>התוכנית שלי</h1>');
    return pageHead(title,
      '<button type="button" class="head-btn mc-mem-btn' + (ui.memOpen ? ' on' : '') + '" data-action="mem-toggle" aria-expanded="' + !!ui.memOpen + '" aria-label="מה אני יודע עליך (' + memN + ')" title="מה אני יודע עליך"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
      more + '<button type="button" class="btn mc-done" data-action="wc-close">סיום</button>', { noGear: true }) +
      (ui.memOpen ? renderMemoryCard() : '') + '<div class="mc-menu wc-plan">' + planHtml + '</div><div class="mc-spacer"></div>' + renderPlanChatSheet();
  }
  function afterPlanChatRender(keep) {
    const log = document.getElementById('mc-log');
    if (log) log.scrollTop = log.scrollHeight;
    const sheet = document.getElementById('mc-sheet');
    if (sheet) document.documentElement.style.setProperty('--mc-pad', (sheet.offsetHeight + 12) + 'px');
    const ta = document.getElementById('wc-input');
    if (ta) { ta.style.height = 'auto'; ta.style.height = Math.min(96, ta.scrollHeight) + 'px'; }
    // a reply that changed the plan → bring the (first) changed day into view
    const W = WCx();
    const msgs = W.messages();
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'model' && last.change && ui.wcSeen !== last.id) {
      const first = ui.wcSeen == null;
      ui.wcSeen = last.id;
      if (!first) scrollToChangedDay();
    } else if (last && ui.wcSeen == null) ui.wcSeen = last.id;
    if (keep) { const el = document.getElementById(keep.id); if (el) { try { el.focus({ preventScroll: true }); if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch (e) { /* ignore */ } } }
  }
  function scrollToChangedDay() {
    const card = document.querySelector('.wc-plan .wc-day.mc-fresh');
    if (!card) return;
    const sheet = document.getElementById('mc-sheet');
    const bottom = sheet ? sheet.getBoundingClientRect().top : window.innerHeight;
    const r = card.getBoundingClientRect();
    if (r.top >= 8 && r.bottom <= bottom - 8) return;
    try { window.scrollTo({ top: Math.max(0, window.scrollY + r.top - 12), behavior: reducedMotion() ? 'auto' : 'smooth' }); } catch (e) { /* ignore */ }
  }
  function sendPlanChat(text, opts) {
    const W = WCx();
    if (!W) return;
    ui.mcMore = false;
    W.send(text, opts);
    render();
  }
  function openPlanChat(scopeId) {
    const W = WCx();
    if (!W || W.isBusy()) { if (W) { ui.planChat = true; ui.tab = 'workouts'; render(); } return; }
    if (ui.modal) closeModal();
    ui.tplMore = null;
    W.setScope(scopeId || null);
    ui.planChat = true;
    ui.tab = 'workouts';
    ui.editingTemplate = null;
    ui.wcOpen = null;
    ui.wcSeen = null;
    ui.wcAddEx = null;
    ui.mcMore = false;
    ui.memOpen = false;
    ui.wcDraft = '';
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function wcAction(action, btn) {
    const W = WCx();
    if (!W) return false;
    if (action === 'wc-open') { openPlanChat(null); return true; }
    if (action === 'wc-open-tpl') { openPlanChat(btn.dataset.id); return true; }
    if (action === 'wc-open-prog') { openPlanChat(W.PROG + btn.dataset.id); return true; }
    if (action === 'wc-close') {
      leaveMemoryText(); if (ui.memDraft != null) saveMemoryDraft(true);
      document.body.classList.remove('mc-typing');
      ui.planChat = false; ui.memOpen = false; ui.mcMore = false;
      render();
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
      return true;
    }
    if (action === 'wc-more') { ui.mcMore = !ui.mcMore; render(); return true; }
    if (action === 'wc-day') { ui.wcOpen = Object.assign({}, ui.wcOpen); ui.wcOpen[btn.dataset.id] = btn.getAttribute('aria-expanded') !== 'true'; render(); return true; }
    if (action === 'wc-send') {
      const ta = document.getElementById('wc-input');
      const txt = ta ? String(ta.value || '').trim() : '';
      if (!txt) { toast('כתוב משהו'); return true; }
      ui.wcDraft = '';
      sendPlanChat(txt);
      return true;
    }
    if (action === 'wc-chip') { sendPlanChat(btn.dataset.text || ''); return true; }
    if (action === 'wc-retry') { ui.mcMore = false; W.retry(btn.dataset.id); render(); return true; }
    if (action === 'wc-undo') {
      ui.mcMore = false;
      const r = W.undoChange(btn.dataset.id);
      toast(r.ok ? 'השינוי בוטל' : 'אי אפשר לבטל: ' + (W.scopeKind() === 'template' ? 'האימון' : 'התוכנית') + ' שונה שוב אחר כך');
      render();
      return true;
    }
    if (action === 'wc-undo-all') {
      ui.mcMore = false;
      openModal('confirm', {
        title: 'לבטל את כל השינויים?', message: (W.scopeKind() === 'template' ? 'האימון יחזור' : 'התוכנית תחזור') + ' למה שהיה לפני השיחה. ההודעות והזיכרון נשארים.',
        okLabel: 'כן, לבטל הכל', cancelLabel: 'להשאיר', danger: true,
        onOk: function () { closeModal(); if (W.undoAll()) toast('חזר למה שהיה לפני השיחה'); }
      });
      return true;
    }
    if (action === 'wc-new') {
      ui.mcMore = false;
      openModal('confirm', {
        title: 'שיחה חדשה', message: 'ההודעות הקודמות יימחקו ולא יישלחו יותר ל-AI. ' + (W.scopeKind() === 'template' ? 'האימון' : 'התוכנית') + ' והזיכרון נשארים.',
        okLabel: 'התחל שיחה חדשה', cancelLabel: 'להשאיר',
        onOk: function () { closeModal(); ui.wcSeen = null; if (W.newConversation()) toast('התחלנו שיחה חדשה'); }
      });
      return true;
    }
    if (action === 'wc-fresh') {
      ui.mcMore = false;
      openModal('confirm', {
        title: 'תוכנית חדשה מאפס', message: 'השיחה תתחיל מחדש והזיכרון נשמר. אפשר לחזור לתוכנית הנוכחית עם «ביטול כל השינויים».',
        okLabel: 'בנה תוכנית חדשה',
        onOk: function () { closeModal(); sendPlanChat('תבנה לי תוכנית חדשה מאפס', { fresh: true }); }
      });
      return true;
    }
    if (action === 'wc-add-ex') { ui.wcAddEx = btn.dataset.id; render(); return true; }
    if (action === 'wc-add-ex-m') {
      W.addCustom(btn.dataset.phrase, btn.dataset.m);
      ui.wcAddEx = null;
      toast('«' + btn.dataset.phrase + '» נוסף לתרגילים שלי · שלח שוב את הבקשה');
      render();
      return true;
    }
    if (action === 'wc-mem-undo') { if (W.undoMemory(btn.dataset.id)) toast('הזיכרון חזר למה שהיה'); render(); return true; }
    return false;
  }

  function afterMenuChatRender(keep) {
    const log = document.getElementById('mc-log');
    if (log) log.scrollTop = log.scrollHeight;
    const sheet = document.getElementById('mc-sheet');
    if (sheet) document.documentElement.style.setProperty('--mc-pad', (sheet.offsetHeight + 12) + 'px');
    const ta = document.getElementById('mc-input');
    if (ta) { ta.style.height = 'auto'; ta.style.height = Math.min(96, ta.scrollHeight) + 'px'; }
    // v52: a reply that changed the menu → bring the changed meal into view
    const M = MCx();
    const msgs = M ? M.messages() : [];
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'model' && last.change && ui.mcSeen !== last.id) {
      const first = ui.mcSeen == null && !ui.mcFollow;
      ui.mcSeen = last.id;
      if (!first) scrollToChangedMeal();
    } else if (last && ui.mcSeen == null) ui.mcSeen = last.id;
    if (keep) {
      const el = document.getElementById(keep.id);
      if (el) {
        try { el.focus({ preventScroll: true }); if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch (e) { /* ignore */ }
      }
    }
  }

  function scrollToChangedMeal() {
    const card = document.querySelector('.mc-menu .meal-card.mc-fresh');
    if (!card) return;
    const sheet = document.getElementById('mc-sheet');
    const bottom = sheet ? sheet.getBoundingClientRect().top : window.innerHeight;
    const r = card.getBoundingClientRect();
    if (r.top >= 8 && r.bottom <= bottom - 8) return;
    const room = Math.max(0, bottom - r.height);
    try { window.scrollTo({ top: Math.max(0, window.scrollY + r.top - Math.max(12, room / 2)), behavior: reducedMotion() ? 'auto' : 'smooth' }); } catch (e) { /* ignore */ }
  }

  function syncViewport() {
    const vv = window.visualViewport;
    if (!vv) return;
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    const de = document.documentElement;
    de.style.setProperty('--kb', kb + 'px');
    de.style.setProperty('--vvh', Math.round(vv.height) + 'px');
    de.style.setProperty('--vv-top', Math.round(vv.offsetTop) + 'px');
    document.body.classList.toggle('kb-open', kb > 80);
    const log = document.getElementById('mc-log');
    if (log) log.scrollTop = log.scrollHeight;
  }

  function sendMenuChat(text, opts) {
    const M = MCx();
    if (!M || !String(text || '').trim()) return;
    if (M.isBusy()) { toast('רגע, עוד עונה על ההודעה הקודמת'); return; }
    ui.mcOpen = true;
    ui.mcFollow = true;
    M.send(text, opts);
    haptic(8);
  }

  // One meal: header, the dish name as a button, and (when open) the
  // ingredients with quantities, macros and per-item actions.
  function mealDishCard(meal, key, opts) {
    opts = opts || {};
    const F = root.FitFood;
    const mt = Store.mealTotals(meal);
    const dish = meal.dish || (F && F.dishName ? F.dishName(meal.foods) : '');
    const open = !dish || !!(ui.mealOpen && ui.mealOpen[key]);
    const foods = (meal.foods || []).map(function (f, fi) {
      const q = f.qty && f.qty !== 1 ? f.qty : 1;
      return '<div class="meal-food"><div>' + esc(f.name) + (q !== 1 ? ' ×' + q : '') + cookAltHtml(f, q) + '</div>' +
        '<div class="meal-food-side">' + Math.round((f.protein || 0) * q) + ' חל׳ · ' + Math.round((f.calories || 0) * q) + ' קק״ל' +
        (opts.itemAction ? ' ' + opts.itemAction(f, fi) : '') + '</div></div>';
    }).join('');
    // v52: in the chat, two short lines: name · time · macros, then the dish
    if (opts.compact) {
      return '<div class="meal-card compact ' + (opts.cls || '') + '" data-slot="' + esc(meal.name) + '">' +
        '<div class="meal-head"><div class="meal-title"><strong>' + esc(meal.name) + '</strong>' +
        (meal.time ? '<span class="meal-time">' + ltr(meal.time) + '</span>' : '') +
        (opts.badge ? '<span class="mc-badge">' + esc(opts.badge) + '</span>' : '') +
        '<span class="meal-totals"><b>' + Math.round(mt.protein) + '</b> חל׳ · <b>' + Math.round(mt.calories) + '</b> קק״ל</span></div></div>' +
        '<button type="button" class="meal-dish' + (open ? ' open' : '') + '" data-action="meal-toggle" data-key="' + esc(key) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="meal-dish-name">' + esc(dish || 'ארוחה') + '</span><span class="chev" aria-hidden="true">‹</span></button>' +
        (open ? '<div class="meal-foods">' + foods + '</div>' : '') + '</div>';
    }
    // v50: name · time · badge on one line, macros on a compact line below
    const head = '<div class="meal-head"><div class="meal-title"><strong>' + esc(meal.name) + '</strong>' +
      (meal.time ? '<span class="meal-time">' + ltr(meal.time) + '</span>' : '') +
      (opts.badge ? '<span class="mc-badge">' + esc(opts.badge) + '</span>' : '') + '</div>' +
      '<div class="meal-totals">' + mealMacroLine(mt) + '</div></div>';
    const dishBtn = dish
      ? '<button type="button" class="meal-dish' + (open ? ' open' : '') + '" data-action="meal-toggle" data-key="' + esc(key) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
        '<span class="meal-dish-name">' + esc(dish) + '</span>' +
        (meal.prep ? '<span class="meal-dish-prep">' + esc(meal.prep) + '</span>' : '') +
        '<span class="meal-dish-more">' + (open ? 'הסתרת מרכיבים' : 'מרכיבים וכמויות') + ' <span class="chev" aria-hidden="true">‹</span></span></button>'
      : '';
    return '<div class="meal-card ' + (opts.cls || '') + '">' + head + dishBtn +
      (open ? '<div class="meal-foods">' + foods + '</div>' : '') + (opts.footer || '') + '</div>';
  }

  function renderNutritionSummary(date) {
    const s = state();
    const nt = E.nutritionTargets(s);
    const nut = E.nutritionOn(s, date) || { protein: 0, calories: 0, carbs: 0, fat: 0 };
    // targets are shown when typed by the user or computed from the profile (v64);
    // without either, calories/fat/carbs are eaten-only (protein keeps its default)
    const hasCal = !!(nt.manual.calories || nt.hasProfile);
    const hasFat = !!(nt.manual.fat || nt.hasProfile || nt.manual.calories);
    const hasCarb = !!(nt.manual.carbs || nt.hasProfile || nt.manual.calories);
    const eaten = function (k) { return k === 'calories' ? Math.round(Number(nut[k]) || 0) : Math.round((Number(nut[k]) || 0) * 10) / 10; };
    const row = function (key, label, unit, target, showTarget) {
      const got = eaten(key);
      const tgt = Number(target) || 0;
      const val = showTarget && tgt > 0
        ? ltr(String(got) + ' / ' + String(tgt)) + (unit ? ' <span class="unit">' + esc(unit) + '</span>' : '')
        : ltr(String(got)) + (unit ? ' <span class="unit">' + esc(unit) + '</span>' : '');
      const bar = showTarget && tgt > 0 ? hpBar(Math.min(1, got / tgt), 'sm', true) : '';
      return '<div class="nut-sum-row"><span class="nut-sum-lab">' + esc(label) + '</span>' +
        '<span class="nut-sum-val">' + val + '</span>' + bar + '</div>';
    };
    const keys = ['calories', 'protein', 'fat', 'carbs'];
    let note = '';
    if (nt.hasProfile) {
      const fromProfile = keys.filter(function (k) { return !nt.manual[k]; });
      const typed = keys.filter(function (k) { return nt.manual[k]; });
      if (fromProfile.length) note = '<p class="hp-legend">יעדים לפי הפרופיל' + (typed.length ? ' · ידני: ' + esc(typed.map(function (k) { return TGT_LABEL[k]; }).join(', ')) : '') + '.</p>';
    } else if ((!nt.manual.fat || !nt.manual.carbs) && nt.manual.calories) {
      note = '<p class="hp-legend">יעדי השומן והפחמימות מחושבים מהקלוריות (שומן ≈ 27%) עד שתגדירו אותם בהגדרות.</p>';
    }
    return '<section class="card nut-sum" aria-label="סיכום היום">' +
      row('calories', 'קלוריות', 'קק״ל', nt.calories, hasCal) +
      row('protein', 'חלבון', 'גרם', nt.protein, true) +
      row('fat', 'שומן', 'גרם', nt.fat, hasFat) +
      row('carbs', 'פחמימות', 'גרם', nt.carbs, hasCarb) +
      note + '</section>';
  }

  function renderNutrition() {
    const s = state();
    const date = ui.nutritionDate || E.todayISO();
    ui.nutritionDate = date;
    const nut = E.nutritionOn(s, date) || { protein: 0, calories: 0, water: 0, notes: '' };
    const wTarget = E.waterTarget(s);
    const isToday = date === E.todayISO();
    const title = isToday ? 'היום' : E.formatDayLong(date);

    const vessel = vesselOf(s);
    const currentMl = Number(nut.water) || 0;
    const filledUnits = Math.floor((currentMl + 0.001) / vessel.ml);
    const targetUnits = Math.max(1, Math.ceil((wTarget || vessel.ml) / vessel.ml));
    const maxUnits = Math.min(24, Math.max(targetUnits, filledUnits, 4));
    const cups = [];
    for (let i = 1; i <= maxUnits; i++) {
      const on = i <= filledUnits;
      const label = vessel.label + ' ' + i;
      cups.push('<button type="button" class="vessel-btn ' + vessel.kind + (on ? ' on' : '') + '" data-action="set-water" data-date="' + date + '" data-value="' + i + '" aria-label="' + label + '">' + waterIcon(vessel.kind) + '</button>');
    }
    const wLab = waterLabel(currentMl, wTarget, s);

    // v58: with a menu for the day, its meals (and their actions) lead the page
    const menuOff = !!s.settings.menuOff;
    const mealsHtml = menuOff ? '' : renderTodayMeals(date);
    const menuFirst = !menuOff && !!Store.getDayMenu(date);

    return pageHead('<h1>תזונה</h1>') +
      '<div class="day-nav">' +
      '<button type="button" class="btn" data-action="shift-day" data-delta="-1" aria-label="היום הקודם">→</button>' +
      '<h2>' + esc(title) + '</h2>' +
      '<button type="button" class="btn" data-action="shift-day" data-delta="1" aria-label="היום הבא" ' + (isToday ? 'disabled' : '') + '>←</button>' +
      '</div>' +
      renderNutritionSummary(date) +
      (menuOff ? '' : menuFirstRunCta(date)) +
      (menuFirst ? mealsHtml : '') +
      renderQuickLog(date) +
      renderFoodLogList(date) +
      (menuFirst ? '' : mealsHtml) +
      menuToggleRow(date, menuOff) +
      '<section class="card">' +
      '<div class="metric"><div class="today-ico water-ico-wrap">' + waterIcon(vessel.kind) + '</div><div><span class="label kicker">מים</span><div><span class="big">' + ltr(wLab.progress) + '</span></div>' +
      '<div class="unit">' + esc(wLab.units) + ' · ' + vessel.ml + ' מ״ל ל' + vessel.label + '</div></div></div>' +
      '<div class="cups">' + cups.join('') + '</div>' +
      '<div class="adders"><button type="button" class="btn tiny" data-action="bump-water" data-date="' + date + '" data-delta="-1">−1</button>' +
      '<button type="button" class="btn tiny" data-action="bump-water" data-date="' + date + '" data-delta="1">+1 ' + esc(vessel.label) + '</button></div>' +
      '<div class="partial-water"><label class="field"><span>הוספה חלקית (מ״ל)</span>' +
      '<div class="reps-editor">' +
      '<input type="number" min="1" step="50" inputmode="numeric" id="water-partial-ml" placeholder="למשל 100" />' +
      '<button type="button" class="btn tiny" data-action="add-water-ml" data-date="' + date + '">הוסף</button>' +
      '</div></label></div>' +
      '</section>';
  }

  function renderMetricsPills(m) {
    if (!m) return '<p class="kicker">אין מדדים ליום הזה עדיין.</p>';
    const fields = C.METRIC_FIELDS;
    return '<div class="metrics-grid">' + fields.map(function (f) {
      const v = m[f.key];
      const shown = v == null || v === '' ? '—' : v;
      return '<div class="metric-pill"><div class="label">' + esc(f.label) + '</div>' +
        '<div class="value">' + esc(String(shown)) + (v != null && v !== '' && f.unit ? ' <span class="unit">' + esc(f.unit) + '</span>' : '') + '</div></div>';
    }).join('') + '</div>' +
      '<span class="source-tag">' + esc((m.sources && m.sources.length) ? m.sources.map(function (src) {
        return (C.METRIC_SOURCES[src] || { label: src }).label;
      }).join(' · ') : 'הזנה ידנית') + '</span>';
  }

  function renderProgress() { /* head uses existing markup */
    const s = state();
    const today = E.todayISO();
    const hasAny = s.workouts.length || s.nutrition.length || s.weights.length || s.metrics.length;
    if (!hasAny) {
      return pageHead('<h1>התקדמות</h1>') +
        '<div class="empty card"><span class="emoji">📈</span><p>אין עדיין מספיק נתונים. התחילו לתעד אימונים, תזונה ומשקל כדי לראות כאן גרפים.</p>' +
        '<button type="button" class="btn primary" data-action="open-workout">אימון ראשון</button>' +
        '<button type="button" class="btn wide" data-action="open-metrics" data-date="' + today + '">מדדי גוף</button>' +
        emptyDemoCta() + '</div>';
    }

    // Workouts per week — last 8 weeks (Sun–Sat, Israel)
    const weeks = [];
    const thisWeek = E.weekStartSunday(today);
    for (let i = 7; i >= 0; i--) weeks.push(E.addDays(thisWeek, -i * 7));
    const weekCounts = weeks.map(function (ws) {
      const we = E.addDays(ws, 6);
      const count = s.workouts.filter(function (w) { return w.date >= ws && w.date <= we; }).length;
      const lab = E.parseISO(ws).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
      return { label: lab, value: count };
    });
    const weeklyTarget = Number(s.settings.weeklyWorkoutTarget) || 4;

    const days14 = E.lastNDates(14).slice().reverse();
    const proteinVals = days14.map(function (d) {
      const n = E.nutritionOn(s, d);
      return n ? Number(n.protein) || 0 : null;
    });
    const proteinLabels = days14.map(function (d) {
      return E.parseISO(d).toLocaleDateString('he-IL', { day: 'numeric' });
    });

    const weights = s.weights.slice().sort(function (a, b) { return a.date.localeCompare(b.date); });
    const weightChart = weights.length
      ? Charts.lineChart({
        labels: weights.map(function (w) { return E.parseISO(w.date).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' }); }),
        values: weights.map(function (w) { return w.weight; }),
        color: '#8ab4ff',
        tighten: true,
        aria: 'משקל גוף'
      })
      : '<div class="empty"><p>אין עדיין מדידות משקל. תעדו משקל מהמסך הראשי או מההגדרות.</p></div>';

    const pTarget = E.proteinTarget(s);

    function hmClass(iso) {
      const hasW = E.workoutsOn(s, iso).length > 0;
      const hasP = E.hitsProtein(s, iso);
      const n = E.nutritionOn(s, iso);
      if (hasW && hasP) return 'hm-both';
      if (hasW) return 'hm-work';
      if (hasP) return 'hm-protein';
      if (n && Number(n.protein) > 0) return 'hm-partial';
      return 'hm-empty';
    }

    const metricMap = E.bestMetricsByDate(s);
    const metricDates = Object.keys(metricMap).sort();
    let recoveryChart = '';
    if (metricDates.length) {
      const last = E.lastNDates(14).slice().reverse();
      recoveryChart = '<section class="card"><h2>התאוששות ושינה</h2>' +
        Charts.lineChart({
          labels: last.map(function (d) { return E.parseISO(d).toLocaleDateString('he-IL', { day: 'numeric' }); }),
          values: last.map(function (d) { return metricMap[d] ? metricMap[d].recoveryPct : null; }),
          target: C.XP_RULES.metrics.recoveryPct.min,
          color: '#d36bff',
          aria: 'התאוששות'
        }) +
        '<p class="hp-legend">קו מקווקו: יעד התאוששות (' + C.XP_RULES.metrics.recoveryPct.min + '%).</p>' +
        Charts.lineChart({
          labels: last.map(function (d) { return E.parseISO(d).toLocaleDateString('he-IL', { day: 'numeric' }); }),
          values: last.map(function (d) { return metricMap[d] ? metricMap[d].sleepHours : null; }),
          target: C.XP_RULES.metrics.sleepHours.min,
          color: '#8ab4ff',
          aria: 'שינה'
        }) +
        '</section>';
    }

    const xp = E.computeXP(s);
    const badges = E.computeAchievements(s, xp);

    return pageHead('<h1>התקדמות</h1>') +
      '<button type="button" class="card weekly-card" data-action="open-summary"><p class="kicker">סיכום שבועי</p><h2>שיאים, נפח והמלצות</h2><p class="linkish">פתחו את הסיכום לשיתוף</p></button>' +
      '<button type="button" class="card weekly-card" data-action="open-body"><p class="kicker">גוף</p><h2>תמונות ומדידות היקפים</h2><p class="linkish">לפני/אחרי, שכבת רפאים ומעקב היקפים</p></button>' +
      '<section class="card"><div class="section-title" style="margin-top:0"><h2>מדדי גוף</h2>' +
      '<button type="button" class="btn tiny" data-action="open-metrics" data-date="' + today + '">עריכה</button></div>' +
      '<p class="hp-legend">שינה, התאוששות, HRV ומשקל — מ-Whoop או בהזנה ידנית.</p></section>' +
      renderBodyMapCard(s, false) +
      renderTrends(s) +
      '<section class="card"><h2>אימונים לפי שבוע</h2>' +
      Charts.barChart({
        labels: weekCounts.map(function (w) { return w.label; }),
        values: weekCounts.map(function (w) { return w.value; }),
        target: weeklyTarget,
        color: '#8ab4ff',
        aria: 'אימונים לפי שבוע'
      }) +
      '<p class="hp-legend">הקו המקווקו הוא יעד האימונים השבועי (' + weeklyTarget + ').</p></section>' +
      '<section class="card"><h2>חלבון יומי</h2>' +
      Charts.lineChart({
        labels: proteinLabels,
        values: proteinVals,
        target: pTarget,
        color: '#ffb14a',
        aria: 'חלבון יומי'
      }) +
      '<p class="hp-legend">14 הימים האחרונים מול יעד של ' + pTarget + ' גרם.</p></section>' +
      '<section class="card"><h2>משקל גוף</h2>' + weightChart + '</section>' +
      '<section class="card"><h2>לוח פעילות</h2>' +
      Charts.heatmap({ weeks: 16, getClass: hmClass }) +
      '<div class="legend">' +
      '<span><i class="hm-work" style="background:#3b7ad9"></i>אימון</span>' +
      '<span><i class="hm-protein" style="background:#2a9a6a"></i>יעד חלבון</span>' +
      '<span><i class="hm-both" style="background:#3ee0a0"></i>שניהם</span>' +
      '<span><i class="hm-partial" style="background:#3a4a3a"></i>חלבון חלקי</span>' +
      '</div></section>' +
      renderExerciseLibrary(s);
  }


  function summaryStats(s, now) {
    if (!root.FitSummary) return null;
    now = now || new Date();
    let range;
    if (ui.summaryStart && E.parseISO) {
      const start = ui.summaryStart;
      const end = E.addDays(start, 6);
      const today = E.todayISO(now);
      range = { start: start, end: end > today ? today : end, kind: end > today ? 'partial' : 'complete' };
    }
    return root.FitSummary.compute(s, now, range);
  }

  function changeLabel(change) {
    if (change == null) return 'אין בסיס להשוואה';
    const rnd = Math.round(change);
    const sign = rnd > 0 ? '+' : '';
    return sign + rnd + '% מול השבוע הקודם';
  }

  function changeShort(change) {
    if (change == null) return '—';
    const rnd = Math.round(change);
    return (rnd > 0 ? '+' : '') + rnd + '%';
  }


  function revokePhotoUrls() {
    Object.keys(ui.photoUrls || {}).forEach(function (id) {
      try { URL.revokeObjectURL(ui.photoUrls[id]); } catch (e) {}
    });
    ui.photoUrls = {};
  }

  function photoSrc(row) {
    if (!row) return '';
    if (ui.photoUrls[row.id]) return ui.photoUrls[row.id];
    if (!row.blob) return '';
    const url = URL.createObjectURL(row.blob);
    ui.photoUrls[row.id] = url;
    return url;
  }

  function loadPhotos(force) {
    if (!window.FitPhotos) { ui.photoList = []; return Promise.resolve([]); }
    if (ui.photoList && !force) return Promise.resolve(ui.photoList);
    return FitPhotos.listPhotos().then(function (rows) {
      revokePhotoUrls();
      ui.photoList = rows || [];
      render();
      return ui.photoList;
    }).catch(function () { ui.photoList = []; return []; });
  }

  function saveMeasureForm() {
    const dateEl = document.getElementById('measure-date');
    const row = { date: dateEl ? dateEl.value : E.todayISO() };
    const fields = window.FitPhotos ? FitPhotos.measureFields() : [];
    fields.forEach(function (f) {
      const el = document.getElementById('measure-' + f.key);
      row[f.key] = el && el.value !== '' ? Number(el.value) : '';
    });
    const has = fields.some(function (f) { return row[f.key] !== ''; });
    if (!has) { toast('יש להזין לפחות היקף אחד'); return; }
    Store.upsertMeasure(row);
    toast('המדידה נשמרה');
    render();
  }

  function poseLabel(pose) {
    return pose === 'side' ? 'צד' : (pose === 'back' ? 'אחורי' : 'קדמי');
  }

  function renderBody() {
    const fields = window.FitPhotos ? FitPhotos.measureFields() : [];
    const measures = Store.listMeasures ? Store.listMeasures() : [];
    const key = ui.measureKey || 'waist';
    const field = fields.find(function (f) { return f.key === key; }) || fields[0] || { key: 'waist', label: 'מותן' };
    const labels = measures.slice().reverse().map(function (m) { return E.formatDay(m.date); });
    const values = measures.slice().reverse().map(function (m) { return m[field.key]; });
    const chart = labels.length
      ? Charts.lineChart({ labels: labels, values: values, color: 'var(--accent)', tighten: true })
      : '<p class="hp-legend">עדיין אין מדידות לגרף.</p>';
    const hist = measures.map(function (m) {
      const bits = fields.map(function (f) {
        return m[f.key] !== '' && m[f.key] != null ? (f.label + ' ' + m[f.key]) : '';
      }).filter(Boolean).join(' · ');
      return '<div class="measure-row"><div><div class="meta">' + esc(E.formatDay(m.date)) + '</div><div>' + esc(bits || '—') + '</div></div>' +
        '<button type="button" class="linkish" data-action="del-measure" data-id="' + esc(m.id) + '">מחיקה</button></div>';
    }).join('') || '<p class="hp-legend">טרם נשמרו היקפים.</p>';
    const form = fields.map(function (f) {
      return '<label class="field"><span>' + esc(f.label) + ' (ס״מ)</span>' +
        '<input type="number" min="20" max="200" step="0.5" inputmode="decimal" id="measure-' + f.key + '" /></label>';
    }).join('');
    const chips = fields.map(function (f) {
      return '<button type="button" class="chip' + (f.key === field.key ? ' active' : '') + '" data-action="measure-chart" data-key="' + f.key + '">' + esc(f.label) + '</button>';
    }).join('');
    const photos = ui.photoList || [];
    const thumbs = photos.map(function (ph) {
      const onA = ui.compareA === ph.id ? ' on' : '';
      const onB = ui.compareB === ph.id ? ' on' : '';
      return '<div class="photo-card">' +
        '<img alt="" src="' + photoSrc(ph) + '" />' +
        '<div class="meta">' + esc(E.formatDay(ph.date)) + ' · ' + poseLabel(ph.pose) + '</div>' +
        '<div class="photo-actions">' +
        '<button type="button" class="chip' + onA + '" data-action="compare-pick" data-slot="a" data-id="' + esc(ph.id) + '">לפני</button>' +
        '<button type="button" class="chip' + onB + '" data-action="compare-pick" data-slot="b" data-id="' + esc(ph.id) + '">אחרי</button>' +
        '<button type="button" class="linkish" data-action="del-photo" data-id="' + esc(ph.id) + '">מחיקה</button>' +
        '</div></div>';
    }).join('') || '<p class="hp-legend">אין עדיין תמונות. הוסיפו תמונה שבועית, רצוי באותה תאורה וזווית.</p>';
    const photoA = photos.find(function (p) { return p.id === ui.compareA; }) || photos[photos.length - 1] || null;
    const photoB = photos.find(function (p) { return p.id === ui.compareB; }) || photos[0] || null;
    if (photoA && !ui.compareA) ui.compareA = photoA.id;
    if (photoB && !ui.compareB && photoB !== photoA) ui.compareB = photoB.id;
    let compare = '<p class="hp-legend">בחרו שתי תמונות להשוואה.</p>';
    if (photoA && photoB && photoA.id !== photoB.id) {
      const srcA = photoSrc(photoA);
      const srcB = photoSrc(photoB);
      const modes = ['side', 'slider', 'ghost'].map(function (m) {
        const label = m === 'side' ? 'זה לצד זה' : (m === 'slider' ? 'סליידר' : 'שכבת רפאים');
        return '<button type="button" class="chip' + (ui.compareMode === m ? ' active' : '') + '" data-action="compare-mode" data-mode="' + m + '">' + label + '</button>';
      }).join('');
      let stage = '';
      if (ui.compareMode === 'slider') {
        const pos = Number(ui.comparePos) || 50;
        stage = '<div class="compare-slider" dir="ltr" id="compare-slider" style="--pos:' + pos + '%">' +
          '<img class="cmp-after" alt="אחרי" src="' + srcB + '" />' +
          '<img class="cmp-before" alt="לפני" src="' + srcA + '" />' +
          '<input type="range" min="0" max="100" value="' + pos + '" data-action="compare-slider" aria-label="סליידר השוואה" />' +
          '</div>';
      } else if (ui.compareMode === 'ghost') {
        stage = '<div class="ghost-wrap"><img class="ghost-base" alt="אחרי" src="' + srcB + '" /><img class="ghost-prev" alt="שכבת רפאים" src="' + srcA + '" /></div>' +
          '<p class="hp-legend">התמונה הקודמת מונחת בשקיפות מעל הנוכחית, כדי ליישר את הפוזה.</p>';
      } else {
        stage = '<div class="compare-side"><figure><img alt="לפני" src="' + srcA + '" /><figcaption>לפני · ' + esc(E.formatDay(photoA.date)) + '</figcaption></figure>' +
          '<figure><img alt="אחרי" src="' + srcB + '" /><figcaption>אחרי · ' + esc(E.formatDay(photoB.date)) + '</figcaption></figure></div>';
      }
      compare = '<div class="chips">' + modes + '</div>' + stage;
    }
    return pageHead('<div><p class="kicker">התקדמות</p><h1>תמונות ומדידות</h1></div>',
      '<button type="button" class="btn" data-action="tab" data-tab="progress">חזרה</button>', { noGear: true }) +
      '<section class="card"><h2>מדידות היקפים</h2>' +
      '<label class="field"><span>תאריך</span><input type="date" id="measure-date" value="' + esc(E.todayISO()) + '" /></label>' +
      '<div class="builder-grid">' + form + '</div>' +
      '<button type="button" class="btn primary wide" data-action="save-measure">שמירת מדידה</button></section>' +
      '<section class="card"><h2>גרף היקפים</h2><div class="chips">' + chips + '</div>' + chart + '</section>' +
      '<section class="card"><h2>היסטוריה</h2>' + hist + '</section>' +
      '<section class="card"><h2>תמונות התקדמות</h2>' +
      '<p class="hp-legend">התמונות נשמרות במכשיר (IndexedDB), אחרי כיווץ. מומלץ צילום שבועי באותה תאורה.</p>' +
      '<div class="photo-add">' +
      '<select id="photo-pose" aria-label="זווית"><option value="front">קדמי</option><option value="side">צד</option><option value="back">אחורי</option></select>' +
      '<input type="date" id="photo-date" value="' + esc(E.todayISO()) + '" />' +
      '<input type="file" id="photo-file" accept="image/*" capture="environment" hidden />' +
      '<button type="button" class="btn primary" data-action="add-photo">הוספת תמונה</button>' +
      '</div>' +
      '<div class="photo-grid">' + thumbs + '</div></section>' +
      '<section class="card"><h2>השוואה לפני ואחרי</h2>' + compare + '</section>';
  }

  function renderWeeklyCard(s) {
    if (!root.FitSummary || !root.FitSummary.isSunday(new Date())) return '';
    const stats = root.FitSummary.compute(s, new Date(), root.FitSummary.lastCompleteWeek(new Date()));
    const prN = (stats.prs || []).length;
    return '<button type="button" class="card weekly-card" data-action="open-summary" data-start="' + esc(stats.start) + '">' +
      '<p class="kicker">סיכום שבועי</p>' +
      '<h2>השבוע שעבר</h2>' +
      '<p class="hp-legend">' + esc(root.FitSummary.formatRange(stats)) + '</p>' +
      '<div class="weekly-mini">' +
      '<span>' + stats.workouts + ' אימונים</span>' +
      '<span>' + prN + ' שיאים</span>' +
      '<span>נפח ' + ltr(changeShort(stats.volumeChange)) + '</span>' +
      '</div>' +
      '<p class="linkish">לצפייה ולשיתוף</p>' +
      '</button>';
  }

  function renderSummary() {
    const s = state();
    const stats = summaryStats(s);
    if (!stats) {
      return pageHead('<h1>סיכום שבועי</h1>', '<button type="button" class="btn" data-action="tab" data-tab="progress">חזרה</button>', { noGear: true }) +
        '<div class="empty card"><p>אין עדיין מספיק נתונים לסיכום.</p></div>';
    }
    const prevStart = E.addDays(stats.start, -7);
    const nextStart = E.addDays(stats.start, 7);
    const today = E.todayISO();
    const canNext = nextStart <= today;
    const prList = (stats.prs || []).slice(0, 8).map(function (p) {
      return '<li>' + esc(p.name) + ' · ' + esc(E.formatDay(p.date)) + '</li>';
    }).join('') || '<li class="muted">אין שיאים חדשים השבוע</li>';
    const stalled = (stats.stalled || []).slice(0, 5).map(function (p) {
      return '<li>' + esc(p.name) + ' · ' + p.days + ' ימים</li>';
    }).join('') || '<li class="muted">אין תרגילים שנתקעו</li>';
    const neglected = (stats.neglected || []).slice(0, 6).map(function (m) {
      return '<li>' + esc(m.label) + '</li>';
    }).join('') || '<li class="muted">כיסוי טוב לשרירים</li>';
    const nutr = stats.nutrition || { hits: 0, days: 0, rate: 0 };
    const tips = (stats.tips || []).map(function (tip) {
      return '<li class="tip-item">' + esc(tip.text) + '</li>';
    }).join('');
    const title = stats.kind === 'partial' ? 'השבוע עד כה' : 'סיכום שבועי';
    return pageHead('<div><p class="kicker">' + esc(root.FitSummary.formatRange(stats)) + '</p><h1>' + title + '</h1></div>',
      '<button type="button" class="btn" data-action="tab" data-tab="progress">חזרה</button>', { noGear: true }) +
      '<div class="date-nav">' +
      '<button type="button" class="icon-btn" data-action="summary-week" data-start="' + esc(prevStart) + '" aria-label="שבוע קודם">→</button>' +
      '<div>' + esc(root.FitSummary.formatRange(stats)) + '</div>' +
      '<button type="button" class="icon-btn"' + (canNext ? ' data-action="summary-week" data-start="' + esc(nextStart) + '"' : ' disabled') + ' aria-label="שבוע הבא">←</button>' +
      '</div>' +
      '<div class="summary-grid">' +
      '<div class="card stat-tile"><div class="kicker">אימונים</div><div class="big">' + stats.workouts + '</div></div>' +
      '<div class="card stat-tile"><div class="kicker">שיאים</div><div class="big">' + (stats.prs || []).length + '</div></div>' +
      '<div class="card stat-tile"><div class="kicker">נפח מול שבוע קודם</div><div class="big">' + ltr(changeShort(stats.volumeChange)) + '</div></div>' +
      '<div class="card stat-tile"><div class="kicker">רצף</div><div class="big">' + ltr(String(stats.streak || 0)) + '</div></div>' +
      '</div>' +
      '<section class="card"><h2>תזונה ושינה</h2>' +
      '<p>חלבון: ' + nutr.hits + ' מתוך ' + nutr.days + ' ימים (' + Math.round((nutr.rate || 0) * 100) + '%)</p>' +
      '<p class="water-summary">' + waterIcon(vesselOf(state()).kind, 'inline') + ' מים: ' + (nutr.waterHits || 0) + ' מתוך ' + nutr.days + ' ימים ביעד</p>' +
      '<p>שינה ממוצעת: ' + (stats.sleepAvg != null ? stats.sleepAvg.toFixed(1) + ' שעות' : 'אין נתונים') + '</p>' +
      '<p>התאוששות ממוצעת: ' + (stats.recoveryAvg != null ? Math.round(stats.recoveryAvg) + '%' : 'אין נתונים') + '</p>' +
      '<p>רצף בסוף השבוע: ' + stats.streak + ' ימים</p>' +
      '</section>' +
      '<section class="card"><h2>שיאים שנשברו</h2><ul class="summary-list">' + prList + '</ul></section>' +
      '<section class="card"><h2>תרגילים שנתקעו</h2><ul class="summary-list">' + stalled + '</ul></section>' +
      '<section class="card"><h2>שרירים שהוזנחו</h2><ul class="summary-list">' + neglected + '</ul></section>' +
      '<section class="card"><h2>המלצות לשבוע הבא</h2><ul class="tips">' + tips + '</ul></section>' +
      '<button type="button" class="btn primary wide" data-action="share-summary">שיתוף הסיכום</button>' +
      '<div class="share-preview-wrap card"><p class="kicker">תצוגה לשיתוף</p><canvas id="summary-canvas" width="1080" height="1920"></canvas></div>';
  }

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
    const words = String(text || '').split(' ');
    let line = '';
    const lines = [];
    words.forEach(function (word) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else line = test;
    });
    if (line) lines.push(line);
    lines.forEach(function (ln, i) { ctx.fillText(ln, x, y + i * lineHeight); });
    return lines.length * lineHeight;
  }

  function paintSummaryCanvas(canvas, stats) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b1028');
    bg.addColorStop(1, '#0c0714');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(211,107,255,0.18)';
    ctx.beginPath(); ctx.arc(900, -40, 420, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,61,206,0.10)';
    ctx.beginPath(); ctx.arc(120, 1800, 380, 0, Math.PI * 2); ctx.fill();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#b49cc8';
    ctx.font = '600 36px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    ctx.fillText('Stride', w - 80, 110);
    ctx.fillStyle = '#f3eaff';
    ctx.font = '800 86px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    ctx.fillText(stats.kind === 'partial' ? 'השבוע עד כה' : 'סיכום שבועי', w - 80, 210);
    ctx.fillStyle = '#d36bff';
    ctx.font = '600 36px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    ctx.fillText(root.FitSummary.formatRange(stats), w - 80, 270);
    function tile(x, y, label, value) {
      ctx.fillStyle = '#1b1028';
      roundRect(ctx, x, y, 440, 200, 32);
      ctx.fill();
      ctx.strokeStyle = 'rgba(200,120,255,0.28)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#b49cc8';
      ctx.font = '600 30px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(label, x + 400, y + 60);
      ctx.fillStyle = '#f3eaff';
      ctx.font = '800 56px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
      ctx.fillText(String(value), x + 400, y + 140);
    }
    tile(80, 340, 'אימונים', stats.workouts);
    tile(560, 340, 'שיאים', (stats.prs || []).length);
    tile(80, 570, 'נפח מול שבוע קודם', changeShort(stats.volumeChange));
    tile(560, 570, 'רצף', stats.streak || 0);
    // nutrition + streak
    ctx.fillStyle = '#1b1028';
    roundRect(ctx, 80, 810, 920, 260, 32); ctx.fill();
    ctx.strokeStyle = 'rgba(200,120,255,0.28)'; ctx.stroke();
    ctx.fillStyle = '#f3eaff';
    ctx.font = '700 40px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    const nutr = stats.nutrition || { hits: 0, days: 0 };
    ctx.fillText('חלבון ' + nutr.hits + '/' + nutr.days + '  ·  רצף ' + stats.streak, w - 120, 890);
    ctx.fillStyle = '#b49cc8';
    ctx.font = '600 32px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    const sleep = stats.sleepAvg != null ? ('שינה ' + stats.sleepAvg.toFixed(1) + ' שע׳') : 'אין שינה מתועדת';
    const rec = stats.recoveryAvg != null ? ('התאוששות ' + Math.round(stats.recoveryAvg) + '%') : 'אין התאוששות';
    ctx.fillText(sleep + '  ·  ' + rec, w - 120, 970);
    // tips
    ctx.fillStyle = '#f3eaff';
    ctx.font = '800 44px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    ctx.fillText('המלצות', w - 80, 1160);
    let y = 1220;
    ctx.font = '600 34px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    (stats.tips || []).forEach(function (tip) {
      ctx.fillStyle = '#d36bff';
      ctx.fillText('●', w - 80, y);
      ctx.fillStyle = '#f3eaff';
      const used = wrapCanvasText(ctx, tip.text, w - 130, y, 860, 48);
      y += Math.max(used, 48) + 28;
    });
    ctx.fillStyle = '#806894';
    ctx.font = '600 28px "Noto Sans Hebrew","Arial Hebrew",sans-serif';
    ctx.fillText('heziyaffe.github.io/fit-tracker', w - 80, h - 80);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function paintSummaryPreview() {
    const canvas = document.getElementById('summary-canvas');
    if (!canvas || !root.FitSummary) return;
    const stats = summaryStats(state());
    if (stats) paintSummaryCanvas(canvas, stats);
  }

  function shareSummary() {
    const stats = summaryStats(state());
    if (!stats) { toast('אין סיכום לשיתוף'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    paintSummaryCanvas(canvas, stats);
    const text = root.FitSummary.shareText(stats);
    canvas.toBlob(function (blob) {
      if (!blob) return;
      const file = new File([blob], 'fit-weekly.png', { type: 'image/png' });
      const tryShare = function () {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          return navigator.share({ files: [file], title: 'סיכום שבועי', text: text });
        }
        if (navigator.share) return navigator.share({ title: 'סיכום שבועי', text: text });
        return Promise.reject();
      };
      Promise.resolve()
        .then(tryShare)
        .catch(function (err) {
          if (err && err.name === 'AbortError') return;
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'fit-weekly.png';
          a.click();
          toast('התמונה ירדה. אפשר לשתף אותה מהגלריה.');
        });
    }, 'image/png');
  }

  function renderExerciseLibrary(s) {
    const items = E.exerciseIndex(s);
    if (!items.length) return '';
    const sort = ui.exerciseSort || 'recent';
    items.sort(function (a, b) {
      if (sort === 'freq') return b.sessions - a.sessions || b.lastDate.localeCompare(a.lastDate);
      return b.lastDate.localeCompare(a.lastDate) || b.sessions - a.sessions;
    });
    const rows = items.map(function (it) {
      const last = it.last || {};
      const bits = [];
      const bw = isBwEx(last, it.name);
      const st = isStaticEx(last, it.name);
      if (st && (last.sets || last.secs)) bits.push((last.sets || '?') + '×' + formatSecs(last.secs || last.secsMax || 0));
      else if (last.sets || last.reps) bits.push((last.sets || '?') + '×' + (last.reps || '?'));
      if (bw) bits.push(loadLabel(last.weight, true));
      else if (last.weight) bits.push(last.weight + ' ק״ג');
      return '<button type="button" class="list-item" data-action="open-exercise" data-name="' + esc(it.name) + '">' +
        '<div class="meta">' + esc(E.formatDay(it.lastDate)) + ' · ' + it.sessions + ' אימונים</div>' +
        '<div class="title">' + esc(it.name) + ' ' + staticBadge(last, it.name) + ' ' + bwBadge(last, it.name) + '</div>' +
        (bits.length ? '<div class="sub">אחרון: ' + esc(bits.join(' · ')) + '</div>' : '') +
        '</button>';
    }).join('');
    return '<div class="section-title"><h2>תרגילים</h2>' +
      '<span class="sort-tabs">' +
      '<button type="button" class="linkish' + (sort === 'recent' ? ' on' : '') + '" data-action="ex-sort" data-sort="recent">אחרונים</button>' +
      ' · ' +
      '<button type="button" class="linkish' + (sort === 'freq' ? ' on' : '') + '" data-action="ex-sort" data-sort="freq">לפי תדירות</button>' +
      '</span></div>' +
      '<p class="hp-legend" style="margin-top:-4px;margin-bottom:8px">לחצו על תרגיל כדי לראות התקדמות ושיאים.</p>' +
      '<div class="list">' + rows + '</div>';
  }

  function renderExerciseDetail() {
    const name = ui.exerciseName;
    const s = state();
    const sessions = E.sessionsForExercise(s, name);
    if (!sessions.length) {
      return '<header class="page-head"><button type="button" class="btn" data-action="close-exercise">חזרה</button><h1>' + esc(name || 'תרגיל') + '</h1></header>' +
        '<div class="empty card"><p>אין עדיין סטים לתרגיל הזה.</p></div>';
    }
    const stats = E.exerciseStats(sessions);
    const list = stats.sessions;
    const labels = list.map(function (sess) {
      return E.parseISO(sess.date).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' });
    });
    const marks = list.map(function (sess) { return !!sess.isPR; });
    const daysSince = stats.daysSinceLastPR;
    const sinceText = daysSince == null ? 'אין שיא עדיין' : (daysSince === 0 ? 'היום' : (daysSince === 1 ? 'אתמול' : daysSince + ' ימים'));
    const rate = (stats.prPerWeek * 10) / 10;
    const rateTxt = (Math.round(stats.prPerWeek * 10) / 10).toString();
    const pctTxt = Math.round(stats.prSessionPct * 100);

    const st = !!(stats.static || (E.isStaticName && E.isStaticName(name)));
    const bw = !!(stats.bodyweight || (E.isBodyweightName && E.isBodyweightName(name)));
    const hasBodyKg = list.some(function (sess) { return sess.bodyWeightUsed > 0; });
    const hasAdded = list.some(function (sess) { return (sess.topWeight || 0) > 0; });
    const table = st
      ? '<p class="kicker">השיא הנוכחי: ' + formatSecs(stats.currentMaxHold || 0) + '.</p>'
      : (stats.bestReps.length
      ? '<div class="reps-table">' + stats.bestReps.map(function (row) {
          return '<div class="reps-row"><span>' + esc(loadLabel(row.weight, row.bodyweight || bw)) + '</span><strong>' + row.reps + ' חזרות</strong><span class="muted">' + esc(E.formatDay(row.date)) + '</span></div>';
        }).join('') + '</div>'
      : '<p class="kicker">אין עדיין נתוני חזרות.</p>');

    const history = list.slice().reverse().map(function (sess) {
      const rowBits = (sess.rows || []).map(function (e) {
        if (st || isStaticEx(e, name)) {
          const hold = e.secs || sess.maxHold || 0;
          return (e.sets || '?') + '×' + formatSecs(hold) + (e.weight ? ' · ' + loadLabel(e.weight, bw || isBwEx(e, name)) : '');
        }
        return (e.sets || '?') + '×' + (e.reps || '?') + ' · ' + loadLabel(e.weight, bw || isBwEx(e, name));
      }).join(' · ');
      const sub = st
        ? ('שיא ' + formatSecs(sess.maxHold || 0) + ' · סה״כ ' + formatSecs(sess.totalSecs || 0))
        : (bw
        ? ('שיא ' + (sess.maxReps || 0) + ' חזרות · סה״כ ' + (sess.totalReps || 0) + (hasBodyKg ? ' · נפח ' + ltr(String(Math.round(sess.volume))) : ''))
        : ('נפח ' + ltr(String(Math.round(sess.volume))) + ' · 1RM משוער ' + ltr((Math.round(sess.e1rm * 10) / 10) + ' ק״ג')));
      return '<div class="list-item">' +
        '<div class="meta">' + esc(E.formatDayLong(sess.date)) + (sess.isPR ? ' ' + prTags(sess.prTypes) : (sess.isBaseline ? ' <span class="pr-tag dim">בסיס</span>' : '')) + '</div>' +
        '<div class="title">' + esc(rowBits) + '</div>' +
        '<div class="sub">' + sub + '</div>' +
        '</div>';
    }).join('');

    const charts = st
      ? ('<section class="card"><h2>שיא החזקה</h2>' +
        Charts.lineChart({ labels: labels, values: list.map(function (sess) { return sess.maxHold || 0; }), marks: marks, color: '#d36bff', tighten: true, aria: 'שיא החזקה' }) +
        '<p class="hp-legend">השיא הנוכחי: ' + formatSecs(stats.currentMaxHold || 0) + '. נקודה צהובה = שיא.</p></section>' +
        '<section class="card"><h2>סה״כ זמן לאימון</h2>' +
        Charts.barChart({ labels: labels, values: list.map(function (sess) { return sess.totalSecs || 0; }), marks: marks, color: '#8ab4ff', aria: 'סה״כ זמן', height: 170 }) +
        '</section>' +
        (hasAdded ? ('<section class="card"><h2>תוספת משקל</h2>' +
          Charts.lineChart({ labels: labels, values: list.map(function (sess) { return sess.topWeight || 0; }), marks: marks, color: '#ffb14a', tighten: true, aria: 'תוספת משקל' }) +
          '</section>') : ''))
      : (bw
      ? ('<section class="card"><h2>שיא חזרות בסט</h2>' +
        Charts.lineChart({ labels: labels, values: list.map(function (sess) { return sess.maxReps || 0; }), marks: marks, color: '#d36bff', tighten: true, aria: 'שיא חזרות בסט' }) +
        '<p class="hp-legend">השיא הנוכחי: ' + (stats.currentMaxReps || 0) + ' חזרות. נקודה צהובה = שיא.</p></section>' +
        '<section class="card"><h2>סה״כ חזרות לאימון</h2>' +
        Charts.barChart({ labels: labels, values: list.map(function (sess) { return sess.totalReps || 0; }), marks: marks, color: '#8ab4ff', aria: 'סה״כ חזרות', height: 170 }) +
        '</section>' +
        (hasAdded ? ('<section class="card"><h2>תוספת משקל</h2>' +
          Charts.lineChart({ labels: labels, values: list.map(function (sess) { return sess.topWeight || 0; }), marks: marks, color: '#ffb14a', tighten: true, aria: 'תוספת משקל' }) +
          '<p class="hp-legend">משקל נוסף מעבר למשקל הגוף, למשל חגורת משקולות.</p></section>') : '') +
        (hasBodyKg ? ('<section class="card"><h2>נפח (משקל גוף + תוספת)</h2>' +
          Charts.barChart({ labels: labels, values: list.map(function (sess) { return sess.volume; }), marks: marks, color: '#ffb14a', aria: 'נפח', height: 170 }) +
          '<p class="hp-legend">נפח = חזרות × (משקל גוף באותו יום + תוספת).</p></section>') : ''))
      : ('<section class="card"><h2>נפח כולל לאימון</h2>' +
        Charts.barChart({ labels: labels, values: list.map(function (sess) { return sess.volume; }), marks: marks, color: '#8ab4ff', aria: 'נפח כולל', height: 170 }) +
        '<p class="hp-legend">נפח = סטים × חזרות × משקל. נקודה צהובה / עמודה צהובה = שיא.</p></section>' +
        '<section class="card"><h2>משקל בסט הכבד</h2>' +
        Charts.lineChart({ labels: labels, values: list.map(function (sess) { return sess.topWeight; }), marks: marks, color: '#d36bff', tighten: true, aria: 'משקל בסט הכבד' }) +
        '</section>' +
        '<section class="card"><h2>1RM משוער (Epley)</h2>' +
        Charts.lineChart({ labels: labels, values: list.map(function (sess) { return Math.round(sess.e1rm * 10) / 10; }), marks: marks, color: '#ffb14a', tighten: true, aria: '1RM משוער' }) +
        '<p class="hp-legend">נוסחת Epley: משקל × (1 + חזרות/30). השיא הנוכחי: ' + ltr((Math.round(stats.currentMaxE1rm * 10) / 10) + ' ק״ג') + '.</p></section>'));

    return '<header class="page-head">' +
      '<button type="button" class="btn" data-action="close-exercise">חזרה</button>' +
      '<h1>' + esc(name) + ' ' + staticBadge({ static: st }, name) + ' ' + (bw ? '<span class="bw-badge">משקל גוף</span>' : '') + '</h1></header>' +

      '<div class="stats-grid">' +
      '<div class="metric-pill"><div class="label">שיאים סה״כ</div><div class="value">' + stats.totalPRs + '</div></div>' +
      '<div class="metric-pill"><div class="label">שיאים ב־30 יום</div><div class="value">' + stats.prLast30 + '</div></div>' +
      '<div class="metric-pill"><div class="label">שיאים לשבוע</div><div class="value">' + ltr(rateTxt) + '</div></div>' +
      '<div class="metric-pill"><div class="label">% אימונים עם שיא</div><div class="value">' + pctTxt + '<span class="unit">%</span></div></div>' +
      '<div class="metric-pill"><div class="label">ימים מאז שיא</div><div class="value">' + esc(sinceText) + '</div></div>' +
      '<div class="metric-pill"><div class="label">' + (st ? 'שיא החזקה' : (bw ? 'שיא חזרות' : 'אימונים')) + '</div><div class="value">' + (st ? esc(formatSecs(stats.currentMaxHold || 0)) : (bw ? (stats.currentMaxReps || 0) : stats.totalSessions)) + '</div></div>' +
      '</div>' +
      charts +
      (st ? '' : '<section class="card"><h2>' + (bw ? 'שיא חזרות לפי עומס' : 'שיא חזרות לפי משקל') + '</h2>' + table + '</section>') +
      '<div class="section-title"><h2>היסטוריית אימונים</h2></div>' +
      '<div class="list">' + history + '</div>';
  }


  // ---------- v64: body profile, onboarding, auto/manual targets ----------
  const ONBOARD_SEEN_KEY = 'hazi-fit-onboard-seen';
  const TGT_LABEL = { calories: 'קלוריות', protein: 'חלבון', fat: 'שומן', carbs: 'פחמימות', water: 'מים' };
  const TGT_UNIT = { calories: 'קק״ל', protein: 'גרם', fat: 'גרם', carbs: 'גרם', water: 'מ״ל' };
  const SEX_OPTS = [{ id: 'm', label: 'גבר' }, { id: 'f', label: 'אישה' }, { id: 'x', label: 'מעדיף לא לציין' }];

  function onboardSeen() { try { return localStorage.getItem(ONBOARD_SEEN_KEY) === '1'; } catch (e) { return false; } }
  function markOnboardSeen() { try { localStorage.setItem(ONBOARD_SEEN_KEY, '1'); } catch (e) { /* ignore */ } }

  // a brand-new user: nothing logged, no profile, not in demo, not signed in (a
  // signed-in device may be about to pull its data), and the flow was not shown before
  function isFreshUser(s) {
    if (Store.isDemoMode() || signedInNow() || onboardSeen()) return false;
    if (s.settings && s.settings.profile) return false;
    return ['workouts', 'nutrition', 'foodLog', 'weights', 'metrics', 'measures', 'templates', 'programs', 'menus', 'dayMenus'].every(function (k) {
      return !(s[k] && s[k].length);
    });
  }

  function draftFromState(s) {
    const p = (s.settings && s.settings.profile) || {};
    const lw = Store.latestWeight();
    const year = new Date().getFullYear();
    return {
      sex: p.sex || '',
      age: Number(p.birthYear) > 1900 ? String(year - Number(p.birthYear)) : '',
      heightCm: p.heightCm ? String(p.heightCm) : '',
      weightKg: lw ? String(lw.weight) : '',
      activity: p.activity || '',
      goal: p.goal || '',
      pace: p.pace || 'normal'
    };
  }
  function draftProfile(d) {
    return { sex: d.sex, birthYear: new Date().getFullYear() - (Number(d.age) || 0), heightCm: Number(d.heightCm) || 0, activity: d.activity, goal: d.goal, pace: d.pace };
  }
  function draftTargets(d) {
    return E.computeBodyTargets(draftProfile(d), Number(d.weightKg) || 0);
  }
  // all targets as if every one were in auto mode (what a profile would compute)
  function autoTargetsOf(s) {
    const set = Object.assign({}, s.settings, { targetMode: { calories: 'auto', protein: 'auto', fat: 'auto', carbs: 'auto', water: 'auto' } });
    return E.nutritionTargets({ settings: set, weights: s.weights });
  }

  function startOnboarding(mode) {
    const s = state();
    ui.onboard = { mode: mode, step: 1, draft: draftFromState(s), err: '', pick: null };
    ui.tab = 'home';
    ui.view = null;
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function endOnboarding() {
    ui.onboard = null;
    markOnboardSeen();
    render();
    try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
  }
  function readOnboardInputs() {
    const ob = ui.onboard;
    if (!ob) return;
    [['ob-age', 'age'], ['ob-height', 'heightCm'], ['ob-weight', 'weightKg']].forEach(function (x) {
      const el = document.getElementById(x[0]);
      if (el) ob.draft[x[1]] = el.value;
    });
  }
  function validateStep1(d) {
    const age = Number(d.age), h = Number(d.heightCm), w = Number(d.weightKg);
    if (!d.sex) return 'בחרו מין (נדרש לנוסחת החישוב)';
    if (!(age >= 14 && age <= 90)) return 'גיל בין 14 ל-90';
    if (!(h >= 120 && h <= 230)) return 'גובה בין 120 ל-230 ס״מ';
    if (!(w >= 30 && w <= 300)) return 'משקל בין 30 ל-300 ק״ג';
    return '';
  }

  function segChips(key, opts, cur, action) {
    return '<div class="chips ob-chips" role="group">' + opts.map(function (o) {
      return '<button type="button" class="chip' + (cur === o.id ? ' active' : '') + '" aria-pressed="' + (cur === o.id) + '" data-action="' + action + '" data-key="' + key + '" data-value="' + o.id + '">' + esc(o.label) + '</button>';
    }).join('') + '</div>';
  }

  function targetRowsHtml(t, cls) {
    return ['calories', 'protein', 'fat', 'carbs'].map(function (k) {
      return '<div class="ob-tgt"><span>' + TGT_LABEL[k] + '</span><strong>' + ltr(String(t[k])) + ' <span class="unit">' + TGT_UNIT[k] + '</span></strong></div>';
    }).join('');
  }

  function renderOnboarding() {
    const ob = ui.onboard;
    const d = ob.draft;
    const total = 3;
    const dots = '<div class="ob-dots" aria-label="שלב ' + ob.step + ' מתוך ' + total + '">' +
      [1, 2, 3].map(function (i) { return '<i class="' + (i === ob.step ? 'on' : (i < ob.step ? 'done' : '')) + '"></i>'; }).join('') + '</div>';
    const head = '<div class="ob-head"><div class="kicker">שלב ' + ob.step + ' מתוך ' + total + '</div>' +
      '<button type="button" class="linkish ob-skip" data-action="ob-skip">' + (ob.mode === 'new' ? 'אחר כך' : 'ביטול') + '</button></div>' + dots;
    const err = ob.err ? '<p class="ob-err" role="alert">' + esc(ob.err) + '</p>' : '';
    let body = '';
    if (ob.step === 1) {
      body = '<h1>קצת עליך</h1><p class="hp-legend">כדי לחשב כמה קלוריות וחלבון מתאימים לך. הנתונים נשמרים אצלך ואפשר לשנות בכל רגע בהגדרות.</p>' +
        '<div class="field"><span>מין</span>' + segChips('sex', SEX_OPTS, d.sex, 'ob-set') + '</div>' +
        '<label class="field"><span>גיל</span><input type="number" id="ob-age" min="14" max="90" step="1" inputmode="numeric" value="' + esc(d.age) + '" /></label>' +
        '<label class="field"><span>גובה (ס״מ)</span><input type="number" id="ob-height" min="120" max="230" step="1" inputmode="numeric" value="' + esc(d.heightCm) + '" /></label>' +
        '<label class="field"><span>משקל (ק״ג)</span><input type="number" id="ob-weight" min="30" max="300" step="0.1" inputmode="decimal" value="' + esc(d.weightKg) + '" /></label>' +
        err + '<div class="btn-row ob-actions"><button type="button" class="btn primary" data-action="ob-next">המשך</button></div>';
    } else if (ob.step === 2) {
      body = '<h1>פעילות ומטרה</h1>' +
        '<div class="field"><span>רמת פעילות</span><div class="ob-acts">' + (C.PROFILE_ACTIVITY || []).map(function (a) {
          return '<button type="button" class="ob-act' + (d.activity === a.id ? ' active' : '') + '" aria-pressed="' + (d.activity === a.id) + '" data-action="ob-set" data-key="activity" data-value="' + a.id + '"><strong>' + esc(a.label) + '</strong><span>' + esc(a.desc) + '</span></button>';
        }).join('') + '</div></div>' +
        '<div class="field"><span>מטרה</span>' + segChips('goal', C.PROFILE_GOALS, d.goal, 'ob-set') + '</div>' +
        (d.goal && d.goal !== 'maintain' ? '<div class="field"><span>קצב</span>' + segChips('pace', C.PROFILE_PACES, d.pace, 'ob-set') + '</div>' : '') +
        err + '<div class="btn-row ob-actions"><button type="button" class="btn" data-action="ob-back">חזרה</button><button type="button" class="btn primary" data-action="ob-next">חישוב יעדים</button></div>';
    } else {
      const t = draftTargets(d);
      if (!t) {
        body = '<h1>היעדים שלך</h1><p class="ob-err">חסרים נתונים לחישוב.</p><div class="btn-row ob-actions"><button type="button" class="btn" data-action="ob-back">חזרה</button></div>';
      } else {
        const s = state();
        let cmp = '';
        if (ob.mode === 'existing') {
          const cur = E.nutritionTargets(s);
          if (!ob.pick) {
            ob.pick = {};
            ['calories', 'protein', 'fat', 'carbs', 'water'].forEach(function (k) { ob.pick[k] = !cur.manual[k]; });
          }
          cmp = '<div class="ob-cmp"><div class="ob-cmp-h"><span></span><span>עכשיו</span><span>חדש</span><span>לאמץ</span></div>' +
            ['calories', 'protein', 'fat', 'carbs', 'water'].map(function (k) {
              const hasCur = k !== 'calories' || cur.manual.calories || cur.hasProfile;
              const fmt = function (v) { return k === 'water' ? E.formatLiters(v) + ' ל׳' : String(v); };
              const curTxt = hasCur ? fmt(cur[k]) : '—';
              return '<div class="ob-cmp-r"><span>' + TGT_LABEL[k] + (cur.manual[k] ? ' <em>ידני</em>' : '') + '</span><span dir="ltr">' + esc(curTxt) + '</span><strong dir="ltr">' + esc(fmt(t[k])) + '</strong>' +
                '<label class="ob-pick"><input type="checkbox" data-action="ob-pick" data-key="' + k + '"' + (ob.pick[k] ? ' checked' : '') + ' aria-label="לאמץ ' + TGT_LABEL[k] + '" /></label></div>';
            }).join('') +
            '</div><p class="hp-legend">יעד שסימנתם בעבר ידנית נשאר כמו שהוא אלא אם תסמנו «לאמץ».</p>';
        } else {
          cmp = '<div class="ob-tgts">' + targetRowsHtml(t) + '<div class="ob-tgt"><span>מים</span><strong>' + ltr(E.formatLiters(t.water) + ' ל׳') + '</strong></div></div>';
        }
        const adj = t.adjustPct ? (t.adjustPct > 0 ? '+' : '−') + Math.abs(t.adjustPct) + '%' : 'ללא התאמה';
        body = '<h1>היעדים שלך</h1>' +
          cmp +
          '<p class="hp-legend">חושב לפי נוסחת Mifflin-St Jeor: BMR ' + ltr(String(t.bmr)) + ' × פעילות ' + ltr(String(t.factor)) + ' = ' + ltr(String(t.tdee)) + ' קק״ל ליום, ' + esc(adj) + ' לפי המטרה. חלבון ' + ltr(String(t.proteinPerKg)) + ' ג׳ לק״ג, שומן כ-27% מהקלוריות, פחמימות — השאר. היעדים מתעדכנים לבד כשהמשקל משתנה, ואפשר לקבוע יעד ידני בהגדרות.</p>' +
          '<div class="btn-row ob-actions"><button type="button" class="btn" data-action="ob-back">חזרה</button><button type="button" class="btn primary" data-action="ob-confirm">אישור</button></div>';
      }
    }
    return '<section class="ob" aria-label="הפרופיל שלי">' + head + body + '</section>';
  }

  function obConfirm() {
    const ob = ui.onboard;
    if (!ob) return;
    const d = ob.draft;
    const t = draftTargets(d);
    if (!t) return;
    const before = E.nutritionTargets(state());
    const pick = ob.mode === 'existing' && ob.pick ? ob.pick : null;
    Store.setProfile({ sex: d.sex, birthYear: new Date().getFullYear() - Number(d.age), heightCm: Number(d.heightCm), activity: d.activity, goal: d.goal, pace: d.goal === 'maintain' ? 'normal' : d.pace });
    Store.setProfileWeight(Number(d.weightKg));
    ['calories', 'protein', 'fat', 'carbs', 'water'].forEach(function (k) {
      if (!pick) { if (!before.manual[k]) Store.setTarget(k, 'auto'); return; }
      if (pick[k]) Store.setTarget(k, 'auto');
      else if (!before.manual[k]) {
        // declined: keep today's number as a manual target (a hidden calorie target stays automatic)
        const keep = before[k];
        if (keep > 0 && !(k === 'calories' && !before.hasProfile)) Store.setTarget(k, 'manual', keep);
        else Store.setTarget(k, 'auto');
      }
    });
    Store.dismissProfileCard(true);
    ui.onboard = null;
    markOnboardSeen();
    render();
    toast('הפרופיל נשמר · היעדים עודכנו');
  }

  function renderProfileCard(s) {
    if (Store.isDemoMode() || ui.onboard) return '';
    if (E.profileComplete(s) || (s.settings && s.settings.profileCardDismissed)) return '';
    return '<section class="card profile-card" aria-label="השלמת פרופיל">' +
      '<button type="button" class="dismiss" data-action="profile-card-dismiss" aria-label="הסתרה">×</button>' +
      '<h2>השלם פרופיל כדי לקבל יעדים מדויקים</h2>' +
      '<p class="hp-legend">גיל, גובה, משקל ומטרה — ואחשב קלוריות, חלבון, שומן ופחמימות במקום ברירות מחדל.</p>' +
      '<button type="button" class="btn primary wide" data-action="ob-start">השלמת פרופיל</button></section>';
  }

  // «הפרופיל שלי» in settings: every field editable at any time
  function renderProfileSettings(s) {
    const set = s.settings || {};
    const p = set.profile || {};
    const lw = Store.latestWeight();
    const year = new Date().getFullYear();
    const age = Number(p.birthYear) > 1900 ? year - Number(p.birthYear) : '';
    const bt = E.bodyTargets(s);
    const actList = C.PROFILE_ACTIVITY || [];
    const info = bt
      ? '<p class="hp-legend">BMR ' + ltr(String(bt.bmr)) + ' · צריכה יומית (TDEE) ' + ltr(String(bt.tdee)) + ' קק״ל · היעדים האוטומטיים מתעדכנים כשהמשקל משתנה.</p>'
      : '<p class="hp-legend">מלאו מין, גיל, גובה, משקל, פעילות ומטרה כדי לחשב יעדים אוטומטית.</p>';
    return '<section class="card profile-settings" id="my-profile"><h2>הפרופיל שלי</h2>' +
      '<div class="field"><span>מין</span>' + segChips('sex', SEX_OPTS, p.sex || '', 'profile-set') + '</div>' +
      '<div class="prof-grid">' +
      '<label class="field"><span>גיל</span><input type="number" min="14" max="90" step="1" inputmode="numeric" data-action="profile-field" data-key="age" value="' + esc(age) + '" /></label>' +
      '<label class="field"><span>גובה (ס״מ)</span><input type="number" min="120" max="230" step="1" inputmode="numeric" data-action="profile-field" data-key="heightCm" value="' + esc(p.heightCm || '') + '" /></label>' +
      '<label class="field"><span>משקל (ק״ג)</span><input type="number" min="30" max="300" step="0.1" inputmode="decimal" data-action="profile-field" data-key="weightKg" value="' + esc(lw ? lw.weight : '') + '" /></label>' +
      '</div>' +
      '<label class="field"><span>רמת פעילות</span><select data-action="profile-field" data-key="activity">' +
      '<option value=""' + (p.activity ? '' : ' selected') + '>בחירה</option>' +
      actList.map(function (a) { return '<option value="' + a.id + '"' + (p.activity === a.id ? ' selected' : '') + '>' + esc(a.label + ' — ' + a.desc) + '</option>'; }).join('') +
      '</select></label>' +
      '<div class="field"><span>מטרה</span>' + segChips('goal', C.PROFILE_GOALS, p.goal || '', 'profile-set') + '</div>' +
      (p.goal && p.goal !== 'maintain' ? '<div class="field"><span>קצב</span>' + segChips('pace', C.PROFILE_PACES, p.pace || 'normal', 'profile-set') + '</div>' : '') +
      info + '</section>';
  }

  function tgtBadge(nt, key) {
    if (nt.manual[key]) return '<span class="tgt-badge manual">ידני</span>';
    if (nt.hasProfile) return '<span class="tgt-badge auto">אוטומטי</span>';
    return key === 'protein' ? '<span class="tgt-badge def">ברירת מחדל</span>' : '';
  }
  function tgtResetLink(nt, key) {
    return nt.manual[key] ? ' <button type="button" class="linkish tgt-reset" data-action="target-auto" data-key="' + key + '">חזרה לחישוב אוטומטי</button>' : '';
  }

  // the four macro targets: computed value + «אוטומטי» badge, or the typed value + «ידני»
  function renderTargetRows(s) {
    const nt = E.nutritionTargets(s);
    const auto = autoTargetsOf(s);
    const shown = function (k) {
      if (nt.manual[k]) return nt[k];
      if (k === 'protein' || nt.hasProfile) return nt[k];
      return '';
    };
    const rows = [
      ['calories', 'יעד קלוריות יומי', 'קק״ל', 50, 'calories'],
      ['protein', 'יעד חלבון יומי', 'גרם', 5, 'protein'],
      ['fat', 'יעד שומן יומי', 'גרם', 5, 'fat'],
      ['carbs', 'יעד פחמימות יומי', 'גרם', 5, 'carbs']
    ];
    return rows.map(function (r) {
      const k = r[0];
      let desc;
      if (nt.manual[k]) desc = nt.hasProfile ? 'ידני · לפי הפרופיל: ' + auto[k] : 'ידני';
      else if (nt.hasProfile) desc = 'לפי הפרופיל';
      else if (k === 'calories') desc = 'אופציונלי — השאירו ריק כדי להסתיר, או מלאו פרופיל לחישוב אוטומטי';
      else if (k === 'protein') desc = 'ברירת מחדל 150 · מלאו פרופיל לחישוב לפי משקל ומטרה';
      else desc = 'ריק = לפי הקלוריות והחלבון (' + nt[k] + ')';
      return '<div class="setting tgt-row" data-key="' + k + '"><div class="grow"><div>' + r[1] + ' ' + tgtBadge(nt, k) + '</div><div class="desc">' + esc(r[2]) + ' · ' + esc(desc) + tgtResetLink(nt, k) + '</div></div>' +
        '<input type="number" min="1" step="' + r[3] + '" inputmode="numeric" data-action="target-input" data-key="' + k + '" value="' + esc(shown(k)) + '" placeholder="' + (k === 'calories' ? 'אין' : nt[k]) + '" aria-label="' + esc(r[1]) + '" style="width:90px" /></div>';
    }).join('');
  }

  function renderWaterSettings(s) {
    const set = s.settings || {};
    const v = vesselOf(s);
    const goal = E.waterTarget(s);
    const presets = ((C.WATER_VESSEL_PRESETS || {})[v.kind] || []).slice();
    const isCustom = presets.indexOf(v.ml) === -1;
    const presetChips = presets.map(function (ml) {
      return '<button type="button" class="chip' + (v.ml === ml ? ' active' : '') + '" data-action="set-vessel-ml" data-ml="' + ml + '">' + ml + ' מ״ל</button>';
    }).join('') +
      '<button type="button" class="chip' + (isCustom ? ' active' : '') + '" data-action="vessel-custom">מותאם</button>';
    return '<section class="card"><h2>מים</h2>' +
      '<div class="water-preview">' +
      '<div class="today-ico water-ico-wrap large">' + waterIcon(v.kind) + '</div>' +
      '<div><div class="label">כלי השתייה</div><div class="value">' + esc(v.label) + ' של ' + v.ml + ' מ״ל</div></div></div>' +
      '<div class="chips" style="margin:10px 0">' +
      '<button type="button" class="chip' + (v.kind === 'cup' ? ' active' : '') + '" data-action="set-water-vessel" data-kind="cup">כוס</button>' +
      '<button type="button" class="chip' + (v.kind === 'bottle' ? ' active' : '') + '" data-action="set-water-vessel" data-kind="bottle">בקבוק</button>' +
      '</div>' +
      '<div class="field"><span>נפח הכלי</span><div class="chips">' + presetChips + '</div></div>' +
      '<label class="field"><span>נפח מותאם (מ״ל)</span>' +
      '<input type="number" min="50" step="50" inputmode="numeric" data-action="setting-vessel-ml" value="' + v.ml + '" /></label>' +
      (function () { const nt = E.nutritionTargets(s); return '<div class="setting"><div class="grow"><div>יעד מים יומי ' + tgtBadge(nt, 'water') + '</div><div class="desc">מוצג בליטרים' + (nt.hasProfile && !nt.manual.water ? ' · לפי המשקל והפעילות' : '') + tgtResetLink(nt, 'water') + '</div></div>'; })() +
      '<div class="stepper">' +
      '<button type="button" data-action="step-water-goal" data-delta="-250" aria-label="הורדה">−</button>' +
      '<div class="num">' + ltr(E.formatLiters(goal) + ' ל׳') + '</div>' +
      '<button type="button" data-action="step-water-goal" data-delta="250" aria-label="העלאה">+</button>' +
      '</div></div></section>';
  }

  function renderSettings() {
    const s = state();
    const set = s.settings;
    const lastW = Store.latestWeight();
    const demoCard = Store.isDemoMode()
      ? '<section class="card demo-cta"><h2>מצב דמו</h2><p class="hp-legend" style="margin-bottom:12px">מוצגים נתוני הדגמה. הנתונים האמיתיים שמורים בנפרד ולא הוחלפו.</p>' +
        '<button type="button" class="btn wide" data-action="exit-demo">צא ממצב דמו</button></section>'
      : signedInNow() ? '' : '<section class="card demo-cta"><h2>נתוני דמו</h2><p class="hp-legend" style="margin-bottom:12px">טעינת הדמו לא מוחקת ולא דורסת את הנתונים האמיתיים. אפשר לצאת בכל רגע.</p>' +
        '<button type="button" class="btn primary wide" data-action="enter-demo">טען נתוני דמו</button></section>';
    const themePref = getThemePref();
    const themeCard = '<section class="card"><h2>מראה</h2>' +
      '<div class="setting"><div class="grow"><div>ערכת נושא</div><div class="desc">כהה בסגנון Royal Violet, או בהיר עם אותם מבטאים</div></div>' +
      '<div class="theme-switch">' +
      '<button type="button" class="chip' + (themePref === 'system' ? ' active' : '') + '" data-action="set-theme" data-theme="system">מערכת</button>' +
      '<button type="button" class="chip' + (themePref === 'dark' ? ' active' : '') + '" data-action="set-theme" data-theme="dark">כהה</button>' +
      '<button type="button" class="chip' + (themePref === 'light' ? ' active' : '') + '" data-action="set-theme" data-theme="light">בהיר</button>' +
      '</div></div>' +
      '<div class="setting"><div class="grow"><div>צבע לפי התאוששות</div>' +
      '<div class="desc">גוון עדין לפי ההתאוששות של היום מ-Whoop</div></div>' +
      '<label class="toggle"><input type="checkbox" data-action="toggle-recovery-tint"' +
      (set.recoveryTint !== false ? ' checked' : '') + ' /><span></span></label></div></section>';

    const N = (window.FitNotify && FitNotify.notifOf(s)) || (set.notifications || {});
    const perm = window.FitNotify ? FitNotify.permission() : 'unsupported';
    const permLabel = perm === 'granted' ? 'ההרשאה ניתנה' : (perm === 'denied' ? 'ההרשאה נחסמה בהגדרות המכשיר' : (perm === 'unsupported' ? 'הדפדפן לא תומך בהתראות' : 'ממתינים לאישור'));
    const iosNote = (window.FitNotify && FitNotify.isIOS() && !FitNotify.isStandalone())
      ? '<p class="hp-legend notify-note">באייפון צריך קודם להוסיף את האפליקציה למסך הבית (iOS 16.4 ומעלה) כדי לקבל התראות.</p>'
      : '<p class="hp-legend notify-note">באייפון ההתראות זמינות רק אחרי שמוסיפים את האפליקציה למסך הבית (iOS 16.4 ומעלה). התזמון המקומי עובד כשהאפליקציה פתוחה או ברקע. שרת התראות (Web Push) יתווסף בהמשך.</p>';
    const permBtn = perm === 'granted' || perm === 'unsupported'
      ? ''
      : '<button type="button" class="btn primary wide" data-action="notify-request">אפשר התראות</button>';
    const notifyCard = '<section class="card" id="notify-card"><h2>התראות</h2>' +
      '<p class="hp-legend" style="margin-bottom:10px">מצב הרשאה: ' + permLabel + '</p>' +
      permBtn + iosNote +
      '<div class="setting"><div class="grow"><div>תזכורת לאימון</div><div class="desc">בימים שיש תבנית, בשעה שנבחרה. לא נשלחת אם כבר תיעדת אימון היום.</div></div>' +
      '<label class="toggle"><input type="checkbox" data-action="notify-toggle" data-key="workoutEnabled"' + (N.workoutEnabled ? ' checked' : '') + ' /><span></span></label></div>' +
      '<label class="field"><span>שעת תזכורת לאימון</span>' +
      '<input type="time" lang="he-IL" dir="ltr" data-action="notify-setting" data-key="workoutTime" value="' + esc(N.workoutTime || '18:00') + '" /></label>' +
      '<div class="setting"><div class="grow"><div>תזכורות לארוחות</div><div class="desc">לפי השעות בתפריט של היום, רק לארוחות שעוד לא סומנו.</div></div>' +
      '<label class="toggle"><input type="checkbox" data-action="notify-toggle" data-key="mealEnabled"' + (N.mealEnabled ? ' checked' : '') + ' /><span></span></label></div>' +
      '<div class="setting"><div class="grow"><div>אזהרת מד נמוך</div><div class="desc">פעם ביום, אם מד העקביות יורד מתחת לסף.</div></div>' +
      '<label class="toggle"><input type="checkbox" data-action="notify-toggle" data-key="lowHpEnabled"' + (N.lowHpEnabled ? ' checked' : '') + ' /><span></span></label></div>' +
      '<label class="field"><span>סף אזהרה (%)</span>' +
      '<input type="number" min="10" max="90" step="5" inputmode="numeric" data-action="notify-setting" data-key="lowHpThreshold" value="' + esc(N.lowHpThreshold || 50) + '" style="width:90px" /></label>' +
      '</section>';


    const syncOn = window.FitSync && FitSync.isConfigured();
    const whoopOn = window.FitSync && FitSync.whoopReady();
    const syncSt = window.FitSync ? FitSync.status() : { signedIn: false };
    const soon = '<span class="soon-badge">בקרוב</span>';
    const accountCard = !syncOn
      ? ('<section class="card is-soon"><h2>חשבון וסנכרון ' + soon + '</h2>' +
        '<p class="hp-legend">סנכרון בענן (כניסה בקישור למייל) יופיע כאן אחרי שתקימו פרויקט Supabase ותמלאו את <code>js/cloud-config.js</code>. ההוראות המדויקות ב-<code>server/README.md</code>. עד אז כל הנתונים נשארים במכשיר.</p></section>')
      : ('<section class="card"><h2>חשבון וסנכרון</h2>' +
        (syncSt.signedIn
          ? ('<p class="hp-legend">מחוברים' + (syncSt.user && syncSt.user.email ? (': ' + esc(syncSt.user.email)) : '') + '</p>' +
            '<div class="btn-row" style="grid-template-columns:1fr 1fr">' +
            '<button type="button" class="btn primary" data-action="sync-now">סנכרון עכשיו</button>' +
            '<button type="button" class="btn" data-action="sync-signout">התנתקות</button></div>' +
            (syncSt.lastSync ? '<p class="hp-legend">סונכרן לאחרונה: ' + esc(syncSt.lastSync) + '</p>' : '') +
            (syncSt.error ? '<p class="hp-legend">' + esc(syncSt.error) + '</p>' : ''))
          : ('<p class="hp-legend">הכניסה המומלצת באפליקציה שעל מסך הבית היא עם אימייל וסיסמה. אם השדות נראים מלאים והכניסה נכשלת, הקישו בתוך השדה והקלידו שוב. אפשר גם לקבל קוד למייל ולהזין אותו כאן, בלי ללחוץ על קישור.</p>' +
            '<form id="sync-auth-form" action="#" method="post" novalidate>' +
            '<label class="field"><span>אימייל</span><input type="email" id="sync-email" name="email" dir="ltr" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" /></label>' +
            '<label class="field"><span>סיסמה</span><input type="password" id="sync-password" name="password" dir="ltr" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" /></label>' +
            '<div class="btn-row" style="grid-template-columns:1fr 1fr">' +
            '<button type="submit" class="btn primary" id="sync-signin-btn">כניסה</button>' +
            '<button type="button" class="btn" data-action="sync-signup">הרשמה</button></div>' +
            '</form>' +
            '<button type="button" class="btn wide" data-action="sync-send-otp">שלחו קוד למייל</button>' +
            '<label class="field"><span>קוד בן 8 ספרות מהמייל</span><input type="text" id="sync-otp" dir="ltr" inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="8" /></label>' +
            '<button type="button" class="btn wide" data-action="sync-verify-otp">אימות קוד</button>' +
            '<button type="button" class="btn wide" data-action="sync-magic">שלחו קישור כניסה</button>')) +
        (syncSt.signedIn
          ? ('<label class="field" style="margin-top:12px"><span>סיסמה חדשה (לפעם הבאה)</span><input type="password" id="sync-new-password" dir="ltr" autocomplete="new-password" autocapitalize="none" autocorrect="off" spellcheck="false" /></label>' +
            '<button type="button" class="btn" data-action="sync-set-password">שמירת סיסמה</button>')
          : '') +
        '</section>');
    const whoopSt = syncSt.whoop || {};
    const whoopErr = whoopSt.error || whoopSt.last_error || (whoopSt.link && whoopSt.link.last_error);
    const whoopSyncAt = (whoopSt.link && (whoopSt.link.last_sync_at || whoopSt.last_sync_at)) || '';
    const wSet = syncSt.whoopState || 'unknown';
    const whoopCard = !whoopOn
      ? ('<section class="card is-soon"><h2>חיבור Whoop ' + soon + '</h2>' +
        '<p class="hp-legend">אחרי הקמת השרת ומילוי מזהה הלקוח של Whoop ב-<code>js/cloud-config.js</code>, אפשר יהיה לחבר את החשבון. מדדי Recovery, Strain, שינה, HRV ואימונים ייכנסו עם מקור whoop.</p></section>')
      : ('<section class="card"><h2>חיבור Whoop</h2>' +
        (syncSt.signedIn
          ? (wSet === 'reconnect'
              ? ('<p class="hp-legend">החיבור ל-Whoop פג. צריך לאשר פעם אחת מחדש, ואז הנתונים יימשכו לבד כל יום.</p>' +
                '<button type="button" class="btn primary wide" data-action="whoop-connect">חיבור מחדש</button>' +
                (whoopErr ? '<p class="hp-legend">' + esc(whoopErr) + '</p>' : ''))
              : wSet === 'connected'
                ? ('<p class="hp-legend">מחוברים ל-Whoop ✓' + (whoopSyncAt ? (' · סונכרן לאחרונה: ' + esc(fmtSyncAt(whoopSyncAt))) : '') + '. הנתונים נמשכים לבד, גם בלי לפתוח את האפליקציה.</p>' +
                  '<button type="button" class="btn primary wide" data-action="whoop-refresh">משיכת נתונים</button>' +
                  '<p class="hp-legend"><button type="button" class="linkish" data-action="whoop-connect">חיבור מחדש</button></p>')
                : wSet === 'disconnected'
                  ? ('<p class="hp-legend">לחיצה תפתח את אתר Whoop לאישור. אחרי האישור חזרו לאפליקציה — החיבור נשמר בשרת, וצריך לאשר רק פעם אחת.</p>' +
                    '<button type="button" class="btn primary wide" data-action="whoop-connect">חבר Whoop</button>')
                  : ('<p class="hp-legend">בודק את החיבור ל-Whoop…' + (whoopSt.statusFailed ? ' (אין תשובה מהשרת כרגע)' : '') + '</p>' +
                    '<button type="button" class="btn wide" data-action="whoop-refresh">משיכת נתונים</button>'))
          : '<p class="hp-legend">קודם התחברו לחשבון, ואז אפשר לחבר את Whoop.</p>') +
        '</section>');

    const aiCard = root.FitAI ? ('<section class="card"><h2>AI (Gemini)</h2>' +
      '<p>' + esc(root.FitAI.usageLine()) + '</p>' +
      '<p class="hp-legend">' + (root.FitAI.available()
        ? 'עוזר בזיהוי אוכל שכתבת חופשי, בבניית תפריט ובבניית תוכנית אימונים. תקרה קשיחה של $10 בחודש (לפי מחיר רשמי; במסלול החינמי של Google בפועל $0). אם מגיעים לתקרה או שהשירות עמוס, האפליקציה ממשיכה בלי AI.'
        : 'זמין אחרי התחברות לחשבון. בלי AI הכול ממשיך לעבוד כרגיל.') + '</p></section>') : '';
    if (root.FitAI && root.FitAI.available() && !ui.aiUsageFetched) {
      ui.aiUsageFetched = true;
      root.FitAI.refreshUsage().then(function () { if (ui.tab === 'settings') render(); });
    }
    return pageHead('<h1>הגדרות</h1>', '', { noGear: true }) + demoCard + renderProfileSettings(s) + themeCard + (root.FitAvatar ? root.FitAvatar.settingsCard(s) : '') + notifyCard + accountCard + whoopCard + aiCard +
      '<section class="card">' +
      '<label class="field"><span>שם תצוגה</span>' +
      '<input type="text" data-action="setting" data-key="displayName" value="' + esc(set.displayName || '') + '" /></label>' +
      '<div class="setting"><div class="grow"><div>יעד אימונים בשבוע</div><div class="desc">משמש לחישוב מד העקביות</div></div>' +
      '<div class="stepper">' +
      '<button type="button" data-action="step-setting" data-key="weeklyWorkoutTarget" data-delta="-1" aria-label="הורדה">−</button>' +
      '<div class="num">' + (Number(set.weeklyWorkoutTarget) || 4) + '</div>' +
      '<button type="button" data-action="step-setting" data-key="weeklyWorkoutTarget" data-delta="1" aria-label="העלאה">+</button>' +
      '</div></div>' +
      renderTargetRows(s) +
      '<div class="setting"><div class="grow"><div>יעד מנוחה</div><div class="desc">צפצוף אחרי זמן זה אם לא הוגדרה מנוחה לתרגיל. הטיימר ממשיך לרוץ.</div></div>' +
      '<input type="number" min="15" step="15" inputmode="numeric" data-action="setting" data-key="restTargetSec" value="' + (Number(set.restTargetSec) || (C.REST_DEFAULT_SEC || 90)) + '" style="width:90px" /></div>' +
      (function () {
        const cur = ['vibrate', 'sound', 'both', 'off'].indexOf(set.restAlert) >= 0 ? set.restAlert : 'both';
        return '<div class="setting rest-alert-setting"><div class="grow"><div>התראת מנוחה</div><div class="desc">מה קורה כשהמנוחה מגיעה ליעד (הסטופר ממשיך לספור)</div></div></div>' +
          '<div class="chips rest-alert-chips" role="group" aria-label="התראת מנוחה">' +
          [['vibrate', 'רטט'], ['sound', 'צליל'], ['both', 'שניהם'], ['off', 'כבוי']].map(function (o) {
            return '<button type="button" class="chip' + (cur === o[0] ? ' active' : '') + '" data-action="rest-alert" data-mode="' + o[0] + '" aria-pressed="' + (cur === o[0]) + '">' + o[1] + '</button>';
          }).join('') + '</div>';
      }()) +
      '</section>' +
      renderWaterSettings(s) +
      '<section class="card">' +
      '<div class="setting"><div class="grow"><div>משקל גוף</div><div class="desc">' +
      (lastW ? 'אחרון: ' + lastW.weight + ' ק״ג · ' + E.formatDay(lastW.date) : 'טרם תועד') +
      '</div></div>' +
      '<button type="button" class="btn tiny" data-action="open-weight">תיעוד</button></div>' +
      '</section>' +

      '<section class="card"><h2>גיבוי</h2>' +
      '<p class="hp-legend" style="margin-bottom:12px">הנתונים נשמרים במכשיר הזה בלבד. ייצוא יוצר קובץ JSON שאפשר לייבא בגיבוי או במכשיר אחר. תמונות התקדמות אופציונליות בגיבוי, כי הן כבדות.</p>' +
      '<div class="btn-row" style="grid-template-columns:1fr 1fr">' +
      '<button type="button" class="btn primary" data-action="export">ייצוא JSON</button>' +
      '<button type="button" class="btn" data-action="import">ייבוא JSON</button>' +
      '</div>' +
      '<input type="file" id="import-file" accept="application/json,.json" hidden />' +
      '</section>' +

      '<section class="card"><h2>הוספה למסך הבית</h2>' +
      '<ol class="install-steps">' +
      '<li>באייפון: לחצו על שיתוף, ואז «הוסף למסך הבית».</li>' +
      '<li>באנדרואיד: בתפריט בחרו «התקן אפליקציה» או «הוסף למסך הבית».</li>' +
      '</ol></section>' +



      '<section class="card"><button type="button" class="btn danger wide" data-action="confirm-clear">מחיקת כל הנתונים</button></section>' +
      '<p class="hp-legend" dir="ltr" style="text-align:center;margin:8px 0 24px">v' + esc((window.FitConfig && FitConfig.APP_VERSION) || '') + '</p>';
  }

  /* ---------- modals ---------- */


  // ---------- v62: programs (named groups of workouts) ----------
  const PROG_COLLAPSE_KEY = 'hazi-fit-prog-collapsed';
  const PROG_DISMISS_KEY = 'hazi-fit-prog-dismissed';
  function lsJson(k, d) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
  function progCollapsed(id) { return !!lsJson(PROG_COLLAPSE_KEY, {})[id]; }
  function switchModal(type, props) {
    if (ui.modal) { ui.modal = { type: type, props: props || {}, gen: ui.modal.gen || (ui.modalGen || 1) }; render(); }
    else openModal(type, props);
  }
  function tplCardHtml(tpl, grouped) {
    const days = (tpl.days || []).map(function (d) {
      const found = DAY_LABELS.find(function (x) { return x.id === Number(d); });
      return found ? found.short : d;
    }).join(' · ');
    const n = (tpl.exercises || []).length;
    const open = ui.tplMore === tpl.id;
    const items = [
      '<button type="button" class="mc-more-item" role="menuitem" data-action="edit-template" data-id="' + esc(tpl.id) + '">עריכה</button>',
      root.FitWorkoutChat ? '<button type="button" class="mc-more-item" role="menuitem" data-action="wc-open-tpl" data-id="' + esc(tpl.id) + '">✨ עריכה עם AI</button>' : '',
      '<button type="button" class="mc-more-item" role="menuitem" data-action="move-tpl" data-id="' + esc(tpl.id) + '">' + (grouped ? 'העברה לתוכנית אחרת' : 'העברה לתוכנית') + '</button>',
      '<button type="button" class="mc-more-item" role="menuitem" data-action="dup-template" data-id="' + esc(tpl.id) + '">שכפול</button>',
      '<button type="button" class="mc-more-item danger" role="menuitem" data-action="del-template" data-id="' + esc(tpl.id) + '">מחיקה</button>'
    ].filter(Boolean).join('');
    return '<div class="card tpl-card" data-tid="' + esc(tpl.id) + '">' +
      '<div><div class="title">' + esc(tpl.name || 'תבנית') + (tpl.plan === 'mine' && !grouped ? ' <span class="kicker">· התוכנית שלי</span>' : '') + '</div>' +
      '<div class="meta">' + n + ' תרגילים' + (days ? ' · ' + days : '') + '</div></div>' +
      '<div class="tpl-tools">' +
      '<div class="wo-more-wrap">' +
      '<button type="button" class="wo-more-btn" data-action="tpl-more" data-id="' + esc(tpl.id) +
      '" aria-haspopup="true" aria-expanded="' + (open ? 'true' : 'false') +
      '" aria-label="עוד פעולות ל' + esc(tpl.name || 'תבנית') + '">⋯</button>' +
      (open ? '<button type="button" class="mc-more-backdrop" data-action="tpl-more-close" aria-label="סגירה"></button>' +
        '<div class="wo-more-menu tpl-more-menu" role="menu">' + items + '</div>' : '') +
      '</div>' +
      '<button type="button" class="btn primary tiny" data-action="start-template" data-id="' + esc(tpl.id) + '">התחל</button>' +
      '</div></div>';
  }
  function progGroupHtml(key, name, tpls, programId) {
    const closed = progCollapsed(key);
    const inner = tpls.length ? tpls.map(function (t) { return tplCardHtml(t, !!programId); }).join('')
      : '<p class="hp-legend prog-empty">אין אימונים בתוכנית הזאת. אפשר להעביר אליה אימון («העברה לתוכנית») או לבנות אותה עם AI.</p>';
    return '<section class="prog-group' + (closed ? ' closed' : '') + '" data-prog="' + esc(key) + '">' +
      '<div class="prog-head">' +
      '<button type="button" class="prog-toggle" data-action="prog-toggle" data-id="' + esc(key) + '" aria-expanded="' + !closed + '">' +
      '<span class="prog-chev" aria-hidden="true">' + (closed ? '‹' : '⌄') + '</span><span class="prog-name">' + esc(name) + '</span><span class="prog-count">' + tpls.length + '</span></button>' +
      (programId ? '<button type="button" class="head-btn prog-more" data-action="prog-menu" data-id="' + esc(programId) + '" aria-label="פעולות לתוכנית ' + esc(name) + '">⋯</button>' : '') +
      '</div>' + (closed ? '' : '<div class="prog-body">' + inner + '</div>') + '</section>';
  }
  function progSuggestionHtml() {
    const sg = Store.programSuggestion(lsJson(PROG_DISMISS_KEY, []));
    if (!sg) return '';
    const short = function (n) { n = String(n); return n.length > 16 ? n.slice(0, 15).trim() + '…' : n; };
    const names = sg.names.slice(0, 3).map(function (n) { return '<bdi>' + esc(short(n)) + '</bdi>'; }).join(', ') + (sg.names.length > 3 ? ' ועוד ' + (sg.names.length - 3) : '');
    return '<section class="card prog-sug" data-sug="' + esc(sg.key) + '">' +
      (ui.progSugEdit
        ? '<label class="field"><span>שם התוכנית</span><input type="text" id="prog-sug-name" maxlength="40" value="' + esc(ui.progSugName != null ? ui.progSugName : sg.name) + '" autocomplete="off" /></label>'
        : '<p class="prog-sug-text">לקבץ את <b>' + names + '</b> לתוכנית ״<b><bdi>' + esc(sg.name) + '</bdi></b>״?</p>') +
      '<div class="prog-sug-row"><button type="button" class="btn primary tiny" data-action="prog-sug-accept">קבץ</button>' +
      '<button type="button" class="btn tiny" data-action="prog-sug-edit">' + (ui.progSugEdit ? 'ביטול שינוי שם' : 'שם אחר') + '</button>' +
      '<button type="button" class="linkish" data-action="prog-sug-dismiss">לא עכשיו</button></div></section>';
  }
  function renderTemplateList() {
    const list = Store.listTemplates();
    const programs = Store.listPrograms();
    let body;
    if (!list.length && !programs.length) {
      body = '<div class="empty card">' + emptyArt('workout') + '<p>עדיין אין תבניות אימון. בנו תבנית (למשל Push A) ואז התחילו אימון חי לפי הסדר.</p>' +
        '<button type="button" class="btn primary" data-action="new-template">תבנית חדשה</button></div>';
    } else {
      const free = Store.ungroupedTemplates();
      body = progSuggestionHtml() + programs.map(function (p) { return progGroupHtml(p.id, p.name, Store.templatesOfProgram(p.id), p.id); }).join('');
      if (free.length) {
        body += programs.length ? progGroupHtml('_none', 'ללא תוכנית', free, '') : free.map(function (t) { return tplCardHtml(t, false); }).join('');
      }
    }
    return '<div class="section-title"><h2>תבניות אימון</h2>' +
      '<span class="section-links"><button type="button" class="linkish" data-action="prog-new">+ תוכנית</button>' +
      '<button type="button" class="linkish" data-action="new-template">+ חדשה</button></span></div>' +
      '<button type="button" class="btn wide" data-action="wc-open" style="margin-bottom:10px">✨ ' + (root.FitWorkoutChat && root.FitWorkoutChat.hasPlan() ? 'שינוי התוכנית בצ׳אט' : 'בונים תוכנית בצ׳אט') + '</button>' + body;
  }
  function renderProgMenuSheet() {
    const p = Store.getProgram(ui.modal.props.id);
    if (!p) return '';
    const list = Store.listPrograms();
    const i = list.findIndex(function (x) { return x.id === p.id; });
    const n = Store.templatesOfProgram(p.id).length;
    const item = function (act, label, cls) { return '<button type="button" class="list-item' + (cls ? ' ' + cls : '') + '" data-action="' + act + '" data-id="' + esc(p.id) + '"><div class="title">' + label + '</div></button>'; };
    return '<div class="sheet prog-sheet" role="dialog" aria-label="תוכנית ' + esc(p.name) + '"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(p.name) + ' <span class="kicker">· ' + n + ' אימונים</span></h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<div class="list">' +
      (root.FitWorkoutChat ? item('prog-ai', '✨ עריכה עם AI לכל התוכנית') : '') +
      item('prog-rename', 'שינוי שם') +
      (i > 0 ? item('prog-up', 'הזזה למעלה') : '') + (i < list.length - 1 ? item('prog-down', 'הזזה למטה') : '') +
      item('prog-del', 'מחיקת התוכנית', 'danger') + '</div>' +
      '<p class="hp-legend">מחיקת תוכנית לא מוחקת את האימונים. הם עוברים ל«ללא תוכנית».</p></div>';
  }
  function renderProgNameSheet() {
    const pr = ui.modal.props;
    const cur = pr.id ? Store.getProgram(pr.id) : null;
    return '<div class="sheet prog-sheet" role="dialog" aria-label="שם התוכנית"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + (cur ? 'שינוי שם' : 'תוכנית חדשה') + '</h2><button type="button" class="btn ghost" data-action="close">ביטול</button></div>' +
      '<label class="field"><span>שם התוכנית</span><input type="text" id="prog-name-input" maxlength="40" value="' + esc(cur ? cur.name : '') + '" placeholder="למשל Push Pull Legs" autocomplete="off" /></label>' +
      '<button type="button" class="btn primary wide" data-action="prog-name-save">' + (cur ? 'שמירה' : 'יצירה') + '</button></div>';
  }
  function renderProgMoveSheet() {
    const t = Store.getTemplate(ui.modal.props.tplId);
    if (!t) return '';
    const cur = Store.templateProgram(t);
    const row = function (pid, label, on) {
      return '<button type="button" class="list-item' + (on ? ' on' : '') + '" data-action="prog-move-to" data-pid="' + esc(pid) + '"><div class="title">' + (on ? '✓ ' : '') + esc(label) + '</div></button>';
    };
    return '<div class="sheet prog-sheet" role="dialog" aria-label="העברה לתוכנית"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>העברה לתוכנית <span class="kicker">· ' + esc(t.name) + '</span></h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<div class="list">' + Store.listPrograms().map(function (p) { return row(p.id, p.name, cur && cur.id === p.id); }).join('') +
      row('', 'ללא תוכנית', !cur) + '</div>' +
      '<button type="button" class="btn wide" data-action="prog-move-new" style="margin-top:10px">+ תוכנית חדשה</button></div>';
  }
  function progAction(action, btn) {
    const id = btn.dataset.id;
    if (action === 'prog-toggle') {
      const m = lsJson(PROG_COLLAPSE_KEY, {});
      if (m[id]) delete m[id]; else m[id] = 1;
      lsSet(PROG_COLLAPSE_KEY, m);
      render();
      return true;
    }
    if (action === 'prog-menu') { openModal('prog-menu', { id: id }); return true; }
    if (action === 'prog-new') { openModal('prog-name', {}); return true; }
    if (action === 'prog-rename') { switchModal('prog-name', { id: id }); return true; }
    if (action === 'prog-up' || action === 'prog-down') { Store.moveProgram(id, action === 'prog-up' ? -1 : 1); if (Store.getProgram(id)) render(); return true; }
    if (action === 'prog-ai') { openPlanChat(WCx().PROG + id); return true; }
    if (action === 'prog-del') {
      const p = Store.getProgram(id);
      if (!p) return true;
      const n = Store.templatesOfProgram(id).length;
      switchModal('confirm', {
        title: 'למחוק את התוכנית ״' + p.name + '״?',
        message: n ? n + ' האימונים בתוכנית לא יימחקו. הם יעברו ל«ללא תוכנית».' : 'התוכנית ריקה.',
        danger: true, okLabel: 'מחיקת התוכנית',
        onOk: function () { Store.deleteProgram(id); closeModal(); toast('התוכנית נמחקה' + (n ? ' · האימונים נשארו' : '')); }
      });
      return true;
    }
    if (action === 'move-tpl') { openModal('prog-move', { tplId: id }); return true; }
    if (action === 'prog-move-to') {
      const tplId = ui.modal && ui.modal.props && ui.modal.props.tplId;
      if (tplId) { Store.setTemplateProgram(tplId, btn.dataset.pid); const p = Store.getProgram(btn.dataset.pid); toast(p ? 'הועבר ל' + p.name : 'הועבר ל«ללא תוכנית»'); }
      closeModal();
      return true;
    }
    if (action === 'prog-move-new') { const tplId = ui.modal.props.tplId; switchModal('prog-name', { moveTpl: tplId }); return true; }
    if (action === 'prog-name-save') {
      const el = document.getElementById('prog-name-input');
      const name = el ? el.value.trim() : '';
      if (!name) { toast('יש לתת שם לתוכנית'); return true; }
      const pr = (ui.modal && ui.modal.props) || {};
      if (pr.id) { Store.renameProgram(pr.id, name); toast('השם עודכן'); }
      else if (pr.draft) { if (ui.editingTemplate) { ui.editingTemplate._newProgram = name; ui.editingTemplate.programId = ''; } }
      else {
        const created = Store.addProgram(name);
        if (created && pr.moveTpl) { Store.setTemplateProgram(pr.moveTpl, created.id); toast('הועבר ל' + created.name); }
        else if (created) toast('נוצרה התוכנית ' + created.name);
      }
      closeModal();
      return true;
    }
    // template editor: pick the program
    if (action === 'tpl-prog') {
      if (!ui.editingTemplate) return true;
      collectTemplateDraft();
      ui.editingTemplate.programId = btn.dataset.pid || '';
      delete ui.editingTemplate._newProgram;
      render();
      return true;
    }
    if (action === 'tpl-prog-new') { collectTemplateDraft(); openModal('prog-name', { draft: true }); return true; }
    // suggestion card
    if (action === 'prog-sug-edit') { ui.progSugEdit = !ui.progSugEdit; ui.progSugName = null; render(); return true; }
    if (action === 'prog-sug-dismiss') {
      const sg = Store.programSuggestion(lsJson(PROG_DISMISS_KEY, []));
      if (sg) { const d = lsJson(PROG_DISMISS_KEY, []); d.push(sg.key); lsSet(PROG_DISMISS_KEY, d.slice(-40)); }
      ui.progSugEdit = false; ui.progSugName = null;
      render();
      return true;
    }
    if (action === 'prog-sug-accept') {
      const sg = Store.programSuggestion(lsJson(PROG_DISMISS_KEY, []));
      if (!sg) return true;
      const el = document.getElementById('prog-sug-name');
      const name = (ui.progSugEdit && el ? el.value.trim() : '') || sg.name;
      const p = Store.groupTemplates(sg.ids, name);
      ui.progSugEdit = false; ui.progSugName = null;
      if (p) toast('נוצרה התוכנית ״' + p.name + '״ · ' + sg.ids.length + ' אימונים');
      render();
      return true;
    }
    return false;
  }

  function renderTemplateEditor() {
    const draft = ui.editingTemplate;
    if (!draft) return '';
    const isNew = !draft.id || String(draft.id).indexOf('tmp_') === 0;
    const exHtml = (draft.exercises || []).map(function (ex, i) {
      const ss = ex.supersetId && draft.exercises[i + 1] && draft.exercises[i + 1].supersetId === ex.supersetId;
      const ssPrev = ex.supersetId && i > 0 && draft.exercises[i - 1].supersetId === ex.supersetId;
      return '<div class="builder-ex' + (ex.supersetId ? ' superset' : '') + '" data-ex-index="' + i + '">' +
        ((ss || ssPrev) ? '<div class="ss-label">סופרסט</div>' : '') +
        '<div class="builder-head">' +
        '<span class="drag-handle" data-action="drag-tex" data-index="' + i + '" aria-label="גרירה">⠿</span>' +
        '<input type="text" data-tex="' + i + '" data-texk="name" placeholder="שם התרגיל" value="' + esc(ex.name || '') + '" />' +
        '<div class="reorder">' +
        '<button type="button" class="icon-btn" data-action="move-tex" data-index="' + i + '" data-dir="-1" aria-label="למעלה">↑</button>' +
        '<button type="button" class="icon-btn" data-action="move-tex" data-index="' + i + '" data-dir="1" aria-label="למטה">↓</button>' +
        '<button type="button" class="icon-btn" data-action="del-tex" data-index="' + i + '" aria-label="מחיקה">×</button>' +
        '</div></div>' +
        '<div class="builder-flags">' +
        '<button type="button" class="chip' + (isBwEx(ex, ex.name) ? ' active' : '') + '" data-action="toggle-tex-bw" data-index="' + i + '">משקל גוף</button>' +
        '<button type="button" class="chip' + (isStaticEx(ex, ex.name) ? ' active' : '') + '" data-action="toggle-tex-static" data-index="' + i + '">סטטי</button>' +
        '</div>' +
        '<label class="field quick-field"><span>הזנה מהירה</span>' +
        '<input type="text" dir="ltr" inputmode="text" autocomplete="off" data-tex="' + i + '" data-texk="quick" value="' + esc(P.formatQuick(ex)) + '" placeholder="' + (isStaticEx(ex, ex.name) ? '3×45s' : '3×8-12×50') + '" /></label>' +
        '<p class="quick-hint' + (ex._quickError ? ' err' : '') + '" data-quick-hint="' + i + '">' +
        (ex._quickError
          ? (isStaticEx(ex, ex.name) ? 'לא הצלחתי לקרוא. נסו 3x45s, 3*45 או 3x1:00' : 'לא הצלחתי לקרוא. נסו 3*8-12*50 או 3x8-12x50')
          : (isStaticEx(ex, ex.name) ? 'סטים × זמן × תוספת, למשל 3x45s, 3*45 או 3x1:00x10' : 'סטים × טווח חזרות × משקל, למשל 3*8-12*50 או 3x8-12')) +
        '</p>' +
        '<div class="builder-grid">' +
        '<label class="field"><span>סטים</span><input type="number" min="1" data-tex="' + i + '" data-texk="sets" value="' + esc(ex.sets || '') + '" /></label>' +
        '<label class="field"><span>' + (isBwEx(ex, ex.name) ? 'תוספת (ק״ג)' : 'משקל') + '</span>' +
        '<input type="number" min="0" step="0.5" data-tex="' + i + '" data-texk="weight" value="' + esc(ex.weight === 0 ? 0 : (ex.weight || '')) + '" placeholder="' + (isBwEx(ex, ex.name) ? '+ ק״ג' : 'ק״ג, אופציונלי') + '" /></label>' +
        '<label class="field span-2"><span>' + (isStaticEx(ex, ex.name) ? 'זמן יעד' : 'טווח חזרות') + '</span><div class="reps-editor">' +
        (isStaticEx(ex, ex.name)
          ? '<input type="text" dir="ltr" inputmode="text" autocomplete="off" data-tex="' + i + '" data-texk="secsRange" value="' + esc(P.formatDurationRange ? P.formatDurationRange(ex) : '') + '" placeholder="45s" />'
          : '<input type="text" dir="ltr" inputmode="text" autocomplete="off" data-tex="' + i + '" data-texk="repsRange" value="' + esc(P.formatRepsRange(ex)) + '" placeholder="8-12" />') +
        '<button type="button" class="chip max-chip' + (isMaxReps(ex) ? ' active' : '') + '" data-action="toggle-tex-max" data-index="' + i + '">MAX</button>' +
        '</div></label>' +
        '</div>' +
        (ex.restSec !== '' && ex.restSec != null
          ? '<label class="field rest-field"><span>מנוחה (שנ׳)</span><div class="reps-editor">' +
            '<input type="number" min="15" step="15" data-tex="' + i + '" data-texk="restSec" value="' + esc(ex.restSec) + '" />' +
            '<button type="button" class="linkish" data-action="hide-tex-rest" data-index="' + i + '">הסרה</button>' +
            '</div></label>'
          : '<button type="button" class="linkish add-rest" data-action="show-tex-rest" data-index="' + i + '">+ מנוחה</button>') +
        '<label class="field"><span>הערות</span><input type="text" data-tex="' + i + '" data-texk="notes" value="' + esc(ex.notes || '') + '" placeholder="אופציונלי" /></label>' +
        (ss ? '' : '<button type="button" class="linkish" data-action="superset-tex" data-index="' + i + '">סופרסט עם הבא</button>') +
        '</div>';
    }).join('') || '<p class="hp-legend">הוסיפו תרגיל מהספרייה או הקלידו שם.</p>';

    const groups = exercisesByMuscle().map(function (g) {
      return '<div class="lib-group"><h3>' + esc(g.label) + '</h3><div class="chips">' +
        g.items.map(function (n) {
          return '<button type="button" class="chip" data-action="add-tex-name" data-name="' + esc(n) + '">' + esc(n) + (E.isStaticName && E.isStaticName(n) ? ' <span class="bw-dot">סטטי</span>' : '') + (E.isBodyweightName && E.isBodyweightName(n) ? ' <span class="bw-dot">גוף</span>' : '') + '</button>';
        }).join('') + '</div></div>';
    }).join('');

    return pageHead('<div><p class="kicker">בונה אימונים</p><h1>' + (isNew ? 'תבנית חדשה' : 'עריכת תבנית') + '</h1></div>',
      '<button type="button" class="btn" data-action="close-template">ביטול</button>', { noGear: true }) +
      '<section class="card">' +
      '<label class="field"><span>שם התבנית</span><input type="text" id="tpl-name" value="' + esc(draft.name || '') + '" placeholder="למשל Push A" /></label>' +
      '<div class="field"><span>תוכנית (אופציונלי)</span><div class="chips" id="tpl-prog-chips">' +
      Store.listPrograms().map(function (p) {
        return '<button type="button" class="chip' + (!draft._newProgram && draft.programId === p.id ? ' active' : '') + '" data-action="tpl-prog" data-pid="' + esc(p.id) + '">' + esc(p.name) + '</button>';
      }).join('') +
      '<button type="button" class="chip' + (!draft._newProgram && !Store.getProgram(draft.programId) ? ' active' : '') + '" data-action="tpl-prog" data-pid="">ללא</button>' +
      (draft._newProgram ? '<button type="button" class="chip active" data-action="tpl-prog-new">' + esc(draft._newProgram) + ' (חדשה)</button>' : '<button type="button" class="chip" data-action="tpl-prog-new">+ תוכנית חדשה</button>') +
      '</div></div>' +
      '<div class="field"><span>ימים (אופציונלי)</span>' + daysChips(draft.days, 'toggle-tpl-day') + '</div>' +
      '<div class="field"><span>סוג</span><div class="chips">' +
      C.WORKOUT_TYPES.map(function (tp) {
        return '<button type="button" class="chip' + (draft.type === tp.id ? ' active' : '') + '" data-action="tpl-type" data-type="' + tp.id + '">' + esc(tp.label) + '</button>';
      }).join('') + '</div></div>' +
      '</section>' +
      '<div class="section-title"><h2>תרגילים לפי סדר</h2></div>' + exHtml +
      '<section class="card"><h2>הוספת תרגיל</h2>' +
      '<div class="live-add"><input type="text" id="tpl-ex-name" placeholder="שם התרגיל" autocomplete="off" />' +
      '<button type="button" class="btn primary" data-action="add-tex">הוספה</button></div>' +
      groups + '</section>' +
      '<button type="button" class="btn primary wide" data-action="save-template">שמירת תבנית</button>';
  }

  function renderMenuList() {
    const list = Store.listMenus();
    if (!list.length) {
      return '<div class="empty card">' + emptyArt('food') + '<p>עדיין אין תפריט. ספר לי בצ׳אט מה אתה אוהב ונבנה אחד לכל השבוע.</p>' +
        '<button type="button" class="btn primary" data-action="mc-open">בונים תפריט בצ׳אט</button></div>';
    }
    const chatName = MCx() ? MCx().MENU_NAME : '';
    return list.map(function (menu) {
      const tot = Store.menuTotals(menu);
      const n = (menu.meals || []).length;
      const apply = menu.applyOn === 'workout' ? 'ביום אימון' : (menu.applyOn === 'rest' ? 'ביום מנוחה' : '');
      return '<div class="card tpl-card">' +
        '<div><div class="title">' + esc(menu.name || 'תפריט') + '</div>' +
        '<div class="meta">' + n + ' ארוחות · ' + fmtMacros(tot, true) + (apply ? ' · ' + apply : '') + '</div></div>' +
        '<button type="button" class="btn primary tiny" data-action="apply-menu" data-id="' + esc(menu.id) + '">החל על היום</button>' +
        '<div class="actions">' +
        (menu.name === chatName ? '<button type="button" class="btn tiny" data-action="mc-open">שינוי בצ׳אט</button>' : '') +
        '<button type="button" class="btn tiny danger" data-action="del-menu" data-id="' + esc(menu.id) + '">מחיקה</button>' +
        '</div></div>';
    }).join('');
  }

  function renderMenuEditor() {
    const draft = ui.editingMenu;
    if (!draft) return '';
    const isNew = !draft.id || String(draft.id).indexOf('tmp_') === 0;
    const tot = Store.menuTotals(draft);
    const s = state();
    const pTarget = E.proteinTarget(s);
    const cTarget = E.calorieTarget(s);
    const meals = (draft.meals || []).map(function (meal, i) {
      const mt = Store.mealTotals(meal);
      const foods = (meal.foods || []).map(function (f, fi) {
        return '<div class="meal-food"><div>' + esc(f.name) + ' ×' + (f.qty || 1) + cookAltHtml(f, f.qty) + '</div>' +
          '<div>' + Math.round((f.protein || 0) * (f.qty || 1)) + 'ג׳' +
          ' <button type="button" class="linkish" data-action="del-menu-food" data-mi="' + i + '" data-fi="' + fi + '">הסרה</button></div></div>';
      }).join('') || '<p class="kicker">אין מאכלים עדיין</p>';
      return '<div class="builder-meal">' +
        '<div class="builder-head">' +
        '<span class="drag-handle" data-action="drag-meal" data-index="' + i + '">⠿</span>' +
        '<input type="text" data-meal="' + i + '" data-mealk="name" value="' + esc(meal.name || '') + '" placeholder="שם הארוחה" />' +
        '<input type="time" lang="he-IL" dir="ltr" data-meal="' + i + '" data-mealk="time" value="' + esc(meal.time || '') + '" aria-label="שעה" />' +
        '<div class="reorder">' +
        '<button type="button" class="icon-btn" data-action="move-meal" data-index="' + i + '" data-dir="-1" aria-label="למעלה">↑</button>' +
        '<button type="button" class="icon-btn" data-action="move-meal" data-index="' + i + '" data-dir="1" aria-label="למטה">↓</button>' +
        '<button type="button" class="icon-btn" data-action="del-meal-row" data-index="' + i + '" aria-label="מחיקה">×</button>' +
        '</div></div>' +
        '<div class="meal-totals">' + fmtMacros(mt, true) + '</div>' +
        '<div class="meal-foods">' + foods + '</div>' +
        '<div class="chips">' + Store.listFoods().map(function (f) {
          return '<button type="button" class="chip" data-action="add-meal-food" data-mi="' + i + '" data-id="' + esc(f.id) + '">+ ' + esc(f.name) + '</button>';
        }).join('') + '</div>' +
        '</div>';
    }).join('');

    const slots = (C.MEAL_SLOTS || []).map(function (n) {
      return '<button type="button" class="chip" data-action="add-meal-slot" data-name="' + esc(n) + '">+ ' + esc(n) + '</button>';
    }).join('');

    return pageHead('<div><p class="kicker">בונה תפריט</p><h1>' + (isNew ? 'תפריט חדש' : 'עריכת תפריט') + '</h1></div>',
      '<button type="button" class="btn" data-action="close-menu">ביטול</button>', { noGear: true }) +
      '<section class="card">' +
      '<label class="field"><span>שם התפריט</span><input type="text" id="menu-name" value="' + esc(draft.name || '') + '" placeholder="למשל יום אימון" /></label>' +
      '<div class="field"><span>החלה אוטומטית</span><div class="chips">' +
      '<button type="button" class="chip' + (draft.applyOn === 'workout' ? ' active' : '') + '" data-action="menu-apply" data-val="workout">יום אימון</button>' +
      '<button type="button" class="chip' + (draft.applyOn === 'rest' ? ' active' : '') + '" data-action="menu-apply" data-val="rest">יום מנוחה</button>' +
      '<button type="button" class="chip' + (!draft.applyOn ? ' active' : '') + '" data-action="menu-apply" data-val="">ידני בלבד</button>' +
      '</div></div>' +
      '<div class="field"><span>ימים (אופציונלי)</span>' + daysChips(draft.days, 'toggle-menu-day') + '</div>' +
      '<p class="hp-legend">סה״כ יומי: ' + fmtMacros(tot, true) +
      ' · יעד חלבון ' + pTarget + (cTarget ? ' · יעד קלוריות ' + cTarget : '') + '</p>' +
      '</section>' +
      '<div class="section-title"><h2>ארוחות לפי סדר</h2></div>' + meals +
      '<section class="card"><h2>הוספת ארוחה</h2><div class="chips">' + slots +
      '<button type="button" class="chip" data-action="add-meal-slot" data-name="ארוחה">+ אחר</button></div></section>' +
      '<button type="button" class="btn primary wide" data-action="save-menu">שמירת תפריט</button>';
  }

  // v52: no menu yet → the way in sits above the fold, not under the logger
  // v68: the daily menu is optional — without one there is no big empty section
  function menuFirstRunCta(date) { return ''; }
  function menuToggleRow(date, menuOff) {
    const has = (Store.listMenus() || []).length || Store.getDayMenu(date);
    if (menuOff) {
      return '<div class="menu-opt"><span>תפריט יומי כבוי · רושמים חופשי</span>' +
        '<button type="button" class="btn tiny" data-action="menu-on">הפעלת תפריט</button></div>';
    }
    if (!has) {
      return '<div class="menu-opt"><span>רוצה תפריט יומי מוכן?</span>' +
        (MCx() ? '<button type="button" class="btn tiny" data-action="mc-open">✨ בניית תפריט</button>' : '') + '</div>';
    }
    return '<div class="menu-opt"><span>מעדיף לרשום חופשי?</span><button type="button" class="linkish" data-action="menu-off">הסתרת התפריט</button></div>';
  }


  // v58: one planned meal of today's menu with its three actions. Pending meals
  // get swipe layers (right = ate as planned, left = skip / replace) AND visible
  // buttons; the layers are decoration (aria-hidden), the buttons are the a11y path.
  function mealReplaceNames(date, meal) {
    return Store.mealReplacement(date, meal.id).map(function (r) { return String(r.label || r.name || '').replace(/\s*·.*$/, ''); }).filter(Boolean);
  }
  function todayMealCard(date, meal) {
    let st = meal.status || 'pending';
    const rows = Store.mealReplacement ? Store.mealReplacement(date, meal.id) : [];
    if (rows.length && st !== 'replaced') st = 'replaced';
    const da = 'data-date="' + date + '" data-mid="' + esc(meal.id) + '"';
    let footer;
    if (st === 'pending') {
      footer = '<div class="meal-actions" role="group" aria-label="פעולות לארוחה ' + esc(meal.name) + '">' +
        '<button type="button" class="btn primary ma-eat" data-action="eat-meal" ' + da + '>✓ אכלתי כמתוכנן</button>' +
        '<button type="button" class="btn ma-skip" data-action="skip-meal" ' + da + '>דילוג</button>' +
        '<button type="button" class="btn ma-swap" data-action="replace-meal" ' + da + '>החלפה</button></div>';
    } else if (st === 'replaced') {
      const t = rows.reduce(function (a, r) { a.p += Number(r.protein) || 0; a.k += Number(r.calories) || 0; return a; }, { p: 0, k: 0 });
      footer = '<div class="meal-replaced"><p class="kicker">הוחלפה ב: <b>' + esc(mealReplaceNames(date, meal).join(' · ') || 'מאכל אחר') + '</b></p>' +
        '<p class="ma-sub">' + Math.round(t.p) + ' חל׳ · ' + Math.round(t.k) + ' קק״ל נרשמו ביומן</p></div>' +
        '<div class="live-actions"><button type="button" class="linkish" data-action="undo-meal" ' + da + '>ביטול</button></div>';
    } else {
      footer = '<div class="live-actions"><p class="kicker">' + (st === 'eaten' ? 'נאכלה ✓' : 'דולגה') + '</p>' +
        '<button type="button" class="linkish" data-action="undo-meal" ' + da + '>ביטול</button></div>';
    }
    const card = mealDishCard(meal, 'd' + date + '-' + meal.id, {
      cls: st,
      footer: footer,
      itemAction: st === 'pending' ? function (f) {
        return '<button type="button" class="linkish" data-action="swap-food" ' + da + ' data-fid="' + esc(f.id) + '">החלפת מרכיב</button>';
      } : null
    });
    if (st !== 'pending') {
      const key = date + ':' + meal.id;
      const expanded = !!(ui.mealExpanded && ui.mealExpanded[key]);
      let macros, statusTxt;
      if (st === 'replaced') {
        const t = rows.reduce(function (a, r) { a.p += Number(r.protein) || 0; a.k += Number(r.calories) || 0; return a; }, { p: 0, k: 0 });
        macros = Math.round(t.p) + ' חל׳ · ' + Math.round(t.k) + ' קק״ל';
        statusTxt = 'הוחלפה ב: ' + (mealReplaceNames(date, meal).join(' · ') || 'מאכל אחר');
      } else {
        const mt = Store.mealTotals(meal);
        macros = Math.round(mt.protein) + ' חל׳ · ' + Math.round(mt.calories) + ' קק״ל';
        statusTxt = st === 'eaten' ? 'נאכלה ✓' : 'דולגה';
      }
      const row = '<div class="meal-done-row">' +
        '<button type="button" class="meal-done-main" data-action="toggle-done-meal" ' + da +
        ' aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
        '<span class="meal-done-title">' + (meal.time ? '<span class="meal-time">' + ltr(meal.time) + '</span> ' : '') +
        '<strong>' + esc(meal.name) + '</strong></span>' +
        '<span class="meal-done-macros">' + esc(macros) + '</span>' +
        '<span class="meal-done-status">' + esc(statusTxt) + '</span>' +
        '<span class="chev" aria-hidden="true">‹</span></button>' +
        '<button type="button" class="linkish meal-done-undo" data-action="undo-meal" ' + da + '>ביטול</button></div>';
      return '<div class="meal-swipe done st-' + st + (expanded ? ' is-open' : '') + '">' + row + (expanded ? card : '') + '</div>';
    }
    return '<div class="meal-swipe" ' + da + '>' +
      '<div class="swipe-bg swipe-eat" aria-hidden="true"><button type="button" tabindex="-1" data-action="eat-meal" ' + da + '><span class="sw-ico">✓</span>אכלתי</button></div>' +
      '<div class="swipe-bg swipe-more" aria-hidden="true">' +
      '<button type="button" tabindex="-1" class="sw-skip" data-action="skip-meal" ' + da + '><span class="sw-ico">⤼</span>דילוג</button>' +
      '<button type="button" tabindex="-1" class="sw-swap" data-action="replace-meal" ' + da + '><span class="sw-ico">⇄</span>החלפה</button></div>' +
      '<div class="swipe-card">' + card + '</div></div>';
  }

  // swipe: pointer events (touch + mouse); the card is touch-action: pan-y, so
  // vertical scrolling stays with the browser and a horizontal drag is ours
  const SW_EAT_W = 92, SW_MORE_W = 168;
  const swipe = { el: null, card: null, x0: 0, y0: 0, base: 0, dx: 0, locked: false, id: null, openCard: null };
  function swipeSet(card, x, anim) {
    card.style.transition = anim ? 'transform .22s cubic-bezier(.22,1,.36,1)' : 'none';
    card.style.transform = x ? 'translateX(' + Math.round(x) + 'px)' : '';
    const wrap = card.parentNode;
    wrap.classList.toggle('sw-right', x > 2);
    wrap.classList.toggle('sw-left', x < -2);
  }
  function swipeClose(anim) {
    if (swipe.openCard) { swipeSet(swipe.openCard, 0, anim !== false); swipe.openCard.parentNode.removeAttribute('data-open'); swipe.openCard = null; }
  }
  function swipeDown(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const card = ev.target.closest && ev.target.closest('.meal-swipe[data-mid] .swipe-card');
    if (swipe.openCard && (!card || card !== swipe.openCard)) { if (!ev.target.closest('.swipe-bg')) swipeClose(); }
    if (!card) return;
    if (ev.target.closest('input, textarea, select')) return;
    swipe.card = card; swipe.x0 = ev.clientX; swipe.y0 = ev.clientY; swipe.dx = 0; swipe.locked = false; swipe.id = ev.pointerId;
    swipe.base = card === swipe.openCard ? -SW_MORE_W : 0;
  }
  function swipeMove(ev) {
    const card = swipe.card;
    if (!card || ev.pointerId !== swipe.id) return;
    const dx = ev.clientX - swipe.x0, dy = ev.clientY - swipe.y0;
    if (!swipe.locked) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe.card = null; return; }
      if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      swipe.locked = true;
      try { card.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
    const w = card.offsetWidth || 320;
    let x = swipe.base + dx;
    if (x > 0) x = Math.min(x, w * 0.85);
    if (x < -SW_MORE_W) x = -SW_MORE_W - Math.pow(-x - SW_MORE_W, 0.7);
    swipe.dx = x;
    swipeSet(card, x, false);
  }
  function swipeUp(ev) {
    const card = swipe.card;
    if (!card || ev.pointerId !== swipe.id) return;
    swipe.card = null;
    if (!swipe.locked) return;
    ui.swipeAt = Date.now();
    try { card.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    const wrap = card.parentNode;
    const w = card.offsetWidth || 320;
    const x = swipe.dx;
    if (x > Math.max(SW_EAT_W + 8, w * 0.3)) {
      // committed: ate as planned
      swipeSet(card, w, true);
      const date = wrap.dataset.date, mid = wrap.dataset.mid;
      setTimeout(function () { doMealAction('eat', date, mid); }, 120);
      return;
    }
    if (x < -70) {
      swipeSet(card, -SW_MORE_W, true); wrap.setAttribute('data-open', 'more'); swipe.openCard = card;
      return;
    }
    swipeSet(card, 0, true); wrap.removeAttribute('data-open');
    if (swipe.openCard === card) swipe.openCard = null;
  }
  function swipeCancel(ev) {
    if (swipe.card && swipe.locked) { swipeSet(swipe.card, swipe.base, true); }
    swipe.card = null;
  }
  function bindMealSwipe() {
    document.addEventListener('pointerdown', swipeDown);
    document.addEventListener('pointermove', swipeMove);
    document.addEventListener('pointerup', swipeUp);
    document.addEventListener('pointercancel', swipeCancel);
    // a drag must not end in a click on whatever is under the finger
    document.addEventListener('click', function (ev) {
      if (ui.swipeAt && Date.now() - ui.swipeAt < 350) { ui.swipeAt = 0; ev.stopPropagation(); ev.preventDefault(); }
    }, true);
  }

  // the three actions, each with one undo toast (v57: toasts after a toast are not swallowed)
  function doMealAction(kind, date, mid) {
    const day = Store.getDayMenu(date);
    const meal = day && (day.meals || []).find(function (m) { return m.id === mid; });
    if (!meal) return;
    const prev = meal.status || 'pending';
    const name = meal.name || 'הארוחה';
    swipeClose(false);
    if (kind === 'eat') {
      Store.setMealStatus(date, mid, 'eaten');
      haptic(14);
      toastUndo(name + ' נרשמה כמתוכנן', function () { Store.setMealStatus(date, mid, prev); });
    } else if (kind === 'skip') {
      Store.setMealStatus(date, mid, 'skipped');
      toastUndo(name + ' דולגה', function () { Store.setMealStatus(date, mid, prev); });
    }
  }

  // ---------- «החלפה»: the bottom sheet: past picks, built-in table, Open Food Facts ----------
  function repState() { return ui.modal && ui.modal.type === 'meal-replace' ? ui.modal.props : null; }
  function repStep(it, dir) {
    const g = Number(it.grams) || 0;
    const food = it.dbId && root.FitFood.byId ? root.FitFood.byId[it.dbId] : null;
    const unit = food && food.u && food.u.g ? food.u.g : (Number(it.servingG) > 0 ? Number(it.servingG) : 0);
    const step = unit && unit <= 250 ? unit : (g >= 200 ? 25 : 10);
    return root.FitFood.rescale(it, Math.max(step, g + dir * step));
  }
  function repSuggestHtml(r) {
    const F = root.FitFood;
    const t = qlSearchText(r.text);
    r.sugg = [];
    const push = function (src, item) { r.sugg.push({ src: src, item: item }); return r.sugg.length - 1; };
    const row = function (k, title, sub, badge) {
      return '<button type="button" class="list-item ql-sugg-item" data-action="rep-pick" data-k="' + k + '">' +
        '<div class="title">' + esc(title) + (badge ? ' <span class="badge-mini">' + esc(badge) + '</span>' : '') + '</div><div class="sub">' + esc(sub) + '</div></button>';
    };
    if (!String(r.text || '').trim()) {
      const picks = Store.pastPicks ? Store.pastPicks('', 8) : [];
      if (!picks.length) return '<p class="hp-legend">כתבו שם מאכל, למשל «שווארמה» או «פיתה».</p>';
      return '<span class="kicker">נבחרו בעבר</span><div class="food-chips">' + picks.map(function (pk) {
        return '<button type="button" class="chip food-chip" data-action="rep-pick" data-k="' + push(pk.kind, pk.item) + '">' + esc(pk.name) + ' <span>' + Math.round(pk.item.calories || 0) + '</span></button>';
      }).join('') + '</div>';
    }
    if (!t) return '<p class="hp-legend">כתבו שם של מאכל אחד כדי לחפש.</p>';
    const mine = Store.pastPicks ? Store.pastPicks(t, 4) : [];
    const local = F && F.searchLocal ? F.searchLocal(t, 5).filter(function (it) { return !mine.some(function (pk) { return pk.item.dbId && pk.item.dbId === it.dbId; }); }) : [];
    let html = '';
    if (mine.length) html += '<p class="ql-sec">נבחרו בעבר</p><div class="list">' + mine.map(function (pk) {
      return row(push(pk.kind, pk.item), pk.name, (pk.item.grams ? pk.item.grams + ' ג׳ · ' : '') + macroLine(pk.item), pk.uses > 1 ? pk.uses + ' פעמים' : '');
    }).join('') + '</div>';
    if (local.length) html += '<p class="ql-sec">מהמאגר המובנה</p><div class="list">' + local.map(function (it) { return row(push('db', it), it.label, macroLine(it), ''); }).join('') + '</div>';
    const off = r.off && r.off.q === t ? r.off : null;
    if (off && off.loading) html += '<p class="kicker ql-off-wait"><span class="spin" aria-hidden="true"></span> מחפש ב-Open Food Facts…</p>';
    else if (off && off.error) html += '<p class="kicker">' + esc(off.error) + '</p><button type="button" class="btn tiny" data-action="rep-off" data-q="' + esc(t) + '">נסה שוב</button>';
    else if (off && off.results) html += '<p class="ql-sec">Open Food Facts</p>' + (off.results.length ? '<div class="list">' + off.results.map(function (it) {
      return row(push('off', it), it.name, it.grams + ' ג׳ · ' + macroLine(it), '');
    }).join('') + '</div>' : '<p class="kicker">לא נמצא ב-Open Food Facts.</p>') + '<p class="hp-legend off-attr">נתונים: Open Food Facts</p>';
    else html += '<button type="button" class="btn tiny ql-off-btn" data-action="rep-off" data-q="' + esc(t) + '">חיפוש «' + esc(t) + '» ב-Open Food Facts</button>';
    if (!mine.length && !local.length && !off) html = '<p class="hp-legend">לא נמצא במאגר שלך. אפשר לחפש ב-Open Food Facts.</p>' + html;
    return html;
  }
  function refreshRepSugg() {
    const r = repState(); const el = document.getElementById('rep-sugg');
    if (r && el) el.innerHTML = repSuggestHtml(r);
  }
  function renderMealReplaceSheet() {
    const r = repState() || {};
    const day = Store.getDayMenu(r.date);
    const meal = day && (day.meals || []).find(function (m) { return m.id === r.mealId; });
    if (!meal) return '<div class="sheet"><p>הארוחה לא נמצאה</p></div>';
    const mt = Store.mealTotals(meal);
    const items = r.items || [];
    const tot = items.reduce(function (a, it) { a.p += Number(it.protein) || 0; a.k += Number(it.calories) || 0; return a; }, { p: 0, k: 0 });
    return '<div class="sheet rep-sheet" role="dialog" aria-label="החלפת ארוחה"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>מה אכלת ב' + esc(meal.name) + '?</h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<p class="rep-plan">במקום: <b>' + esc(meal.dish || (root.FitFood && root.FitFood.dishName ? root.FitFood.dishName(meal.foods) : 'התפריט')) + '</b> · ' + Math.round(mt.protein) + ' חל׳ · ' + Math.round(mt.calories) + ' קק״ל</p>' +
      '<input type="text" id="rep-text" class="rep-input" placeholder="חיפוש מאכל…" autocomplete="off" enterkeyhint="search" value="' + esc(r.text || '') + '" />' +
      '<div id="rep-sugg" class="rep-sugg">' + repSuggestHtml(r) + '</div>' +
      (items.length ? '<div class="section-title"><h2>נבחר</h2></div><div class="rep-items">' + items.map(function (it, i) {
        const g = Math.round(Number(it.grams) || 0);
        return '<div class="rep-item"><div class="rep-name">' + esc(it.label || it.name) + '<div class="ql-macros">' + esc(macroLine(it)) + '</div></div>' +
          '<div class="rep-ctl"><button type="button" class="icon-btn" data-action="rep-step" data-i="' + i + '" data-d="-1" aria-label="פחות">−</button>' +
          '<label class="ql-grams"><input type="number" min="1" step="5" inputmode="numeric" data-rep-grams="' + i + '" value="' + g + '" aria-label="גרמים" /> ג׳</label>' +
          '<button type="button" class="icon-btn" data-action="rep-step" data-i="' + i + '" data-d="1" aria-label="יותר">+</button>' +
          '<button type="button" class="icon-btn" data-action="rep-del" data-i="' + i + '" aria-label="הסרה">×</button></div></div>';
      }).join('') + '</div>' : '') +
      '<div class="rep-foot"><button type="button" class="btn primary wide" data-action="rep-confirm"' + (items.length ? '' : ' disabled') + '>' +
      (items.length ? 'החלפה · ' + Math.round(tot.p) + ' חל׳ · ' + Math.round(tot.k) + ' קק״ל' : 'בחרו מאכל להחלפה') + '</button></div></div>';
  }

  function renderTodayMeals(date) {
    Store.autoApplyMenu(date);
    const day = Store.getDayMenu(date);
    const menus = Store.listMenus();
    // v52: the memory card lives only in the chat; the chat is the only way
    // to build a menu (no manual builder)
    const header = '<div class="section-title" id="today-menu"><h2>תפריט היום</h2>' +
      '<button type="button" class="linkish" data-action="mc-open">✨ ' + (menus.length ? 'שינוי בצ׳אט' : 'בונים בצ׳אט') + '</button></div>';
    if (!day) {
      if (!menus.length) return '';
      return header + renderMenuList();
    }
    const eaten = (day.meals || []).filter(function (m) { return m.status === 'eaten' || m.status === 'replaced'; }).length;
    const total = (day.meals || []).length;
    const s = state();
    const nut = E.nutritionOn(s, date) || { protein: 0 };
    const pTarget = E.proteinTarget(s);
    const cards = (day.meals || []).map(function (meal) { return todayMealCard(date, meal); }).join('');
    return header +
      '<p class="plan-progress">' + eaten + ' מתוך ' + total + ' ארוחות · חלבון עד כה ' +
      Math.round(Number(nut.protein) || 0) + ' מתוך ' + pTarget + '</p>' +
      '<p class="kicker" style="margin-bottom:8px">' + esc(day.menuName || '') + '</p>' +
      cards +
      (menus.length > 1 || (menus[0] && MCx() && menus[0].name !== MCx().MENU_NAME) ? '<details class="card" style="margin-top:8px"><summary>תפריטים שמורים</summary>' + renderMenuList() + '</details>' : '');
  }

  const CARDIO_SESSION_KEY = 'hazi-fit-cardio-session';

  function loadCardioSession() {
    if (ui.cardio) return ui.cardio;
    try {
      let raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CARDIO_SESSION_KEY) : null;
      if (!raw && typeof sessionStorage !== 'undefined') raw = sessionStorage.getItem(CARDIO_SESSION_KEY);
      if (raw) ui.cardio = JSON.parse(raw);
    } catch (err) { /* ignore */ }
    return ui.cardio || null;
  }

  function persistCardio() {
    try {
      // v59: survives closing the app (was sessionStorage)
      if (typeof localStorage !== 'undefined') {
        if (ui.cardio) localStorage.setItem(CARDIO_SESSION_KEY, JSON.stringify(ui.cardio));
        else localStorage.removeItem(CARDIO_SESSION_KEY);
      }
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(CARDIO_SESSION_KEY);
    } catch (err) { /* ignore */ }
  }

  function stopCardioClock() {
    if (ui.cardioTimer) {
      clearInterval(ui.cardioTimer);
      ui.cardioTimer = 0;
    }
  }

  function releaseCardioWake() {
    if (ui.cardioWake && ui.cardioWake.release) {
      try { ui.cardioWake.release(); } catch (err) { /* ignore */ }
    }
    ui.cardioWake = null;
  }

  function requestCardioWake() {
    releaseCardioWake();
    if (!navigator.wakeLock || !navigator.wakeLock.request) return;
    navigator.wakeLock.request('screen').then(function (lock) { ui.cardioWake = lock; }).catch(function () {});
  }

  function startCardioClock() {
    stopCardioClock();
    if (!ui.cardio || !ui.cardio.running) return;
    ui.cardioTimer = setInterval(function () {
      const el = document.getElementById('cardio-timer');
      if (!el || !ui.cardio) return;
      el.textContent = E.formatCardioClock(E.cardioElapsedMs(ui.cardio, Date.now()));
    }, 250);
  }

  function clearCardio() {
    stopCardioClock();
    releaseCardioWake();
    ui.cardio = null;
    persistCardio();
  }

  function cardioIsOpen() {
    const sess = loadCardioSession();
    if (!sess) return false;
    return !!(sess.running || (Number(sess.elapsedMs) > 0) || (Number(sess.durationMin) > 0));
  }

  function cardioResumeBar() {
    if (!cardioIsOpen()) return '';
    const sess = ui.cardio;
    const act = E.cardioActivityById && sess.activityId ? E.cardioActivityById(sess.activityId) : null;
    const name = sess.label || (act && act.label) || 'אירובי';
    const clock = E.formatCardioClock(E.cardioElapsedMs(sess, Date.now()));
    return '<button type="button" class="btn primary wide" data-action="resume-cardio" style="margin-bottom:12px">חזרה ל' + esc(name) + ' · ' + ltr(clock) + '</button>';
  }

  function whoopTag(on) {
    return on ? ' <span class="whoop-tag">מ-Whoop</span>' : '';
  }

  function formatHrZones(zones) {
    if (!zones) return '';
    const labels = ['Z0', 'Z1', 'Z2', 'Z3', 'Z4', 'Z5'];
    const bits = [];
    for (let i = 0; i <= 5; i++) {
      const ms = Number(zones[i] != null ? zones[i] : zones['zone_' + i]);
      if (!ms || ms < 30000) continue;
      const mins = Math.max(1, Math.round(ms / 60000));
      bits.push(labels[i] + ' ' + mins + ' דק׳');
    }
    return bits.join(' · ');
  }

  function applyLocalWhoopToCardio() {
    loadCardioSession();
    if (!ui.cardio || !E.applyWhoopToCardioSession) return null;
    const res = E.applyWhoopToCardioSession(ui.cardio, state().workouts || []);
    if (res && res.session) {
      ui.cardio = res.session;
      persistCardio();
    }
    return res;
  }

  var cardioWhoopPull = null;
  function pullWhoopIntoCardio() {
    applyLocalWhoopToCardio();
    const sync = root.FitSync;
    if (!sync || !sync.status || !sync.status().signedIn || !sync.whoopReady || !sync.whoopReady()) return Promise.resolve();
    if (cardioWhoopPull) return cardioWhoopPull;
    if (!sync.whoopRefresh) return Promise.resolve();
    const open = !!(ui.modal && (ui.modal.type === 'cardio-log' || ui.modal.type === 'start-cardio'));
    cardioWhoopPull = sync.whoopRefresh().then(function () {
      return sync.syncNow ? sync.syncNow() : null;
    }).then(function () {
      const res = applyLocalWhoopToCardio();
      if (open) render();
      else if (res && res.filled && res.filled.length) render();
    }).catch(function () { /* keep the unsaved session even if Whoop is late */ }).then(function () {
      cardioWhoopPull = null;
    });
    return cardioWhoopPull;
  }

  function openCardioLog(activityId) {
    loadCardioSession();
    const act = (E.cardioActivityById && E.cardioActivityById(activityId)) || { id: 'other', label: 'אחר' };
    if (!ui.cardio || ui.cardio.activityId !== act.id) {
      ui.cardio = {
        activityId: act.id,
        label: act.id === 'other' ? '' : act.label,
        running: false,
        startedAt: null,
        periodStart: null,
        elapsedMs: 0,
        durationMin: '',
        durationEdited: false,
        distanceKm: '',
        avgHr: '',
        maxHr: '',
        strain: '',
        kcal: '',
        kilojoule: '',
        hrZones: null,
        rpe: '',
        notes: '',
        fromWhoop: {},
        whoopId: '',
        date: E.todayISO()
      };
    }
    persistCardio();
    applyLocalWhoopToCardio();
    openModal('cardio-log', { activityId: act.id });
    pullWhoopIntoCardio();
  }

  function toggleCardioTimer() {
    loadCardioSession();
    if (!ui.cardio) return;
    if (ui.cardio.running) {
      ui.cardio.elapsedMs = E.cardioElapsedMs(ui.cardio, Date.now());
      ui.cardio.running = false;
      ui.cardio.startedAt = null;
      ui.cardio.endedAt = Date.now();
      if (!ui.cardio.durationEdited) {
        const mins = E.cardioDurationMin(Object.assign({}, ui.cardio, { durationMin: '' }), Date.now());
        if (mins > 0) ui.cardio.durationMin = mins;
      }
      stopCardioClock();
      releaseCardioWake();
      persistCardio();
      applyLocalWhoopToCardio();
      render();
      pullWhoopIntoCardio();
      return;
    }
    ui.cardio.running = true;
    ui.cardio.startedAt = Date.now();
    if (!ui.cardio.periodStart) ui.cardio.periodStart = Date.now();
    startCardioClock();
    requestCardioWake();
    persistCardio();
    render();
  }

  function syncCardioField(el) {
    loadCardioSession();
    if (!ui.cardio || !el || !el.dataset.cardio) return;
    const key = el.dataset.cardio;
    if (key === 'durationMin') {
      ui.cardio.durationMin = el.value;
      ui.cardio.durationEdited = true;
    } else {
      ui.cardio[key] = el.value;
    }
    if (ui.cardio.fromWhoop && ui.cardio.fromWhoop[key]) delete ui.cardio.fromWhoop[key];
    persistCardio();
  }

  function discardCardioSession() {
    clearCardio();
    closeModal();
  }

  function pushWorkoutDelete(id) {
    if (!id) return;
    Store.deleteWorkout(id);
    haptic();
    toastUndo('נמחק', function () {
      if (Store.undeleteWorkout) Store.undeleteWorkout(id);
    }, function () {
      if (root.FitSync && FitSync.syncNow && FitSync.status && FitSync.status().signedIn) {
        FitSync.syncNow().catch(function () {});
      }
    });
  }

  function saveCardioSession() {
    loadCardioSession();
    if (!ui.cardio) { toast('אין אימון אירובי'); return; }
    if (ui.cardio.running) {
      ui.cardio.elapsedMs = E.cardioElapsedMs(ui.cardio, Date.now());
      ui.cardio.running = false;
      ui.cardio.endedAt = Date.now();
      ui.cardio.startedAt = null;
    }
    applyLocalWhoopToCardio();
    const built = E.buildCardioWorkout(ui.cardio, Date.now());
    if (!built.ok) {
      toast('צריך משך או להפעיל את השעון');
      render();
      return;
    }
    Store.addWorkout(built.workout);
    if (Store.applyCardioWhoopBackfill) Store.applyCardioWhoopBackfill();
    const saved = built.workout;
    const label = saved.customType || 'אירובי';
    const mins = saved.duration;
    const bits = [mins + ' דק׳'];
    if (saved.avgHr) bits.push('דופק ' + saved.avgHr);
    if (saved.kcal) bits.push(saved.kcal + ' קק״ל');
    const pending = !saved.whoopId;
    clearCardio();
    closeModal();
    toast(label + ' נשמר · ' + bits.join(' · ') + (pending ? '. אם Whoop יסנכרן, המדדים ימולאו לבד' : ''));
    haptic(16);
    if (pending && root.FitSync && FitSync.whoopRefresh && FitSync.status && FitSync.status().signedIn) {
      FitSync.whoopRefresh().then(function () { return FitSync.syncNow && FitSync.syncNow(); }).catch(function () {});
    } else if (root.FitSync && FitSync.syncNow && FitSync.status && FitSync.status().signedIn) {
      FitSync.syncNow().catch(function () {});
    }
  }

  function renderStartKindSheet() {
    return '<div class="sheet" role="dialog" aria-label="התחלת אימון"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>התחלת אימון</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      cardioResumeBar() +
      '<div class="kind-pick">' +
      '<button type="button" class="kind-btn" data-action="start-kind" data-kind="strength">' +
      '<div class="title">כוח</div><div class="sub">האימונים ששמרת</div></button>' +
      '<button type="button" class="kind-btn" data-action="start-kind" data-kind="cardio">' +
      '<div class="title">אירובי</div><div class="sub">ריצה, הליכה ועוד</div></button>' +
      '</div></div>';
  }

  function renderCardioPickSheet() {
    const workouts = E.activeWorkouts ? E.activeWorkouts(state()) : (state().workouts || []);
    const list = E.sortCardioActivities ? E.sortCardioActivities(workouts) : ((C.CARDIO_ACTIVITIES || []).map(function (a) {
      return { id: a.id, label: a.label, count: 0 };
    }));
    const rows = list.map(function (act) {
      const sub = act.count ? (act.count === 1 ? 'פעם אחת' : (act.count + ' פעמים')) : '';
      return '<button type="button" class="list-item" data-action="pick-cardio" data-id="' + esc(act.id) + '">' +
        '<div class="title">' + esc(act.label) + '</div>' +
        (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') +
        '</button>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-label="אימון אירובי"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>אימון אירובי</h2>' +
      '<button type="button" class="btn ghost" data-action="open-start">חזרה</button></div>' +
      cardioResumeBar() +
      '<div class="list">' + rows + '</div></div>';
  }

  function renderCardioLogSheet() {
    loadCardioSession();
    const sess = ui.cardio || {};
    const from = sess.fromWhoop || {};
    const act = (E.cardioActivityById && E.cardioActivityById(sess.activityId)) || { id: 'other', label: 'אחר' };
    const title = act.id === 'other' ? (sess.label || 'אירובי') : (act.label || 'אירובי');
    const clock = E.formatCardioClock(E.cardioElapsedMs(sess, Date.now()));
    const running = !!sess.running;
    const toggle = running ? 'עצירה' : (Number(sess.elapsedMs) > 0 ? 'המשך' : 'התחלה');
    const otherField = act.id === 'other'
      ? ('<label class="field"><span>שם הפעילות</span>' +
        '<input type="text" data-cardio="label" value="' + esc(sess.label || '') + '" placeholder="למשל קיקבוקס" /></label>')
      : '';
    const extras = [];
    if (sess.maxHr) extras.push('<div class="cardio-metric">דופק מקסימלי ' + ltr(String(sess.maxHr)) + ' bpm' + whoopTag(from.maxHr) + '</div>');
    if (sess.kcal) extras.push('<div class="cardio-metric">' + ltr(String(sess.kcal)) + ' קק״ל' + whoopTag(from.kcal || from.kilojoule) + '</div>');
    if (sess.strain) extras.push('<div class="cardio-metric">Strain ' + ltr(String(sess.strain)) + whoopTag(from.strain) + '</div>');
    const zones = formatHrZones(sess.hrZones);
    if (zones) extras.push('<div class="cardio-metric">' + esc(zones) + whoopTag(from.hrZones) + '</div>');
    return '<div class="sheet" role="dialog" aria-label="' + esc(title) + '"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(title) + '</h2>' +
      '<button type="button" class="btn ghost" data-action="start-kind" data-kind="cardio">חזרה</button></div>' +
      otherField +
      '<div class="cardio-clock">' +
      '<div id="cardio-timer" class="clock" dir="ltr">' + clock + '</div>' +
      '<div class="cardio-clock-actions">' +
      '<button type="button" class="btn ' + (running ? '' : 'primary') + ' wide" data-action="cardio-toggle">' + toggle + '</button>' +
      '</div></div>' +
      '<p class="hp-legend">המשך נשמר לפי השעון. אפשר גם למלא ידנית. דופק, קלוריות ומאמץ יימשכו מ-Whoop כשיסתנכרן.</p>' +
      '<label class="field"><span>משך (דקות)</span>' +
      '<input type="number" min="1" step="1" inputmode="numeric" data-cardio="durationMin" value="' + esc(sess.durationMin || '') + '" placeholder="לפי השעון" /></label>' +
      '<label class="field"><span>מרחק (ק״מ) · רשות' + whoopTag(from.distanceKm) + '</span>' +
      '<input type="number" min="0" step="0.1" inputmode="decimal" data-cardio="distanceKm" value="' + esc(sess.distanceKm || '') + '" /></label>' +
      '<label class="field"><span>דופק ממוצע · רשות' + whoopTag(from.avgHr) + '</span>' +
      '<input type="number" min="0" step="1" inputmode="numeric" data-cardio="avgHr" value="' + esc(sess.avgHr || '') + '" /></label>' +
      (extras.length ? '<div class="cardio-whoop-metrics">' + extras.join('') + '</div>' : '') +
      '<label class="field"><span>RPE (1–10) · רשות</span>' +
      '<input type="number" min="1" max="10" step="1" inputmode="numeric" data-cardio="rpe" value="' + esc(sess.rpe || '') + '" /></label>' +
      '<label class="field"><span>הערות · רשות</span>' +
      '<textarea data-cardio="notes" placeholder="איך הרגשתם…">' + esc(sess.notes || '') + '</textarea></label>' +
      '<button type="button" class="btn primary wide" data-action="save-cardio" style="margin-top:12px">שמירה</button>' +
      '<button type="button" class="btn danger wide" data-action="discard-cardio" style="margin-top:8px">מחיקה</button></div>';
  }

  function renderStartSheet() {
    const progs = Store.listPrograms();
    const pIdx = function (t) { const p = Store.templateProgram(t); return p ? progs.findIndex(function (x) { return x.id === p.id; }) : 999; };
    const list = Store.listTemplates().map(function (t, i) { return { t: t, i: i }; }).sort(function (a, b) { return (pIdx(a.t) - pIdx(b.t)) || (a.i - b.i); }).map(function (x) { return x.t; });
    const today = new Date().getDay();
    const rec = list.filter(function (t) { return (t.days || []).map(Number).indexOf(today) >= 0; });
    const rows = list.map(function (tpl) {
      const isRec = rec.some(function (r) { return r.id === tpl.id; });
      const n = (tpl.exercises || []).length;
      return '<button type="button" class="list-item' + (isRec ? ' on' : '') + '" data-action="start-template" data-id="' + esc(tpl.id) + '">' +
        '<div class="title">' + esc(tpl.name) + (isRec ? ' · היום' : '') + '</div>' +
        '<div class="sub">' + (Store.templateProgram(tpl) ? esc(Store.templateProgram(tpl).name) + ' · ' : '') + n + ' תרגילים</div></button>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-label="אימון כוח"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>אימון כוח</h2>' +
      '<button type="button" class="btn ghost" data-action="open-start">חזרה</button></div>' +
      (rows ? '<div class="list">' + rows + '</div>' : '<p class="hp-legend">אין תבניות עדיין. אפשר להתחיל אימון חופשי או לבנות תבנית.</p>') +
      '<button type="button" class="btn wide" data-action="start-live" style="margin-top:12px">אימון חופשי</button>' +
      '<button type="button" class="btn wide" data-action="new-template" style="margin-top:8px">בניית תבנית חדשה</button>' +
      '<button type="button" class="btn wide" data-action="wc-open" style="margin-top:8px">✨ תוכנית בצ׳אט עם AI</button></div>';
  }

  function renderStartPreview() {
    const id = (ui.modal && ui.modal.props && ui.modal.props.templateId) || '';
    const tpl = Store.getTemplate(id);
    if (!tpl) return '<div class="sheet"><p>התבנית לא נמצאה</p></div>';
    const rows = (tpl.exercises || []).map(function (tex, i) {
      const name = E.normName(tex.name);
      const rec = E.recommendNextLoad ? E.recommendNextLoad(state(), name, {
        sets: Number(tex.sets) || 3,
        repsMin: tex.repsMin,
        repsMax: tex.repsMax,
        repsMode: tex.repsMode,
        bodyweight: tex.bodyweight,
        static: tex.static
      }) : null;
      const sid = tex.supersetId;
      const ssPrev = !!(sid && i > 0 && tpl.exercises[i - 1].supersetId === sid);
      const ssHead = !!(sid && !ssPrev && tpl.exercises[i + 1] && tpl.exercises[i + 1].supersetId === sid);
      return '<div class="preview-ex' + (sid && (ssHead || ssPrev) ? ' superset' : '') + '">' +
        (ssHead ? '<div class="ss-label">סופרסט</div>' : '') +
        '<div class="title">' + (i + 1) + '. ' + esc(name) + '</div>' +
        (rec ? renderLoadRecLine(rec, '') : '<p class="hp-legend">אין היסטוריה — בלי המלצה</p>') +
        '</div>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-label="תצוגת אימון"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(tpl.name) + '</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<p class="hp-legend">המלצה לכל תרגיל לפי האימון הקודם. אפשר לשנות בתוך האימון.</p>' +
      '<div class="preview-list">' + (rows || '<p class="hp-legend">אין תרגילים בתבנית.</p>') + '</div>' +
      '<button type="button" class="btn primary wide" data-action="start-template-go" data-id="' + esc(tpl.id) + '">התחלת אימון</button></div>';
  }

  function renderLevelUp() {
    const lv = (ui.modal.props || {}).level || '';
    return '<div class="dialog celebrate" role="dialog" aria-label="עליית רמה">' +
      badgeArt({ icon: '⭐' }) +
      '<div class="level-burst">' + lv + '</div>' +
      '    <h2>רמה חדשה!</h2><p>הגעתם לרמה ' + lv + '. כך ממשיכים לצבור XP.</p>' +
      '<button type="button" class="btn primary wide" data-action="close">יאללה</button></div>';
  }

  function renderUnlock() {
    const b = (ui.modal.props || {}).badge || {};
    return '<div class="dialog celebrate" role="dialog" aria-label="הישג חדש">' +
      badgeArt(b) +
      '<h2>' + esc(b.title || 'הישג חדש') + '</h2>' +
      '<p>' + esc(b.desc || '') + '</p>' +
      '<button type="button" class="btn primary wide" data-action="close">אש!</button></div>';
  }

  function renderSwapFoodSheet() {
    const foods = Store.listFoods();
    const sm = ui.swapMeal;
    let alts = [];
    if (sm && root.FitFood) {
      let item = null;
      let mealFoods = [];
      const day = Store.getDayMenu(sm.date);
      const meal = day && (day.meals || []).find(function (m) { return m.id === sm.mealId; });
      mealFoods = meal ? meal.foods : [];
      item = mealFoods.find(function (f) { return f.id === sm.foodId; });
      const prefs = memoryPrefs();
      if (item && item.dbId) alts = root.FitFood.swapOptions(item, prefs, mealFoods);
      sm.alts = alts;
    }
    return '<div class="sheet" role="dialog" aria-label="החלפת מאכל"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>החלפת מאכל להיום</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      (alts.length ? '<div class="section-title"><h2>חלופות עם ערכים דומים</h2></div><div class="list">' + alts.map(function (f, i) {
        return '<button type="button" class="list-item" data-action="pick-swap-alt" data-idx="' + i + '">' +
          '<div class="title">' + esc(f.name) + '</div>' + cookAltHtml(f) +
          '<div class="sub">' + Math.round(f.protein) + 'ג׳ חלבון · ' + Math.round(f.calories) + ' קק״ל</div></button>';
      }).join('') + '</div>' : '') +
      '<div class="section-title"><h2>מהקבועים שלך</h2></div>' +
      ('<div class="list">' + foods.map(function (f) {
        return '<button type="button" class="list-item" data-action="pick-swap-food" data-id="' + esc(f.id) + '">' +
          '<div class="title">' + esc(f.name) + '</div>' +
          '<div class="sub">' + (f.protein || 0) + 'ג׳ · ' + (f.calories || 0) + ' קק״ל</div></button>';
      }).join('') + '</div>') + '</div>';
  }

  function renderSwapExerciseSheet() {
    const props = (ui.modal && ui.modal.props) || {};
    const L = root.FitLive;
    const sess = L && L.getSession && L.getSession();
    const ex = sess && sess.exercises[Number(props.index)];
    if (!ex) return '<div class="sheet"><p>אין תרגיל</p></div>';
    const original = ex.insteadOf || ex.originalName || ex.name;
    const q = ui.swapQuery || '';
    const catalog = (Store.exerciseCatalog && Store.exerciseCatalog()) || (E.exerciseCatalog ? E.exerciseCatalog(state()) : []);
    const recent = (Store.substitutesFor ? Store.substitutesFor(original) : []).map(function (row) { return row.name; })
      .filter(function (n) { return E.foldName(n) !== E.foldName(ex.name); });
    const foldedQ = E.foldName ? E.foldName(q) : String(q || '').toLowerCase();
    function matches(n) {
      if (!foldedQ) return true;
      const fold = E.foldName ? E.foldName(n) : String(n || '').toLowerCase();
      return fold.indexOf(foldedQ) !== -1 || String(n).indexOf(String(q).trim()) !== -1;
    }
    const recentHit = recent.filter(matches);
    const rest = catalog.filter(function (n) {
      if (!matches(n)) return false;
      if (E.foldName(n) === E.foldName(ex.name)) return false;
      return recentHit.every(function (r) { return E.foldName(r) !== E.foldName(n); });
    });
    const canonical = String(q || '').trim() ? E.canonicalName(q, catalog) : '';
    const isNew = !!(canonical && E.foldName(canonical) !== E.foldName(ex.name)
      && catalog.every(function (n) { return E.foldName(n) !== E.foldName(canonical); }));
    function item(n, tag) {
      return '<button type="button" class="list-item" data-action="pick-swap-ex" data-name="' + esc(n) + '">' +
        '<div class="title">' + esc(n) + '</div>' +
        (tag ? '<div class="sub">' + esc(tag) + '</div>' : '') +
        '</button>';
    }
    return '<div class="sheet" role="dialog" aria-label="החלפת תרגיל"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>החלפה באימון הזה</h2>' +
      '<button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      (L.canSwapAlways && L.canSwapAlways()
        ? ('<div class="swap-scope" role="group" aria-label="היקף ההחלפה">' +
          '<button type="button" class="chip' + (ui.swapScope === 'always' ? '' : ' active') + '" data-action="swap-scope" data-scope="today" aria-pressed="' + (ui.swapScope !== 'always') + '">רק להיום</button>' +
          '<button type="button" class="chip' + (ui.swapScope === 'always' ? ' active' : '') + '" data-action="swap-scope" data-scope="always" aria-pressed="' + (ui.swapScope === 'always') + '">תמיד</button></div>' +
          '<p class="hp-legend">' + (ui.swapScope === 'always' ? 'מחליפים את «' + esc(original) + '» גם בתוכנית, לכל האימונים הבאים.' : 'התוכנית נשארת כמו שהיא. מחליפים את «' + esc(original) + '» רק באימון הנוכחי.') + '</p>')
        : '<p class="hp-legend">מחליפים את «' + esc(original) + '» באימון הנוכחי.</p>') +
      '<label class="field"><span>חיפוש או שם חדש</span>' +
      '<input type="text" id="swap-query" value="' + esc(q) + '" placeholder="למשל לחיצה במכונה" autocomplete="off" /></label>' +
      (isNew ? '<button type="button" class="btn primary wide" data-action="create-swap-ex">הוספת «' + esc(canonical) + '» לספרייה</button>' : '') +
      (recentHit.length ? ('<div class="section-title"><h2>הוחלפו לאחרונה</h2></div><div class="list">' +
        recentHit.map(function (n) { return item(n, 'תחליף קודם'); }).join('') + '</div>') : '') +
      '<div class="section-title"><h2>ספרייה</h2></div><div class="list">' +
      (rest.length ? rest.map(function (n) { return item(n); }).join('') : '<p class="hp-legend">אין תרגילים מתאימים.</p>') +
      '</div></div>';
  }

  function renderSaveMealSheet() {
    const p = (ui.modal && ui.modal.props) || {};
    const items = p.src === 'ql' ? (qlState().items || []).filter(function (it) { return !it.unmatched; }) : (Store.listFoodLog(p.date) || []);
    const rows = items.map(function (it, i) {
      return '<label class="sm-row"><input type="checkbox" data-sm-pick="' + i + '" checked /> <span>' + esc(it.label || it.name) + '</span><span class="kicker">' + Math.round(it.calories || 0) + ' קק״ל</span></label>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-label="ארוחה קבועה"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>שמירה כארוחה קבועה</h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<label class="field"><span>שם</span><input type="text" id="sm-name" maxlength="40" placeholder="למשל: הבוקר שלי" autocomplete="off" /></label>' +
      '<div class="sm-list">' + rows + '</div>' +
      '<button type="button" class="btn primary wide" data-action="sm-save-go">שמירה</button></div>';
  }
  function renderLiveSetSheet() {
    const p = (ui.modal && ui.modal.props) || {};
    const sess = root.FitLive && root.FitLive.getSession();
    const ex = sess && sess.exercises[Number(p.ex)];
    const row = ex && ex.sets[Number(p.set)];
    if (!row) return '<div class="sheet"><p>הסט לא נמצא</p><button type="button" class="btn" data-action="close">סגירה</button></div>';
    const st = isStaticEx(ex, ex.name);
    return '<div class="sheet live-set-sheet" role="dialog" aria-label="עריכת סט"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + esc(ex.name) + ' · סט ' + (Number(p.set) + 1) + '</h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<div class="set-edit-row">' +
      '<label class="field"><span>' + (isBwEx(ex, ex.name) ? 'תוספת משקל (ק״ג)' : 'משקל (ק״ג)') + '</span><input type="number" id="se-weight" min="0" step="0.5" inputmode="decimal" value="' + esc(row.weight) + '" /></label>' +
      (st ? '<label class="field"><span>שניות</span><input type="number" id="se-secs" min="1" inputmode="numeric" value="' + esc(row.secs) + '" /></label>'
        : '<label class="field"><span>חזרות</span><input type="number" id="se-reps" min="0" inputmode="numeric" value="' + esc(row.reps) + '" /></label>') +
      '</div>' +
      '<div class="live-actions"><button type="button" class="btn primary" data-action="live-set-save">שמירה</button>' +
      '<button type="button" class="btn danger" data-action="live-set-del">מחיקת הסט</button></div></div>';
  }

  function renderOverlay() {
    const overlay = document.getElementById('overlay');
    if (!ui.modal) {
      overlay.hidden = true;
      overlay.innerHTML = '';
      return;
    }
    overlay.hidden = false;
    const type = ui.modal.type;
    if (type !== 'scan') { stopScan(); delete overlay.dataset.scanKey; }
    if (type === 'workout') {
      overlay.innerHTML = renderWorkoutSheet();
      fillLastHints();
    } else if (type === 'weight') overlay.innerHTML = renderWeightSheet();
    else if (type === 'metrics') overlay.innerHTML = renderMetricsSheet();
    else if (type === 'confirm') overlay.innerHTML = renderConfirm();
    else if (type === 'prog-menu') overlay.innerHTML = renderProgMenuSheet();
    else if (type === 'prog-name') overlay.innerHTML = renderProgNameSheet();
    else if (type === 'prog-move') overlay.innerHTML = renderProgMoveSheet();
    else if (type === 'add-product') overlay.innerHTML = renderProductSheet();
    else if (type === 'scan') { renderScanOverlay(overlay); return; }
    else if (type === 'badge') overlay.innerHTML = renderBadgeDialog();
    else if (type === 'food') overlay.innerHTML = renderFoodSheet();
    else if (type === 'start-kind') overlay.innerHTML = renderStartKindSheet();
    else if (type === 'start') overlay.innerHTML = renderStartSheet();
    else if (type === 'start-cardio') overlay.innerHTML = renderCardioPickSheet();
    else if (type === 'cardio-log') overlay.innerHTML = renderCardioLogSheet();
    else if (type === 'start-preview') overlay.innerHTML = renderStartPreview();
    else if (type === 'levelup') overlay.innerHTML = renderLevelUp();
    else if (type === 'unlock') overlay.innerHTML = renderUnlock();
    else if (type === 'swap-food') overlay.innerHTML = renderSwapFoodSheet();
    else if (type === 'meal-replace') overlay.innerHTML = renderMealReplaceSheet();
    else if (type === 'whoop-detail') overlay.innerHTML = renderWhoopDetailSheet();
    else if (type === 'fit-detail') overlay.innerHTML = renderFitDetailSheet();
    else if (type === 'metric-info') overlay.innerHTML = renderMetricInfoSheet();
    else if (type === 'live-swap') overlay.innerHTML = renderSwapExerciseSheet();
    else if (type === 'save-meal') overlay.innerHTML = renderSaveMealSheet();
    else if (type === 'live-set') overlay.innerHTML = renderLiveSetSheet();
    else overlay.innerHTML = '';
    bindSheetDrag(overlay);
    if (type === 'cardio-log') startCardioClock();
    if (type === 'whoop-detail' || type === 'fit-detail') paintWidgetChart();
  }

  function workoutDraft() {
    return ui.modal && ui.modal.props && ui.modal.props.draft;
  }

  function renderWorkoutSheet() {
    const draft = workoutDraft();
    const isEdit = !!draft.id;
    const chips = C.WORKOUT_TYPES.map(function (t) {
      return '<button type="button" class="chip' + (draft.type === t.id ? ' active' : '') + '" data-action="draft-type" data-type="' + t.id + '">' + esc(t.label) + '</button>';
    }).join('');
    const exercises = (draft.exercises || []).map(function (ex, i) {
      const bw = isBwEx(ex, ex.name);
      return '<div class="ex-block">' +
        '<div class="ex-row">' +
        '<input type="text" data-ex="' + i + '" data-exk="name" placeholder="תרגיל" autocomplete="off" value="' + esc(ex.name || '') + '" />' +
        '<input type="number" data-ex="' + i + '" data-exk="sets" min="0" placeholder="סטים" value="' + esc(ex.sets || '') + '" />' +
        '<input type="number" data-ex="' + i + '" data-exk="' + (isStaticEx(ex, ex.name) ? 'secs' : 'reps') + '" min="0" placeholder="' + (isStaticEx(ex, ex.name) ? 'שניות' : 'חזרות') + '" value="' + esc((isStaticEx(ex, ex.name) ? (ex.secs || '') : (ex.reps || ''))) + '" />' +
        '<input type="number" data-ex="' + i + '" data-exk="weight" min="0" step="0.5" placeholder="' + (bw ? '+ ק״ג' : 'ק״ג') + '" value="' + esc(ex.weight || '') + '" />' +
        '<button type="button" class="icon-btn" data-action="remove-ex" data-index="' + i + '" aria-label="מחיקה">×</button>' +
        '</div>' +
        '<div class="builder-flags tight">' +
        '<button type="button" class="chip' + (bw ? ' active' : '') + '" data-action="toggle-sheet-bw" data-index="' + i + '">משקל גוף</button>' +
        '<button type="button" class="chip' + (isStaticEx(ex, ex.name) ? ' active' : '') + '" data-action="toggle-sheet-static" data-index="' + i + '">סטטי</button>' +
        (isStaticEx(ex, ex.name) ? staticBadge(ex, ex.name) : '') +
        (bw ? bwBadge(ex, ex.name) : '') +
        '</div>' +
        '<div class="ex-suggest" data-ex-suggest="' + i + '" hidden></div>' +
        '<div class="ex-last" data-ex-last="' + i + '"></div>' +
        '</div>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-labelledby="wo-title">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
      '<button type="button" class="btn ghost" data-action="close-modal">סגירה</button>' +
      '<h2 id="wo-title">' + (isEdit ? 'עריכת אימון' : 'אימון חדש') + '</h2>' +
      '<button type="button" class="btn primary" data-action="save-workout">שמירה</button>' +
      '</div>' +
      '<label class="field"><span>תאריך</span>' +
      '<input type="date" data-draft="date" value="' + esc(draft.date) + '" /></label>' +
      '<div class="field"><span>סוג אימון / קבוצת שרירים</span><div class="chips">' + chips + '</div></div>' +
      (draft.type === 'custom' ? '<label class="field"><span>סוג מותאם אישית</span><input type="text" data-draft="customType" value="' + esc(draft.customType || '') + '" placeholder="למשל ליבה, פונקציונלי…" /></label>' : '') +
      '<div class="field"><span>תרגילים (סטים / חזרות / משקל)</span>' + exercises +
      '<button type="button" class="btn" data-action="add-ex">+ תרגיל</button></div>' +
      '<label class="field"><span>משך (דקות)</span>' +
      '<input type="number" min="0" step="1" inputmode="numeric" data-draft="duration" value="' + esc(draft.duration || '') + '" /></label>' +
      '<label class="field"><span>הערות</span>' +
      '<textarea data-draft="notes" placeholder="איך היה האימון…">' + esc(draft.notes || '') + '</textarea></label>' +
      (isEdit ? '<button type="button" class="btn danger wide" data-action="confirm-delete-workout">מחיקת אימון</button>' : '') +
      '</div>';
  }

  function renderWeightSheet() {
    const p = ui.modal.props;
    return '<div class="sheet" role="dialog" aria-labelledby="wt-title">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
      '<button type="button" class="btn ghost" data-action="close-modal">סגירה</button>' +
      '<h2 id="wt-title">תיעוד משקל</h2>' +
      '<button type="button" class="btn primary" data-action="save-weight">שמירה</button>' +
      '</div>' +
      '<label class="field"><span>תאריך</span><input type="date" id="weight-date" value="' + esc(p.date || E.todayISO()) + '" /></label>' +
      '<label class="field"><span>משקל (ק״ג)</span><input type="number" id="weight-kg" min="20" max="300" step="0.1" inputmode="decimal" value="' + esc(p.weight || '') + '" autofocus /></label>' +
      '</div>';
  }

  function renderMetricsSheet() {
    const p = ui.modal.props;
    const date = p.date || E.todayISO();
    const row = Store.getMetrics(date, 'manual') || {};
    const fields = C.METRIC_FIELDS.map(function (f) {
      const val = row[f.key] == null ? '' : row[f.key];
      return '<label class="field"><span>' + esc(f.label) + (f.unit ? ' (' + esc(f.unit) + ')' : '') + '</span>' +
        '<input type="number" data-metric="' + f.key + '" min="' + f.min + '" max="' + f.max + '" step="' + f.step + '" inputmode="decimal" value="' + esc(val) + '" /></label>';
    }).join('');
    return '<div class="sheet" role="dialog" aria-labelledby="mt-title">' +
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head">' +
      '<button type="button" class="btn ghost" data-action="close-modal">סגירה</button>' +
      '<h2 id="mt-title">מדדי גוף</h2>' +
      '<button type="button" class="btn primary" data-action="save-metrics">שמירה</button>' +
      '</div>' +
      '<label class="field"><span>תאריך</span><input type="date" id="metrics-date" value="' + esc(date) + '" /></label>' +
      '<p class="hp-legend" style="margin-bottom:12px">מקור: הזנה ידנית. אם Whoop מחובר, המדדים מתמלאים אוטומטית.</p>' +
      '<div class="metrics-grid">' + fields + '</div>' +
      '<label class="field"><span>הערות</span><textarea id="metrics-notes" placeholder="הרגשה, איכות שינה…">' + esc(row.notes || '') + '</textarea></label>' +
      '</div>';
  }

  // ---------- v54: camera barcode scanner ----------
  // The sheet is drawn once per stage, so a re-render elsewhere never drops
  // the live video. Stages: camera, looking, notfound, neterror, denied,
  // nocamera, busy, unsupported, error.
  function stopScan() {
    if (ui.scanCtl) { try { ui.scanCtl.stop(); } catch (e) { /* ignore */ } ui.scanCtl = null; }
  }
  function scanProps() { return ui.modal && ui.modal.type === 'scan' ? ui.modal.props : null; }
  function setScanStage(stage, extra) {
    const p = scanProps();
    if (!p) return;
    Object.assign(p, { stage: stage }, extra || {});
    if (stage !== 'camera') stopScan();
    renderOverlay();
  }
  const SCAN_MSG = {
    denied: ['אין גישה למצלמה', 'כדי לסרוק צריך לאשר גישה למצלמה. באייפון: הגדרות ← Safari ← מצלמה ← «לשאול» או «לאפשר», ואז לפתוח שוב את הסריקה. בינתיים אפשר להקליד את הספרות שמתחת לפסים.'],
    nocamera: ['לא נמצאה מצלמה', 'אפשר להקליד את הספרות שמתחת לפסים.'],
    busy: ['המצלמה תפוסה', 'אולי אפליקציה אחרת משתמשת בה. סגרו אותה ונסו שוב, או הקלידו את הברקוד.'],
    unsupported: ['הדפדפן הזה לא מאפשר מצלמה', 'אפשר להקליד את הספרות שמתחת לפסים.'],
    error: ['הסריקה לא הצליחה', 'נסו שוב, או הקלידו את הברקוד.'],
    paused: ['הסריקה נעצרה', 'המצלמה נכבתה כשיצאתם מהאפליקציה.']
  };
  function scanTypedHtml(code) {
    return '<div class="prod-code scan-typed"><label class="field"><span>ברקוד</span><input type="text" inputmode="numeric" id="scan-code" value="' + esc(code || '') + '" placeholder="7290…" autocomplete="off" /></label>' +
      '<button type="button" class="btn" data-action="scan-code-go">חיפוש</button></div>';
  }
  function renderScanOverlay(overlay) {
    const p = scanProps() || {};
    const stage = p.stage || 'camera';
    const key = stage + '|' + (p.code || '');
    if (overlay.dataset.scanKey === key && overlay.querySelector('.scan-sheet')) return;
    overlay.dataset.scanKey = key;
    let body = '';
    if (stage === 'camera') {
      body = '<div class="scan-view"><video id="scan-video" playsinline muted autoplay></video><div class="scan-frame" aria-hidden="true"></div>' +
        '<p class="scan-hint" id="scan-hint"><span class="spin" aria-hidden="true"></span> פותח מצלמה…</p></div>' +
        '<p class="hp-legend">כוונו את הברקוד שעל האריזה לתוך המסגרת. הסריקה קורית לבד.</p>' +
        '<button type="button" class="btn wide" data-action="scan-type">הקלדת ברקוד במקום</button>';
    } else if (stage === 'typing') {
      body = '<p class="hp-legend">הספרות שמתחת לפסים (8 או 13).</p>' + scanTypedHtml(p.code);
    } else if (stage === 'looking') {
      body = '<p class="scan-status"><span class="spin" aria-hidden="true"></span> מחפש את <b dir="ltr">' + esc(p.code) + '</b> ב-Open Food Facts…</p>';
    } else if (stage === 'notfound') {
      body = '<p class="scan-status">הברקוד <b dir="ltr">' + esc(p.code) + '</b> לא נמצא ב-Open Food Facts (או שחסרים בו ערכים תזונתיים).</p>' +
        '<button type="button" class="btn primary wide" data-action="prod-new" data-code="' + esc(p.code) + '" data-then="' + esc(p.target || '') + '">הוספה מהתווית</button>' +
        '<button type="button" class="btn wide" data-action="scan-again">סריקה נוספת</button>';
    } else if (stage === 'neterror') {
      body = '<p class="scan-status">אין חיבור ל-Open Food Facts כרגע. הברקוד: <b dir="ltr">' + esc(p.code) + '</b></p>' +
        '<button type="button" class="btn primary wide" data-action="scan-retry">נסה שוב</button>' +
        '<button type="button" class="btn wide" data-action="prod-new" data-code="' + esc(p.code) + '" data-then="' + esc(p.target || '') + '">הוספה מהתווית</button>';
    } else {
      const m = SCAN_MSG[stage] || SCAN_MSG.error;
      body = '<div class="scan-err" role="alert"><h3>' + esc(m[0]) + '</h3><p>' + esc(m[1]) + '</p></div>' + scanTypedHtml(p.code) +
        (stage === 'denied' || stage === 'unsupported' ? '' : '<button type="button" class="btn wide" data-action="scan-again">לנסות שוב את המצלמה</button>');
    }
    overlay.innerHTML = '<div class="sheet scan-sheet" role="dialog" aria-label="סריקת ברקוד"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>סריקת ברקוד</h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' + body +
      '<p class="hp-legend off-attr">נתונים: Open Food Facts</p></div>';
    if (stage === 'camera' && root.FitScan) {
      stopScan();
      const video = document.getElementById('scan-video');
      ui.scanCtl = root.FitScan.start(video, function (code) { haptic(20); scanFound(code); }, function (st) {
        if (st === 'live') { const h = document.getElementById('scan-hint'); if (h) h.textContent = 'מחפש ברקוד…'; return; }
        setScanStage(st);
      });
    }
  }
  function openScan(target, extra) {
    openModal('scan', Object.assign({ target: target, stage: root.FitScan && root.FitScan.supported() ? 'camera' : 'unsupported' }, extra || {}));
  }
  // a code (scanned or typed) → the user's library first, then Open Food Facts
  function scanFound(code) {
    const p = scanProps();
    if (!p) return;
    code = String(code || '').replace(/\D/g, '');
    if (!root.FitFood.validBarcode(code)) { toast('ברקוד לא תקין · 8 או 13 ספרות'); setScanStage(p.stage === 'camera' ? 'camera' : 'typing', { code: code }); return; }
    const own = Store.findLibrary({ code: code });
    if (own) { scanDone(p, Store.libraryItem(own), code); return; }
    const table = root.FitFood.foodByCode ? root.FitFood.foodByCode(code) : null;
    if (table && p.target !== 'prod') { scanDone(p, Object.assign(table, { code: code }), code); return; }
    setScanStage('looking', { code: code });
    root.FitFood.lookupBarcode(code).then(function (item) {
      const cur = scanProps();
      if (!cur || cur.code !== code) return;
      if (item) scanDone(cur, item, code);
      else if (cur.target === 'prod') backToProduct(cur, { code: code }, 'לא נמצא ב-Open Food Facts · אפשר למלא מהתווית');
      else setScanStage('notfound');
    }, function () {
      const cur = scanProps();
      if (cur && cur.code === code) setScanStage('neterror');
    });
  }
  function backToProduct(p, fill, msg) {
    const props = p.prodProps || { draft: { name: '', un: 'מנה', g: '', k: '', p: '', c: '', f: '', kind: '', code: '' }, ask: '', then: '' };
    Object.assign(props.draft, fill || {});
    stopScan();
    ui.modal = { type: 'add-product', props: props };
    render();
    if (msg) toast(msg);
  }
  function scanDone(p, item, code) {
    item = Object.assign({}, item, { code: item.code || code });
    if (p.target === 'prod') {
      const pr = item.per100 || {};
      backToProduct(p, { name: item.name, g: item.servingG || item.grams || 100, un: item.unit || 'מנה', k: Math.round(pr.k || 0), p: pr.p, c: pr.c, f: pr.f, code: code, kind: (item.tags || [])[0] || '' }, 'נמצא · בדקו את הערכים ושמרו');
      return;
    }
    if (p.target === 'lib') {
      const row = Store.saveToLibrary(item, { revive: true, name: true });
      closeModal();
      toast(row ? 'נשמר בספרייה: ' + row.name : 'כבר בספרייה');
      return;
    }
    closeModal();
    const q = qlState();
    q.items.push(item);
    q.code = '';
    if (ui.tab !== 'nutrition' || ui.menuChat) { ui.tab = 'nutrition'; ui.menuChat = false; }
    render();
    toast('נמצא: ' + item.name);
    const sec = document.querySelector('.quick-log');
    if (sec) { try { sec.scrollIntoView({ block: 'start' }); } catch (e) { /* ignore */ } }
  }
  // typed barcode in the quick log (no camera)
  function barcodeToLog(code) {
    openModal('scan', { target: 'ql', stage: 'typing', code: code });
    scanFound(code);
  }

  // v53: «הוספת מוצר» — a product the table doesn't have, by barcode (Open
  // Food Facts) or from the label; it joins the chat catalog and the log.
  function prodDraft() { return ui.modal && ui.modal.type === 'add-product' ? ui.modal.props.draft : null; }
  function readProdForm(d) {
    ['name', 'un', 'g', 'k', 'p', 'c', 'f', 'code'].forEach(function (k) { const el = document.getElementById('prod-' + k); if (el) d[k] = el.value; });
    const kind = document.getElementById('prod-kind');
    if (kind) d.kind = kind.value;
  }
  function renderProductSheet() {
    const d = prodDraft() || {};
    const M = MCx();
    const editing = !!(ui.modal.props && ui.modal.props.editId);
    const mine = !editing && M && M.products ? M.products() : [];
    const num = function (key, label, step) {
      return '<label class="field"><span>' + label + '</span><input type="number" min="0" step="' + (step || '0.1') + '" inputmode="decimal" id="prod-' + key + '" value="' + esc(d[key] == null ? '' : d[key]) + '" /></label>';
    };
    const title = editing ? 'עריכת מאכל' : 'הוספת מוצר';
    const g = Number(d.g) || 0;
    const preview = '<p class="hp-legend prod-preview" aria-live="polite">' + (g > 0 && Number(d.k) >= 0 && d.k !== '' ? 'ב-' + esc(d.un || 'מנה') + ' (' + g + ' ג׳): ' +
      Math.round(Number(d.k) * g / 100) + ' קק״ל · ' + Math.round((Number(d.p) || 0) * g / 10) / 10 + ' ג׳ חלבון' : '') + '</p>';
    return '<div class="sheet" role="dialog" aria-label="' + title + '"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h2>' + title + '</h2><button type="button" class="btn ghost" data-action="close">סגירה</button></div>' +
      '<p class="hp-legend">' + (editing ? 'הערכים ל-100 גרם, ומשקל המנה. המנה ביומן ובצ׳אט מחושבת מהם.' : 'מוצר שאין במאגר: לפי ברקוד, או מהתווית (כל הערכים ל-100 גרם). אחרי ההוספה הצ׳אט ויומן האוכל יכירו אותו.') + '</p>' +
      '<div class="prod-code"><label class="field"><span>ברקוד</span><input type="text" inputmode="numeric" id="prod-code" value="' + esc(d.code || '') + '" placeholder="7290…" /></label>' +
      '<button type="button" class="btn" data-action="prod-lookup">חיפוש</button>' +
      '<button type="button" class="btn" data-action="scan-open" data-target="prod">סריקה</button></div>' +
      '<label class="field"><span>שם</span><input type="text" id="prod-name" maxlength="60" value="' + esc(d.name || '') + '" /></label>' +
      '<div class="prod-grid">' + num('k', 'קק״ל', '1') + num('p', 'חלבון') + num('c', 'פחמימה') + num('f', 'שומן') + '</div>' +
      '<div class="prod-grid three">' +
        '<label class="field"><span>יחידה</span><input type="text" id="prod-un" maxlength="12" value="' + esc(d.un || 'מנה') + '" /></label>' +
        num('g', 'גרם ביחידה', '1') +
        '<label class="field"><span>כשרות</span><select id="prod-kind"><option value=""' + (!d.kind ? ' selected' : '') + '>פרווה</option><option value="dairy"' + (d.kind === 'dairy' ? ' selected' : '') + '>חלבי</option><option value="meat"' + (d.kind === 'meat' ? ' selected' : '') + '>בשרי</option></select></label>' +
      '</div>' +
      preview +
      '<button type="button" class="btn primary wide" data-action="prod-save">' + (editing ? 'שמירה' : 'שמירה בספרייה') + '</button>' +
      (mine.length ? '<div class="section-title"><h2>מוצרים בספרייה</h2></div><div class="list prod-list">' + mine.map(function (f) {
        return '<div class="prod-row"><span>' + esc(f.name) + ' <span class="muted">· ' + Math.round(f.k) + ' קק״ל ל-100 ג׳</span></span>' +
          '<button type="button" class="linkish" data-action="prod-remove" data-id="' + esc(f.id) + '">מחיקה</button></div>';
      }).join('') + '</div>' : '') +
      '</div>';
  }

  function renderConfirm() {
    const p = ui.modal.props;
    return '<div class="dialog" role="dialog">' +
      '<h2>' + esc(p.title || 'אישור') + '</h2>' +
      '<p>' + esc(p.message || '') + '</p>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn" data-action="confirm-cancel">' + esc(p.cancelLabel || 'ביטול') + '</button>' +
      '<button type="button" class="btn ' + (p.danger ? 'danger' : 'primary') + '" data-action="confirm-ok">' + esc(p.okLabel || 'אישור') + '</button>' +
      '</div></div>';
  }

  function renderBadgeDialog() {
    const id = ui.modal.props.id;
    const s = state();
    const xp = E.computeXP(s);
    const badge = E.computeAchievements(s, xp).find(function (b) { return b.id === id; });
    if (!badge) return '';
    return '<div class="dialog" role="dialog">' +
      '<h2>' + badge.icon + ' ' + esc(badge.title) + '</h2>' +
      '<p>' + esc(badge.desc) + '</p>' +
      '<p>' + (badge.unlocked ? 'ההישג הזה כבר פתוח.' : 'עדיין לא נפתח — המשיכו לתעד כדי להשיג אותו.') + '</p>' +
      '<button type="button" class="btn primary wide" data-action="close-modal">סגור</button>' +
      '</div>';
  }

  function formatElapsed(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function renderMiniBodyMap(s) {
    const load = E.weekMuscleLoad(s);
    if (!load.maxSets) return '';
    const neglected = (load.neglected || []).slice(0, 4).map(function (m) { return m.label; });
    return '<section class="card body-card">' +
      '<div class="section-title" style="margin-top:0"><h2>מפת גוף השבוע</h2>' +
      '<button type="button" class="linkish" data-action="tab" data-tab="progress">פירוט</button></div>' +
      root.FitBodyMap.render(load, { mini: true }) +
      (neglected.length ? '<p class="hp-legend">הוזנחו: ' + esc(neglected.join(' · ')) + '</p>' : '<p class="hp-legend">כיסוי טוב השבוע.</p>') +
      '</section>';
  }

  function renderBodyMapCard(s, mini) {
    const load = E.weekMuscleLoad(s);
    const neglected = load.neglected || [];
    const range = esc(E.formatDay(load.weekStart)) + ' – ' + esc(E.formatDay(load.weekEnd));
    const list = neglected.length
      ? '<ul class="neglected-list">' + neglected.map(function (m) {
          return '<li>' + esc(m.label) + (m.sets ? ' · ' + (Math.round(m.sets * 10) / 10) + ' סטים' : ' · אין סטים') + '</li>';
        }).join('') + '</ul>'
      : (load.maxSets ? '<p class="hp-legend">אין שרירים מוזנחים במיוחד השבוע.</p>' : '<p class="hp-legend">עדיין אין אימונים השבוע — המפה תתמלא אחרי האימון הבא.</p>');
    return '<section class="card body-card"><h2>מפת גוף שבועית</h2>' +
      '<p class="hp-legend">' + range + ' · צבע חזק = יותר נפח. משני מקבלים חצי משקל.</p>' +
      root.FitBodyMap.render(load, { mini: !!mini }) +
      '<h3 class="subhead">שרירים שהוזנחו</h3>' + list +
      '</section>';
  }

  function renderFoodsStrip(date) {
    const foods = Store.listFoods().slice(0, 4);
    if (!foods.length) return '';
    return '<section class="card"><div class="section-title" style="margin-top:0"><h2>מאכלים קבועים</h2>' +
      '<button type="button" class="linkish" data-action="tab" data-tab="nutrition">הכל</button></div>' +
      '<div class="food-chips">' + foods.map(function (f) {
        return '<button type="button" class="chip food-chip" data-action="use-food" data-id="' + esc(f.id) + '" data-date="' + date + '">' +
          esc(f.name) + ' <span>' + f.protein + 'ג׳</span></button>';
      }).join('') + '</div></section>';
  }

  function lastUsedText(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '';
    const days = Math.floor((Date.parse(E.todayISO() + 'T00:00:00') - Date.parse(new Date(t).toLocaleDateString('en-CA') + 'T00:00:00')) / 86400000);
    if (days <= 0) return 'היום';
    if (days === 1) return 'אתמול';
    if (days < 30) return 'לפני ' + days + ' ימים';
    return 'לפני ' + Math.round(days / 30) + ' חודשים';
  }
  function renderFoodSheet() {
    const p = ui.modal.props || {};
    const f = p.food || { name: '', protein: '', calories: '', carbs: '', fat: '' };
    return '<div class="sheet" role="dialog"><div class="sheet-handle"></div>' +
      '<div class="sheet-head"><button type="button" class="btn ghost" data-action="close-modal">סגירה</button>' +
      '<h2>' + (f.id ? 'עריכת מאכל' : 'מאכל חדש') + '</h2>' +
      '<button type="button" class="btn primary" data-action="save-food">שמירה</button></div>' +
      '<label class="field"><span>שם</span><input type="text" id="food-name" value="' + esc(f.name || '') + '" /></label>' +
      '<label class="field"><span>חלבון (גרם)</span><input type="number" id="food-protein" min="0" step="0.5" value="' + esc(f.protein == null ? '' : f.protein) + '" /></label>' +
      '<label class="field"><span>קלוריות</span><input type="number" id="food-calories" min="0" step="1" value="' + esc(f.calories == null ? '' : f.calories) + '" /></label>' +
      '<label class="field"><span>משקל המנה בגרם (אופציונלי · כך הצ׳אט יוכל להשתמש בו)</span><input type="number" id="food-grams" min="0" step="1" inputmode="numeric" value="' + esc(f.grams || '') + '" /></label>' +
      '<label class="field"><span>פחמימות (אופציונלי)</span><input type="number" id="food-carbs" min="0" step="0.5" value="' + esc(f.carbs == null || f.carbs === '' ? '' : f.carbs) + '" /></label>' +
      '<label class="field"><span>שומן (אופציונלי)</span><input type="number" id="food-fat" min="0" step="0.5" value="' + esc(f.fat == null || f.fat === '' ? '' : f.fat) + '" /></label>' +
      '</div>';
  }

  function renderLive() {
    const L = root.FitLive;
    const sess = L.getSession();
    if (!sess) return '';
    const ex = L.currentExercise();
    const restOn = !!(L.isRestRunning && L.isRestRunning());
    const restElapsed = restOn && L.restElapsedSec ? L.restElapsedSec() : 0;
    const restTarget = restOn && L.restTargetSec ? L.restTargetSec() : 0;
    const pr = L.prForDraft();
    const prog = L.progress ? L.progress() : { current: sess.currentEx + 1, total: sess.exercises.length };
    const nxt = L.nextExercise ? L.nextExercise() : sess.exercises[sess.currentEx + 1];
    const nextInGroup = !!(nxt && L.supersetGroup && L.supersetGroup(sess.currentEx).indexOf(sess.exercises.indexOf(nxt)) !== -1 && L.supersetGroup(sess.currentEx).length > 1);
    const lastSets = ex ? E.lastSessionSets(state(), ex.name, null) : [];
    const lastHtml = lastSets.length
      ? '<p class="last-sets last-line"><span class="label">פעם קודמת</span> ' +
        lastSets.map(function (s) { return '<span class="set-pill">' + setShort(s, ex) + '</span>'; }).join('') + '</p>'
      : '<p class="hp-legend last-line">אין היסטוריה לתרגיל הזה · מתחילים מהיעד</p>';
    const restClock = L.formatHoldClock ? L.formatHoldClock(restElapsed) : formatSecs(restElapsed);
    const restBar = restOn
      ? '<div class="rest-banner rest-up' + (restTarget && restElapsed >= restTarget ? ' over-target' : '') + '" id="rest-banner">' +
        '<div class="rest-meta"><div class="rest-label">מנוחה</div>' +
        '<div class="rest-sub" id="rest-sub">' + (restTarget ? ((restElapsed >= restTarget ? '✓ הגיע היעד · ' : '') + 'יעד ' + formatSecs(restTarget)) : 'נספר עד הסט הבא') + '</div></div>' +
        '<div class="rest-count" id="rest-count">' + restClock + '</div>' +
        '<button type="button" class="btn" data-action="skip-rest">עצירה</button></div>'
      : '';
    const chips = C.WORKOUT_TYPES.map(function (tp) {
      return '<button type="button" class="chip' + (sess.type === tp.id ? ' active' : '') + '" data-action="live-type" data-type="' + tp.id + '">' + esc(tp.label) + '</button>';
    }).join('');
    function renderLiveExItems(indices) {
      let html = '';
      indices.forEach(function (i, pos) {
        const item = sess.exercises[i];
        const done = item.sets.length;
        const target = Number(item.targetSets) || 0;
        const parked = !!(item.skipped || item.finishedEarly);
        const sets = parked
          ? (item.skipped ? 'דולג' : ('סיום מוקדם' + (done ? ' · ' + done + ' סטים נשמרו' : '')))
          : (item.sets.map(function (s, si) {
            return 'סט ' + (si + 1) + ' ' + setShort(s, item) + (s.pr ? ' ⭐' : '');
          }).join(' · ') || 'אין סטים עדיין');
        const prevI = pos > 0 ? indices[pos - 1] : -1;
        const nextI = pos + 1 < indices.length ? indices[pos + 1] : -1;
        const sid = item.supersetId;
        const ssPrev = !!(sid && prevI >= 0 && sess.exercises[prevI].supersetId === sid);
        const ssNext = !!(sid && nextI >= 0 && sess.exercises[nextI].supersetId === sid);
        const ssHead = !!(sid && !ssPrev && ssNext);
        if (ssHead) html += '<div class="ss-group"><div class="ss-label">סופרסט</div>';
        // v67: ▲▼ reorder and a superset link per row (plain buttons: reliable on iOS Safari)
        let tools = '';
        if (!parked && indices.length > 1) {
          const linked = !!(sid && nextI === i + 1 && sess.exercises[nextI].supersetId === sid);
          tools = '<div class="live-row-tools">' +
            '<button type="button" class="btn tiny" data-action="live-move" data-index="' + i + '" data-dir="-1" aria-label="הזזה למעלה"' + (pos === 0 ? ' disabled' : '') + '>▲</button>' +
            '<button type="button" class="btn tiny" data-action="live-move" data-index="' + i + '" data-dir="1" aria-label="הזזה למטה"' + (pos === indices.length - 1 ? ' disabled' : '') + '>▼</button>' +
            (nextI === i + 1
              ? '<button type="button" class="btn tiny live-ss-btn' + (linked ? ' on' : '') + '" data-action="live-ss" data-index="' + i + '" data-link="' + (linked ? '0' : '1') + '">' + (linked ? 'נתק מהבא' : 'סופרסט עם הבא') + '</button>'
              : '') +
            '</div>';
        }
        html += '<div class="live-row' + (parked ? ' parked' : '') + '"><button type="button" class="list-item' + (i === sess.currentEx ? ' on' : '') + (parked ? ' skipped' : '') + (ssHead || ssPrev ? ' ss' : '') + '" data-action="live-select-ex" data-index="' + i + '">' +
          '<div class="title">' + (i + 1) + '. ' + esc(item.name) + ' ' + staticBadge(item, item.name) + ' ' + maxBadge(item) + ' ' + bwBadge(item, item.name) +
          (parked ? ' · <span class="badge-skip">' + (item.skipped ? 'דולג' : 'סיום מוקדם') + '</span>' : (target ? ' · ' + done + '/' + target : '')) + '</div>' +
          '<div class="sub">' + esc(sets) + '</div></button>' +
          (item.sets.length ? '<div class="live-row-sets">' + item.sets.map(function (st, si) {
            return '<button type="button" class="chip set-chip" data-action="live-set-edit" data-ex="' + i + '" data-set="' + si + '">' + (si + 1) + ': ' + esc(setShort(st, item)) + (st.pr ? ' ⭐' : '') + '</button>';
          }).join('') + '</div>' : '') + tools + '</div>';
        if ((ssHead || ssPrev) && !ssNext) html += '</div>';
      });
      return html;
    }
    const activeIdx = [];
    const parkedIdx = [];
    sess.exercises.forEach(function (item, i) {
      if (item.skipped || item.finishedEarly) parkedIdx.push(i);
      else activeIdx.push(i);
    });
    let exList = renderLiveExItems(activeIdx);
    if (parkedIdx.length) {
      exList += '<div class="section-title"><h3>דולגו · אפשר לחזור</h3></div>' + renderLiveExItems(parkedIdx);
    }
    const suggest = ex ? (ex.suggestReason || '') : '';
    const parkedNow = !!(ex && (ex.skipped || ex.finishedEarly));
    const isSt = ex && isStaticEx(ex, ex.name);
    const hold = L.holdState ? L.holdState() : null;
    const planned = ex && ex.targetSets
      ? '<p class="planned">מתוכנן: ' + ex.targetSets + ' סטים × ' + repsTargetLabel(ex) +
        ' · ' + loadLabel((!ex.insteadOf && ex.planWeight != null && ex.planWeight !== '') ? ex.planWeight : ex.targetWeight, isBwEx(ex, ex.name)) + '</p>'
      : '';
    const liveRec = (ex && root.FitLive && root.FitLive.loadRecommendation)
      ? root.FitLive.loadRecommendation(ex.name, root.FitLive.recOptsFromExercise(ex))
      : null;
    const recHtml = liveRec ? renderLoadRecLine(liveRec, 'apply-load-rec') : '';
    const maxHint = ex && isSt
      ? '<p class="max-hint">' + (isMaxReps(ex) ? 'הפעילו את הטיימר והחזיקו עד כשל' : 'הפעילו את הטיימר או הזינו שניות ידנית') +
        (ex.bestHold ? ' · שיא קודם: <strong>' + formatSecs(ex.bestHold) + '</strong>' : '') +
        '</p>'
      : (ex && isMaxReps(ex)
      ? '<p class="max-hint">הזינו כמה חזרות יצאו בפועל' +
        (ex.bestMaxReps ? ' · שיא MAX קודם: <strong>' + ex.bestMaxReps + '</strong> חזרות' : '') +
        '</p>'
      : '');
    const holdBanner = (ex && isSt && hold)
      ? '<div class="rest-banner hold-banner' + (hold.overtime ? ' overtime' : '') + (hold.phase === 'ready' ? ' ready' : '') + '" id="hold-banner">' +
        '<div class="rest-label">' + (hold.phase === 'ready' ? 'התכוננו' : (hold.overtime ? 'מעבר ליעד' : (hold.isMax ? 'החזקה' : 'נשארו'))) + '</div>' +
        '<div class="rest-ring-wrap"><div class="rest-count hold-count" id="hold-count">' + esc(hold.display) + '</div></div>' +
        '<div class="kicker" id="hold-sub">' + (hold.phase === 'ready' ? 'מתחילים בעוד רגע' : (hold.isMax ? 'ספירה קדימה עד שתעצרו' : (hold.overtime ? 'המשיכו או עצרו כדי לרשום' : 'יעד ' + formatSecs(hold.target)))) + '</div>' +
        '<button type="button" class="btn primary wide" data-action="live-hold-stop">' + (hold.phase === 'ready' ? 'ביטול' : 'עצור ושמור') + '</button></div>'
      : '';
    const setList = (ex && ex.sets.length) ? '<ul class="set-list">' +
      (ex.sets.map(function (s, i) {
        const restVal = (s.restAfter != null && s.restAfter !== '') ? String(s.restAfter) : '';
        const restEdit = restVal === '' ? '' : (
          '<label class="set-rest">מנוחה <input type="number" min="0" step="5" inputmode="numeric" data-set-rest="1" data-ex="' +
          sess.currentEx + '" data-set="' + i + '" value="' + esc(restVal) + '" /> שנ׳</label>'
        );
        return '<li class="done"><button type="button" class="set-edit-btn" data-action="live-set-edit" data-ex="' + sess.currentEx + '" data-set="' + i + '" aria-label="עריכת סט ' + (i + 1) + '">' +
          '<span>סט ' + (i + 1) + '</span><span>' + setShort(s, ex) + (s.pr ? ' ⭐' : '') + ' <i class="set-edit-ico" aria-hidden="true">✎</i></span></button>' + restEdit + '</li>';
      }).join('')) +
      '</ul>' : '';

    // v67: everything secondary lives behind two toggles under the exercise card
    const editOpen = !!ui.liveEdit;
    const listOpen = !ex || (ui.liveList != null ? !!ui.liveList : !sess.templateId);
    const editPanel = (ex && !parkedNow && editOpen)
      ? (function () {
        const rangeVal = (ex.repsMin && ex.repsMax && Number(ex.repsMax) !== Number(ex.repsMin))
          ? (ex.repsMin + '-' + ex.repsMax)
          : String(ex.repsMin || ex.targetReps || '');
        return '<section class="card live-edit"><div class="session-edit"><div class="session-edit-label">יעד באימון הזה בלבד</div><div class="session-edit-row">' +
          '<label>סטים <input type="number" min="1" inputmode="numeric" data-live-target="targetSets" value="' + esc(ex.targetSets || '') + '" /></label>' +
          (isStaticEx(ex, ex.name)
            ? '<label>שניות <input type="number" min="0" inputmode="numeric" data-live-target="targetSecs" value="' + esc(ex.targetSecs || '') + '" /></label>'
            : (isMaxReps(ex) ? '' : '<label>טווח <input type="text" dir="ltr" inputmode="text" data-live-target="repsRange" placeholder="8-12" value="' + esc(rangeVal) + '" /></label>')) +
          '</div></div>' + recHtml +
          (suggest && !(isMaxReps(ex) && /שיא MAX/.test(suggest)) ? '<p class="suggest-reason">' + esc(suggest) + '</p>' : '') +
          '</section>';
      }())
      : '';
    const toolsRow = ex
      ? '<div class="live-tools">' +
        (parkedNow ? '' : '<button type="button" class="btn tiny' + (editOpen ? ' on' : '') + '" data-action="live-toggle-edit" aria-expanded="' + editOpen + '">✎ יעד והמלצה</button>') +
        '<button type="button" class="btn tiny' + (listOpen ? ' on' : '') + '" data-action="live-toggle-list" aria-expanded="' + listOpen + '">☰ כל התרגילים · ' + sess.exercises.length + '</button></div>'
      : '';
    const listPanel = listOpen
      ? ('<section class="card live-all">' +
        (exList ? '<div class="section-title"><h2>האימון הזה</h2></div><div class="list live-list">' + exList + '</div>' : '') +
        '<h3 class="live-add-title">הוסף תרגיל</h3>' +
        '<div class="live-add"><input type="text" id="live-ex-name" placeholder="שם התרגיל" autocomplete="off" />' +
        '<button type="button" class="btn primary" data-action="live-add-ex">הוספה</button></div>' +
        '<div id="live-ex-suggest" class="ex-suggest" hidden></div>' +
        '<details class="live-type"' + (sess.templateId ? '' : ' open') + '><summary>סוג אימון</summary><div class="chips">' + chips + '</div></details>' +
        '</section>')
      : '';

    return '<header class="live-head">' +
      '<button type="button" class="btn ghost" data-action="cancel-live">יציאה</button>' +
      '<div class="live-clock"><div class="kicker">' + (sess.templateName ? esc(sess.templateName) : 'זמן אימון') + '</div>' +
      '<div id="elapsed-clock" class="clock">' + formatElapsed(L.elapsedMs()) + '</div></div>' +
      '<button type="button" class="btn primary" data-action="finish-live">סיום</button>' +
      '</header>' +
      (prog.total ? '<div class="live-progress"><span>תרגיל ' + ltr(prog.current + ' / ' + prog.total) + '</span>' +
        '<div class="bar"><i style="width:' + Math.round((prog.current / prog.total) * 100) + '%"></i></div></div>' : '') +
      (nxt ? '<div class="next-up">' + (nextInGroup ? 'הבא בסופרסט' : 'הבא בתור') + ': <strong>' + esc(nxt.name) + '</strong></div>' : '') +
      restBar +
      (ex
        ? ('<section class="card live-ex"><div class="live-ex-head"><h1>' + esc(ex.name) + ' ' + staticBadge(ex, ex.name) + ' ' + maxBadge(ex) + ' ' + bwBadge(ex, ex.name) + '</h1>' +
          ((ex.skipped || ex.finishedEarly)
            ? '<button type="button" class="linkish" data-action="live-unskip">חזור לתרגיל</button>'
            : '<button type="button" class="linkish" data-action="live-skip">דלג</button>') +
          (ex.skipped || ex.finishedEarly ? '' : '<button type="button" class="linkish" data-action="live-swap">החלף</button>') +
          (ex.insteadOf && !(ex.sets && ex.sets.length) && !ex.skipped ? '<button type="button" class="linkish" data-action="live-unswap">בטל החלפה</button>' : '') +
          '</div>' +
          (ex.insteadOf ? '<p class="hp-legend">במקום ' + esc(ex.insteadOf) + '</p>' : '') +
          (ex.skipped && !(ex.sets && ex.sets.length) ? '<p class="hp-legend">דולג. אפשר לחזור אליו אחר כך מהרשימה למטה.</p>' : '') +
          (ex.finishedEarly ? '<p class="hp-legend">סיום מוקדם · הסטים שנרשמו נשמרו.</p>' : '') +
          (function () {
            const group = L.supersetGroup ? L.supersetGroup(sess.currentEx) : [];
            if (group.length < 2) return '';
            const names = group.map(function (idx) { return esc(sess.exercises[idx].name); }).join(' + ');
            return '<p class="ss-now">סופרסט · ' + names + '</p>';
          }()) + planned +
          maxHint + holdBanner +
          lastHtml +
          (ex.notes ? '<p class="hp-legend">' + esc(ex.notes) + '</p>' : '') +
          (pr.isPR ? '<div class="live-pr">⭐ שיא חדש בסט הזה! ' + prTags(pr.types) + '</div>' : '') +
          setList +
          (parkedNow ? '' : (function () {
            const wStep = E.weightStep ? E.weightStep(ex.name, sess.draft.weight) : 2.5;
            const wtLabel = isBwEx(ex, ex.name) ? 'תוספת (ק״ג)' : 'משקל (ק״ג)';
            return '<div class="live-dock">' +
              '<div class="step-grid">' +
              '<div class="step-col"><div class="label">' + wtLabel + '</div>' +
              '<div class="big-stepper">' +
              '<button type="button" class="step-btn" data-action="live-step" data-field="weight" data-dir="-1" aria-label="הורדת משקל">−</button>' +
              '<input class="step-val" id="live-weight" type="number" inputmode="decimal" step="0.25" min="0" data-live-draft="weight" value="' + esc(sess.draft.weight) + '" aria-label="' + wtLabel + '" />' +
              '<button type="button" class="step-btn" data-action="live-step" data-field="weight" data-dir="1" aria-label="הוספת משקל">+</button>' +
              '</div><p class="oh-unit">קפיצה של ' + esc(String(wStep)) + ' ק״ג · אפשר גם להקליד</p>' +
              (isBwEx(ex, ex.name) ? '<p class="hp-legend" style="text-align:center;margin-top:6px">0 = בלי תוספת, רק משקל גוף</p>' : '') +
              '</div>' +
              (isSt
                ? ('<div class="step-col"><div class="label">' + (isMaxReps(ex) ? 'שניות שהוחזקו' : 'זמן (שנ׳)') + '</div>' +
                  '<div class="big-stepper">' +
                  '<button type="button" class="step-btn" data-action="live-step" data-field="secs" data-dir="-1" aria-label="הורדת זמן">−</button>' +
                  '<input class="step-val" id="live-secs" type="number" inputmode="numeric" step="1" min="0" data-live-draft="secs" value="' + esc(sess.draft.secs || 0) + '" aria-label="שניות" />' +
                  '<button type="button" class="step-btn" data-action="live-step" data-field="secs" data-dir="1" aria-label="הוספת זמן">+</button>' +
                  '</div><p class="oh-unit">קפיצה של 5 שניות</p></div>')
                : ('<div class="step-col"><div class="label">' + (isMaxReps(ex) ? 'חזרות שהושלמו' : 'חזרות') + '</div>' +
                  '<div class="big-stepper">' +
                  '<button type="button" class="step-btn" data-action="live-step" data-field="reps" data-dir="-1" aria-label="הורדת חזרה">−</button>' +
                  '<input class="step-val" id="live-reps" type="number" inputmode="numeric" step="1" min="0" data-live-draft="reps" value="' + esc(sess.draft.reps) + '" aria-label="חזרות" />' +
                  '<button type="button" class="step-btn" data-action="live-step" data-field="reps" data-dir="1" aria-label="הוספת חזרה">+</button>' +
                  '</div><p class="oh-unit">קפיצה של חזרה אחת</p></div>')) +
              '</div>' +
              (isSt && !hold ? '<button type="button" class="btn primary wide live-log live-hold-start" data-action="live-hold-start" data-lead="0">התחל טיימר</button>' +
                '<button type="button" class="linkish live-hold-lead" data-action="live-hold-start" data-lead="3000">התחל אחרי 3 שניות</button>' : '') +
              (hold ? '' : '<button type="button" class="btn' + (isSt ? '' : ' primary') + ' wide live-log" data-action="live-log">' + (isSt ? 'רשום בלי טיימר · סט ' : 'רשום סט ') + (ex.sets.length + 1) + (ex.targetSets ? ' מתוך ' + ex.targetSets : '') + '</button>') +
              '<div class="live-actions">' +
              (ex.sets.length && !ex.skipped && !ex.finishedEarly ? '<button type="button" class="btn" data-action="live-undo">בטל סט</button>' : '') +
              '</div></div>';
          }())) +
          '</section>')
        : '<section class="card"><p>הוסיפו תרגיל כדי להתחיל לתעד סטים.</p></section>') +
      toolsRow + editPanel + listPanel;
  }

  function renderLiveSummary() {
    const sum = ui.liveSummary;
    if (!sum) return '';
    const prLine = function (p) {
      return esc(p.name) + ' · ' + ltr(setShort({ weight: p.weight, reps: p.reps, secs: p.secs }, { name: p.name }));
    };
    const prs = (sum.prs || []).map(function (p) {
      return '<li>' + prLine(p) + ' ' + prTags(p.types) + '</li>';
    }).join('');
    const bases = (sum.baselines || []).map(function (p) {
      return '<li>' + prLine(p) + ' <span class="pr-tag dim">בסיס</span></li>';
    }).join('');
    return '<header class="page-head"><h1>אימון הושלם 💪</h1></header>' +
      '<section class="card">' +
      '<div class="stats-grid">' +
      '<div class="metric-pill"><div class="label">זמן</div><div class="value">' + sum.durationMin + ' <span class="unit">דק׳</span></div></div>' +
      '<div class="metric-pill"><div class="label">נפח</div><div class="value">' + ltr(String(Math.round(sum.volume))) + '</div></div>' +
      '<div class="metric-pill"><div class="label">שיאים</div><div class="value">' + (sum.prs || []).length + '</div></div>' +
      '<div class="metric-pill"><div class="label">תרגילים</div><div class="value">' + ((sum.exercises || []).length) + '</div></div>' +
      '</div>' +
      (prs ? '<h2>שיאים שנשברו</h2><ul class="neglected-list">' + prs + '</ul>' : '') +
      (bases ? '<h2>נקבע בסיס</h2><p class="hp-legend">פעם ראשונה בתרגילים האלה. מהאימון הבא כל שיפור ייחשב שיא.</p><ul class="neglected-list">' + bases + '</ul>' : '') +
      (!prs && !bases ? '<p class="hp-legend">אין שיאים חדשים הפעם, אבל כל אימון נספר.</p>' : '') +
      (sum.templateChanged && sum.templateId ? '<button type="button" class="btn primary wide" data-action="update-template-from-live">עדכון התבנית ' + esc(sum.templateName || '') + '</button>' : '') +'<button type="button" class="btn' + (sum.templateChanged && sum.templateId ? '' : ' primary') + ' wide" data-action="close-summary">למסך הבית</button>' +
      '</section>';
  }

  function liveBanner() {
    const L = root.FitLive;
    if (!L.getSession() || ui.tab === 'live' || ui.liveSummary) return '';
    return '<div class="banner demo-banner"><p>יש אימון חי פתוח.</p>' +
      '<button type="button" class="btn tiny primary" data-action="resume-live">חזרה לאימון</button></div>';
  }

  /* ---------- top-level render ---------- */

  function render() {
    ui.renderGen = (ui.renderGen || 0) + 1;
    if (MCx() && MCx().syncCustom) { try { MCx().syncCustom(); } catch (e) { /* ignore */ } }
    applyRecoveryTint();
    const main = document.getElementById('main');
    if (!main) return;
    const liveOn = !!(root.FitLive && root.FitLive.getSession()) && ui.tab === 'live' && !ui.liveSummary;
    let html = demoBanner() + liveBanner();
    if (ui.onboard) { readOnboardInputs(); html = renderOnboarding(); }
    else if (ui.liveSummary) html += renderLiveSummary();
    else if (liveOn) html += renderLive();
    else if (ui.editingTemplate) html += renderTemplateEditor();
    else if (ui.editingMenu) html += renderMenuEditor();
    else if (ui.planChat && ui.tab === 'workouts' && root.FitWorkoutChat) html += renderPlanChat();
    else if (ui.menuChat && ui.tab === 'nutrition' && MCx()) html += renderMenuChat();
    else if (ui.view === 'summary') html += renderSummary();
    else if (ui.view === 'body') html += renderBody();
    else if (ui.exerciseName) html += renderExerciseDetail();
    else if (ui.tab === 'home') html += renderHome();
    else if (ui.tab === 'workouts') html += renderWorkouts();
    else if (ui.tab === 'nutrition') html += renderNutrition();
    else if (ui.tab === 'progress') html += renderProgress();
    else if (ui.tab === 'settings') html += renderSettings();
    const ae = document.activeElement;
    const keep = ae && ae.id && /^(mc-input|wc-input|mem-text)$/.test(ae.id)
      ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;
    main.innerHTML = html;
    const planOn = !!(ui.planChat && ui.tab === 'workouts' && root.FitWorkoutChat) && !ui.editingTemplate && !ui.editingMenu && !liveOn && !ui.liveSummary;
    const chatOn = (!!(ui.menuChat && ui.tab === 'nutrition' && MCx()) && !ui.editingTemplate && !ui.editingMenu && !liveOn && !ui.liveSummary) || planOn;
    document.body.classList.toggle('is-chat', chatOn);
    if (planOn) afterPlanChatRender(keep);
    else if (chatOn) afterMenuChatRender(keep);
    else if (keep) { const el = document.getElementById(keep.id); if (el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } } }
    document.body.classList.toggle('is-demo', Store.isDemoMode());
    document.body.classList.toggle('is-live', liveOn);
    document.body.classList.toggle('is-builder', !!(ui.onboard || ui.editingTemplate || ui.editingMenu || (ui.menuChat && ui.tab === 'nutrition') || planOn));
    paintSummaryPreview();
    syncMemEditing();

    document.querySelectorAll('.tab').forEach(function (btn) {
      const activeTab = liveOn ? 'workouts' : (ui.exerciseName ? 'progress' : ui.tab);
      btn.classList.toggle('active', btn.getAttribute('data-tab') === activeTab);
    });
    renderOverlay();
  }

  function setTab(tab) {
    if (C && ['home', 'workouts', 'nutrition', 'progress', 'settings'].indexOf(tab) === -1) tab = 'home';
    // overnight QA: an undo toast from one screen («נוסף ליומן · בטל») followed you to the next
    // one for up to 5s and sat over its buttons (in the live workout: over «רשום סט»), so a tap
    // meant for that screen undid the food log. Leaving the screen keeps the change.
    if (ui.tab !== tab) commitPendingUndo();
    ui.tab = tab;
    if (tab !== 'workouts') ui.planChat = false;
    ui.tplMore = null;
    ui.modal = null;
    ui.exerciseName = null;
    ui.editingTemplate = null;
    ui.editingMenu = null;
    if (tab !== 'live') { /* keep session */ }
    if (tab === 'nutrition' && !ui.nutritionDate) ui.nutritionDate = E.todayISO();
    try { location.hash = '#/' + tab; } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }

  function openLive() {
    commitPendingUndo();
    ui.liveEdit = false;
    ui.liveList = undefined;
    const L = root.FitLive;
    if (!L.getSession()) L.start();
    L.startClocks();
    L.requestWakeLock();
    ui.tab = 'live';
    ui.exerciseName = null;
    ui.liveSummary = null;
    try { location.hash = '#/live'; } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }

  function openExercise(name, back) {
    const n = E.normName(name);
    if (!n) return;
    ui.exerciseName = n;
    ui.exerciseBack = back || ui.tab || 'progress';
    ui.modal = null;
    try { location.hash = '#/exercise/' + encodeURIComponent(n); } catch (e) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }

  function closeExercise() {
    const back = ui.exerciseBack || 'progress';
    ui.exerciseName = null;
    setTab(back);
  }

  function fillLastHints() {
    const draft = workoutDraft();
    if (!draft) return;
    (draft.exercises || []).forEach(function (ex, i) {
      if (!ex.name) return;
      renderLastHint(i, ex.name);
    });
  }

  function renderLastHint(i, name) {
    const lastEl = document.querySelector('[data-ex-last="' + i + '"]');
    if (!lastEl) return;
    const draft = workoutDraft();
    const last = E.lastPerformance(state(), name, draft && draft.date, draft && draft.id);
    if (!last) { lastEl.innerHTML = ''; return; }
    const e = last.last;
    const bits = [];
    if (e.sets || e.reps) bits.push((e.sets || '?') + '×' + (e.reps || '?'));
    if (e.weight) bits.push(e.weight + ' ק״ג');
    lastEl.innerHTML = '<span>פעם קודמת (' + esc(E.formatDay(last.date)) + '): ' + esc(bits.join(' · ')) + '</span>' +
      '<button type="button" class="linkish" data-action="copy-last" data-index="' + i + '" data-name="' + esc(name) + '">העתק</button>';
  }

  function updateExAutocomplete(input) {
    const i = Number(input.dataset.ex);
    const q = String(input.value || '').trim();
    const box = document.querySelector('[data-ex-suggest="' + i + '"]');
    if (box) {
      const names = E.exerciseNames(state());
      const matches = (q ? names.filter(function (n) { return n !== q && n.indexOf(q) !== -1; }) : names).slice(0, 6);
      if (!matches.length) {
        box.hidden = true;
        box.innerHTML = '';
      } else {
        box.hidden = false;
        box.innerHTML = matches.map(function (n) {
          return '<button type="button" class="suggest-item" data-action="pick-ex" data-index="' + i + '" data-name="' + esc(n) + '">' + esc(n) + '</button>';
        }).join('');
      }
    }
    renderLastHint(i, q);
  }

  function updateLiveExSuggest(input) {
    const box = document.getElementById('live-ex-suggest');
    if (!box) return;
    const q = String(input.value || '').trim();
    const names = E.exerciseNames(state());
    const matches = (q ? names.filter(function (n) { return n.indexOf(q) !== -1; }) : names).slice(0, 8);
    if (!matches.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = matches.map(function (n) {
      return '<button type="button" class="suggest-item" data-action="live-pick-ex" data-name="' + esc(n) + '">' + esc(n) + '</button>';
    }).join('');
  }

  function applyLast(i, name, force) {
    const draft = workoutDraft();
    if (!draft) return;
    collectWorkoutDraftFromDom();
    const last = E.lastPerformance(state(), name, draft.date, draft.id);
    if (!draft.exercises[i]) draft.exercises[i] = { name: '', sets: '', reps: '', weight: '' };
    draft.exercises[i].name = name;
    if (draft.exercises[i].bodyweight == null) {
      draft.exercises[i].bodyweight = !!(last && last.last && last.last.bodyweight) || !!(E.isBodyweightName && E.isBodyweightName(name));
    }
    if (last) {
      const e = last.last;
      if (force || !draft.exercises[i].sets) draft.exercises[i].sets = e.sets;
      if (force || !draft.exercises[i].reps) draft.exercises[i].reps = e.reps;
      if (force || !draft.exercises[i].weight) draft.exercises[i].weight = e.weight;
      if (e.bodyweight != null && draft.exercises[i].bodyweight == null) draft.exercises[i].bodyweight = !!e.bodyweight;
    }
    renderOverlay();
  }

  function syncDraftFromInput(input) {
    const draft = workoutDraft();
    if (!draft) return;
    if (input.dataset.draft) {
      draft[input.dataset.draft] = input.value;
    }
    if (input.dataset.ex != null) {
      const i = Number(input.dataset.ex);
      if (!draft.exercises[i]) draft.exercises[i] = { name: '', sets: '', reps: '', weight: '' };
      draft.exercises[i][input.dataset.exk] = input.value;
    }
  }

  function collectWorkoutDraftFromDom() {
    const draft = workoutDraft();
    if (!draft) return;
    document.querySelectorAll('#overlay [data-draft]').forEach(function (el) {
      draft[el.dataset.draft] = el.value;
    });
    document.querySelectorAll('#overlay [data-ex]').forEach(function (el) {
      const i = Number(el.dataset.ex);
      if (!draft.exercises[i]) draft.exercises[i] = { name: '', sets: '', reps: '', weight: '' };
      draft.exercises[i][el.dataset.exk] = el.value;
    });
  }

  function saveWorkout() {
    collectWorkoutDraftFromDom();
    const d = workoutDraft();
    if (!d || !d.date) { toast('יש לבחור תאריך'); return; }
    const rows = (d.exercises || []).filter(function (e) {
      return e && (String(e.name || '').trim() || e.sets || e.reps || e.weight || e.secs);
    });
    if (rows.some(function (e) { return !String(e.name || '').trim(); })) { toast('חסר שם לתרגיל'); return; }
    const exercises = rows.map(function (e) {
      const ex = Object.assign({}, e, { name: String(e.name).trim() });
      // v59: a live-logged exercise keeps per-set logs; if the numbers were edited
      // here, the logs no longer match → the edited numbers win
      const o = ex._o;
      delete ex._o;
      if (o && Array.isArray(ex.setLogs) && ex.setLogs.length) {
        const same = ['sets', 'reps', 'weight', 'secs'].every(function (k) { return String(o[k] == null ? '' : o[k]) === String(ex[k] == null ? '' : ex[k]); });
        if (!same) delete ex.setLogs;
      }
      ['sets', 'reps', 'weight', 'secs'].forEach(function (k) { if (ex[k] !== '' && ex[k] != null && !isNaN(Number(ex[k]))) ex[k] = Number(ex[k]); });
      return ex;
    });
    if (!exercises.length && !(Number(d.duration) > 0) && !String(d.notes || '').trim()) {
      toast('הוסיפו תרגיל או משך אימון');
      return;
    }
    const payload = {
      date: d.date,
      type: d.type || 'full',
      customType: d.customType || '',
      exercises: exercises,
      duration: d.duration === '' ? '' : Number(d.duration),
      notes: d.notes || ''
    };
    if (d.id) Store.updateWorkout(d.id, payload);
    else Store.addWorkout(payload);
    closeModal();
    toast('האימון נשמר');
  }

  function saveWeight() {
    const dateEl = document.getElementById('weight-date');
    const kgEl = document.getElementById('weight-kg');
    const date = dateEl ? dateEl.value : E.todayISO();
    const kg = kgEl ? kgEl.value : '';
    if (!Store.upsertWeight(date, kg)) {
      toast('יש להזין משקל תקין');
      return;
    }
    closeModal();
    toast('המשקל נשמר');
  }

  function saveMetrics() {
    const dateEl = document.getElementById('metrics-date');
    const date = dateEl ? dateEl.value : (ui.modal.props.date || E.todayISO());
    const patch = { notes: (document.getElementById('metrics-notes') || {}).value || '' };
    document.querySelectorAll('#overlay [data-metric]').forEach(function (el) {
      const raw = el.value;
      patch[el.dataset.metric] = raw === '' ? null : Number(raw);
    });
    Store.upsertMetrics(date, patch, 'manual');
    closeModal();
    toast('המדדים נשמרו');
  }

  function bump(date, field, delta) {
    const row = Store.getNutrition(date) || { protein: 0, calories: 0, water: 0 };
    const next = Math.max(0, (Number(row[field]) || 0) + Number(delta));
    const patch = {};
    patch[field] = next;
    Store.upsertNutrition(date, patch);
  }

  function downloadPayload(payload, suffix) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (Store.isDemoMode() ? 'stride-demo-' : 'stride-backup-') + E.todayISO() + (suffix || '') + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 500);
    toast('הקובץ ירד');
  }

  function exportData() {
    const payload = Store.exportJSON();
    if (!window.FitPhotos) { downloadPayload(payload); return; }
    FitPhotos.listPhotos().then(function (rows) {
      if (!rows || !rows.length) { downloadPayload(payload); return; }
      openModal('confirm', {
        title: 'ייצוא גיבוי',
        message: 'כלול גם תמונות התקדמות? הקובץ יהיה גדול יותר. אפשר גם לייצא בלי תמונות.',
        okLabel: 'כולל תמונות',
        cancelLabel: 'בלי תמונות',
        onOk: function () {
          toast('מכין גיבוי עם תמונות…');
          FitPhotos.exportPhotos().then(function (photos) {
            payload.photos = photos;
            closeModal();
            downloadPayload(payload, '-photos');
          }).catch(function () { closeModal(); toast('ייצוא התמונות נכשל'); });
        },
        onCancel: function () { closeModal(); downloadPayload(payload); }
      });
    }).catch(function () { downloadPayload(payload); });
  }

  function importFile(file) {
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const payload = JSON.parse(String(reader.result));
        Store.importJSON(payload);
        const photos = payload.photos;
        const finish = function (extra) {
          closeModal();
          if (window.FitPhotos) FitPhotos.close();
          loadPhotos(true);
          toast(extra || 'הנתונים יובאו');
        };
        if (photos && photos.length && window.FitPhotos) {
          FitPhotos.importPhotos(photos).then(function (n) {
            finish(n ? ('הנתונים יובאו, כולל ' + n + ' תמונות') : 'הנתונים יובאו');
          }).catch(function () { finish('הנתונים יובאו, אבל ייבוא התמונות נכשל'); });
        } else {
          finish();
        }
      } catch (err) {
        toast('קובץ לא תקין');
      }
    };
    reader.readAsText(file);
  }


  function syncTex(el) {
    if (!ui.editingTemplate) return;
    const i = Number(el.dataset.tex);
    const ex = ui.editingTemplate.exercises[i];
    if (!ex) return;
    const k = el.dataset.texk;
    if (k === 'quick' || k === 'repsRange' || k === 'secsRange') return;
    const num = ['sets', 'weight', 'restSec'].indexOf(k) >= 0;
    ex[k] = num ? (el.value === '' ? '' : Number(el.value)) : el.value;
  }

  function setQuickHint(i, error) {
    const hint = document.querySelector('[data-quick-hint="' + i + '"]');
    if (!hint) return;
    hint.classList.toggle('err', !!error);
    const ex = ui.editingTemplate && ui.editingTemplate.exercises[i];
    const st = ex && isStaticEx(ex, ex.name);
    hint.textContent = error
      ? (st ? 'לא הצלחתי לקרוא. נסו 3x45s, 3*45 או 3x1:00' : 'לא הצלחתי לקרוא. נסו 3*8-12*50 או 3x8-12x50')
      : (st ? 'סטים × זמן × תוספת, למשל 3x45s, 3*45 או 3x1:00x10' : 'סטים × טווח חזרות × משקל, למשל 3*8-12*50 או 3x8-12');
  }

  function refreshTexFields(i, except) {
    const ex = ui.editingTemplate && ui.editingTemplate.exercises[i];
    const card = document.querySelector('.builder-ex[data-ex-index="' + i + '"]');
    if (!ex || !card) return;
    const sets = card.querySelector('[data-texk="sets"]');
    const reps = card.querySelector('[data-texk="repsRange"]');
    const secs = card.querySelector('[data-texk="secsRange"]');
    const weight = card.querySelector('[data-texk="weight"]');
    const quick = card.querySelector('[data-texk="quick"]');
    const maxChip = card.querySelector('[data-action="toggle-tex-max"]');
    if (sets && except !== 'sets') sets.value = ex.sets == null || ex.sets === '' ? '' : ex.sets;
    if (reps && except !== 'repsRange') reps.value = P.formatRepsRange(ex);
    if (secs && except !== 'secsRange') secs.value = P.formatDurationRange ? P.formatDurationRange(ex) : '';
    if (weight && except !== 'weight') weight.value = ex.weight === 0 ? 0 : (ex.weight || '');
    if (quick && except !== 'quick') quick.value = P.formatQuick(ex);
    if (maxChip) maxChip.classList.toggle('active', isMaxReps(ex));
    if (except !== 'quick') setQuickHint(i, false);
    ex._quickError = false;
  }

  function onTexInput(el) {
    if (!ui.editingTemplate) return;
    const i = Number(el.dataset.tex);
    const ex = ui.editingTemplate.exercises[i];
    if (!ex) return;
    const k = el.dataset.texk;
    if (k === 'quick') {
      const parsed = P.parseQuick(el.value, { static: isStaticEx(ex, ex.name) });
      if (parsed.empty) {
        ex._quickError = false;
        setQuickHint(i, false);
        return;
      }
      if (!parsed.ok) {
        ex._quickError = true;
        setQuickHint(i, true);
        return;
      }
      ex._quickError = false;
      P.applyParsed(ex, parsed);
      if (parsed.static) ex.static = true;
      if (parsed.static === false) { /* keep existing unless user typped a reps shorthand */ if (parsed.repsMin) ex.static = false; }
      if (parsed.static) {
        /* field layout changes when becoming static — full re-render is clearer */
        render();
        return;
      }
      refreshTexFields(i, 'quick');
      return;
    }
    if (k === 'repsRange') {
      const parsed = P.parseRepsRange(el.value);
      if (parsed.empty) return;
      if (!parsed.ok) return;
      P.applyParsed(ex, parsed);
      refreshTexFields(i, 'repsRange');
      return;
    }
    if (k === 'secsRange') {
      const parsed = P.parseDuration(el.value, true);
      if (parsed.empty) return;
      if (!parsed.ok) return;
      if (parsed.max) ex.repsMode = 'max';
      else {
        if (ex.repsMode === 'max') ex.repsMode = 'range';
        ex.secsMin = parsed.secsMin;
        ex.secsMax = parsed.secsMax;
        ex.secs = parsed.secs;
      }
      refreshTexFields(i, 'secsRange');
      return;
    }
    syncTex(el);
    if (k === 'name' && E.isStaticName && E.isStaticName(ex.name) && !ex.static) {
      ex.static = true;
      ex.bodyweight = true;
      if (!ex.secsMin) ex.secsMin = 45;
      if (!ex.secsMax) ex.secsMax = ex.secsMin || 45;
      render();
      return;
    }
    if (k === 'sets' || k === 'weight') refreshTexFields(i, k);
  }

  function collectTemplateDraft() {
    if (!ui.editingTemplate) return;
    const name = document.getElementById('tpl-name');
    if (name) ui.editingTemplate.name = name.value;
    document.querySelectorAll('[data-tex]').forEach(function (el) {
      const i = Number(el.dataset.tex);
      const ex = ui.editingTemplate.exercises[i];
      if (!ex) return;
      const k = el.dataset.texk;
      if (k === 'quick') {
        const parsed = P.parseQuick(el.value);
        if (parsed.ok) {
          P.applyParsed(ex, parsed);
          ex._quickError = false;
        }
        return;
      }
      if (k === 'repsRange') {
        const parsed = P.parseRepsRange(el.value);
        if (parsed.ok) P.applyParsed(ex, parsed);
        return;
      }
      syncTex(el);
    });
  }
  function syncMeal(el) {
    if (!ui.editingMenu) return;
    const i = Number(el.dataset.meal);
    if (!ui.editingMenu.meals[i]) return;
    ui.editingMenu.meals[i][el.dataset.mealk] = el.value;
  }
  function collectMenuDraft() {
    if (!ui.editingMenu) return;
    const name = document.getElementById('menu-name');
    if (name) ui.editingMenu.name = name.value;
    document.querySelectorAll('[data-meal]').forEach(syncMeal);
  }

  function authFieldValues() {
    const emailEl = document.getElementById('sync-email');
    const passEl = document.getElementById('sync-password');
    return {
      email: ((emailEl && emailEl.value) || '').trim().toLowerCase(),
      password: ((passEl && passEl.value) || '').trim()
    };
  }

  function runPasswordAuth(mode) {
    function go() {
      const v = authFieldValues();
      if (!v.email || !v.password) { toast('יש להזין אימייל וסיסמה'); return; }
      if (!window.FitSync) { toast('ההתחברות נכשלה'); return; }
      const fn = mode === 'signup' ? FitSync.signUpWithPassword : FitSync.signInWithPassword;
      toast(mode === 'signup' ? 'נרשמים…' : 'מתחברים…');
      fn(v.email, v.password).then(function () {
        toast('התחברתם');
        return FitSync.onForeground ? FitSync.onForeground() : null;
      }).then(function () { render(); }).catch(function (e) { toast((e && e.message) || 'ההתחברות נכשלה'); });
    }
    const first = authFieldValues();
    if (!first.email || !first.password) {
      requestAnimationFrame(function () { requestAnimationFrame(go); });
      return;
    }
    go();
  }

  // overnight QA: a fast double tap fell through to whatever the first tap had just
  // rendered under the finger (food «שמירה» → a meal sheet underneath, «אכלתי» → the next
  // meal's «אכלתי», «התחל אימון» → «רשום סט», «סיום» → a button on home). A real tap that
  // comes within 320ms of the previous one, after the screen was re-rendered, and lands on a
  // different control at the same spot is dropped. Repeating the same control (steppers, +1 water)
  // and quick taps elsewhere (open a menu, pick an item) still work.
  function tapKey(btn, target) {
    if (!btn) return target && target.id === 'overlay' ? 'overlay' : '';
    const d = btn.dataset || {};
    return Object.keys(d).sort().map(function (k) { return k + '=' + d[k]; }).join('&');
  }
  function isGhostTap(ev, btn) {
    if (!ev || !ev.isTrusted) return false;
    const key = tapKey(btn, ev.target);
    if (!key) return false;
    const now = Date.now();
    const prev = ui.lastTap;
    const x = Number(ev.clientX) || 0, y = Number(ev.clientY) || 0;
    ui.lastTap = { at: now, key: key, gen: ui.renderGen || 0, x: x, y: y };
    // a ghost tap lands where the finger already was; a quick tap elsewhere (menu → item) is deliberate
    const near = Math.abs(x - (prev ? prev.x : 0)) < 30 && Math.abs(y - (prev ? prev.y : 0)) < 30;
    if (!prev || now - prev.at > 320 || (ui.renderGen || 0) === prev.gen || key === prev.key || !near) return false;
    ui.lastTap = prev;
    return true;
  }

  function onClick(ev) {
    const btn = ev.target.closest('[data-action]');
    if (isGhostTap(ev, btn)) { ev.preventDefault(); ev.stopPropagation(); return; }
    if (!btn) {
      if (ev.target.id === 'overlay' && !document.body.classList.contains('kb-open')) closeModal();
      return;
    }
    if (btn.disabled) return;
    const action = btn.dataset.action;
    const s = state();
    if (ui.tplMore && action !== 'tpl-more' && action !== 'tpl-more-close') ui.tplMore = null;

    // v64: profile onboarding, home card, settings profile + targets
    if (action === 'ob-start') { startOnboarding('existing'); return; }
    if (action === 'ob-skip') { endOnboarding(); return; }
    if (action === 'ob-set') {
      if (!ui.onboard) return;
      readOnboardInputs();
      ui.onboard.draft[btn.dataset.key] = btn.dataset.value;
      ui.onboard.err = '';
      render();
      return;
    }
    if (action === 'ob-pick') { if (ui.onboard && ui.onboard.pick) ui.onboard.pick[btn.dataset.key] = !!btn.checked; return; }
    if (action === 'ob-back') { if (!ui.onboard) return; readOnboardInputs(); ui.onboard.step = Math.max(1, ui.onboard.step - 1); ui.onboard.err = ''; render(); try { window.scrollTo(0, 0); } catch (e) { /* ignore */ } return; }
    if (action === 'ob-next') {
      const ob = ui.onboard;
      if (!ob) return;
      readOnboardInputs();
      if (ob.step === 1) {
        ob.err = validateStep1(ob.draft);
        if (!ob.err) ob.step = 2;
      } else if (ob.step === 2) {
        if (!ob.draft.activity) ob.err = 'בחרו רמת פעילות';
        else if (!ob.draft.goal) ob.err = 'בחרו מטרה';
        else { ob.err = ''; ob.pick = null; ob.step = 3; }
      }
      render();
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
      return;
    }
    if (action === 'ob-confirm') { obConfirm(); return; }
    if (action === 'profile-card-dismiss') { Store.dismissProfileCard(true); render(); return; }
    if (action === 'profile-set') {
      const patch = {};
      patch[btn.dataset.key] = btn.dataset.value;
      Store.setProfile(patch);
      render();
      return;
    }
    if (action === 'target-auto') {
      Store.setTarget(btn.dataset.key, 'auto');
      render();
      toast('חזרה לחישוב אוטומטי');
      return;
    }
    // v61: the old plan wizard is replaced by the workout-plan chat
    if (action === 'ai-plan-open') { openPlanChat(null); return; }
    if (action === 'tab') {
      if (btn.dataset.tab === 'nutrition' && ui.homeDate) ui.nutritionDate = ui.homeDate;
      setTab(btn.dataset.tab);
      return;
    }
    if (action === 'close') { closeModal(); return; }
    if (action === 'set-theme') { applyTheme(btn.dataset.theme); render(); haptic(8); return; }
    if (action === 'toggle-recovery-tint') {
      Store.updateSettings({ recoveryTint: !btn.checked ? false : true });
      applyRecoveryTint();
      render();
      haptic(8);
      return;
    }
    if (action === 'dismiss-milestone') {
      const id = btn.dataset.id || ui.shownMilestone;
      const seen = ((s.settings && s.settings.seenMilestones) || []).slice();
      if (id && seen.indexOf(id) === -1) seen.push(id);
      Store.updateSettings({ seenMilestones: seen });
      ui.shownMilestone = null;
      render();
      haptic(8);
      return;
    }
    if (action === 'open-summary') {
      ui.view = 'summary';
      ui.summaryStart = btn.dataset.start || null;
      try { location.hash = '#/summary' + (ui.summaryStart ? '/' + ui.summaryStart : ''); } catch (e) {}
      render();
      return;
    }
    if (action === 'summary-week') {
      ui.view = 'summary';
      ui.summaryStart = btn.dataset.start || null;
      try { location.hash = '#/summary' + (ui.summaryStart ? '/' + ui.summaryStart : ''); } catch (e) {}
      render();
      return;
    }
    if (action === 'share-summary') { shareSummary(); return; }
    if (action === 'sync-signin' || action === 'sync-signup') {
      ev.preventDefault();
      runPasswordAuth(action === 'sync-signup' ? 'signup' : 'signin');
      return;
    }
    if (action === 'sync-send-otp') {
      const email = ((document.getElementById('sync-email') || {}).value || '').trim().toLowerCase();
      if (!email) { toast('יש להזין אימייל'); return; }
      FitSync.sendOtp(email).then(function () { toast('נשלח קוד למייל. הזינו אותו כאן, בלי ללחוץ על קישור'); }).catch(function (e) { toast(e.message || 'שליחת הקוד נכשלה'); });
      return;
    }
    if (action === 'sync-verify-otp') {
      const email = ((document.getElementById('sync-email') || {}).value || '').trim().toLowerCase();
      const token = ((document.getElementById('sync-otp') || {}).value || '').trim();
      if (!email || !token) { toast('יש להזין אימייל וקוד'); return; }
      FitSync.verifyOtp(email, token).then(function () {
        toast('התחברתם');
        return FitSync.onForeground ? FitSync.onForeground() : null;
      }).then(function () { render(); }).catch(function (e) { toast(e.message || 'אימות הקוד נכשל'); });
      return;
    }
    if (action === 'sync-magic') {
      const email = ((document.getElementById('sync-email') || {}).value || '').trim().toLowerCase();
      if (!email) { toast('יש להזין אימייל'); return; }
      FitSync.sendMagicLink(email).then(function () { toast('נשלח קישור למייל. עדיף להזין את הקוד בתוך האפליקציה'); }).catch(function (e) { toast(e.message || 'שליחה נכשלה'); });
      return;
    }
    if (action === 'sync-set-password') {
      const password = ((document.getElementById('sync-new-password') || {}).value || '').trim();
      if (!password) { toast('יש להזין סיסמה חדשה'); return; }
      FitSync.updatePassword(password).then(function () { toast('הסיסמה נשמרה'); render(); }).catch(function (e) { toast(e.message || 'שמירת הסיסמה נכשלה'); });
      return;
    }
    if (action === 'sync-now') {
      toast('מסנכרן…');
      FitSync.syncNow().then(function () { toast('הסנכרון הושלם'); render(); }).catch(function (e) { toast((e && e.message) || 'הסנכרון נכשל'); render(); });
      return;
    }
    if (action === 'sync-signout') { FitSync.signOut(); toast('התנתקתם'); render(); return; }
    if (action === 'whoop-connect') {
      ev.preventDefault();
      if (!FitSync.status().signedIn) { toast('קודם צריך להתחבר לחשבון'); return; }
      FitSync.whoopAuthorizeUrl().then(function (url) {
        const opened = window.open(url, '_blank', 'noopener');
        if (!opened) location.href = url;
        toast('אשר ב-Whoop וחזור לאפליקציה');
      }).catch(function (e) { toast(e.message || 'שגיאה בהתחברות ל-Whoop'); });
      return;
    }
    if (action === 'home-prev-day') {
      const today = E.todayISO();
      const cur = ui.homeDate || today;
      const min = E.addDays(today, -60);
      const prev = E.addDays(cur, -1);
      ui.homeDate = prev < min ? min : prev;
      if (ui.homeDate === today) ui.homeDate = null;
      render();
      return;
    }
    if (action === 'home-next-day') {
      const today = E.todayISO();
      const cur = ui.homeDate || today;
      const next = E.addDays(cur, 1);
      ui.homeDate = next >= today ? null : next;
      render();
      return;
    }
    if (action === 'home-today') {
      ui.homeDate = null;
      render();
      return;
    }
    if (action === 'open-whoop-ring') {
      openModal('whoop-detail', { kind: btn.dataset.kind || 'recovery', date: (homeDay().day) });
      return;
    }
    if (action === 'open-fit-ring') {
      openModal('fit-detail', { kind: btn.dataset.kind || 'consistency', date: (homeDay().day) });
      return;
    }
    if (action === 'whoop-refresh') {
      FitSync.whoopRefresh().then(function () { return FitSync.syncNow(); }).then(function () { toast('נתוני Whoop עודכנו'); render(); }).catch(function (e) { toast((e && e.message) || 'המשיכה נכשלה'); render(); });
      return;
    }

    if (action === 'open-body') {
      ui.view = 'body';
      try { location.hash = '#/body'; } catch (e) {}
      loadPhotos();
      render();
      return;
    }
    if (action === 'measure-chart') { ui.measureKey = btn.dataset.key || 'waist'; render(); return; }
    if (action === 'save-measure') { saveMeasureForm(); return; }
    if (action === 'del-measure') {
      const mid = btn.dataset.id;
      const row = (state().measures || []).find(function (m) { return m.id === mid; });
      if (!row) return;
      const snap = JSON.parse(JSON.stringify(row));
      Store.deleteMeasure(mid);
      haptic();
      toastUndo('נמחק', function () { Store.upsertMeasure(Object.assign({}, snap, { _forceNew: true })); }, function () {
        if (root.FitSync && FitSync.syncNow && FitSync.status && FitSync.status().signedIn) FitSync.syncNow().catch(function () {});
      });
      return;
    }
    if (action === 'add-photo') {
      const input = document.getElementById('photo-file');
      if (input) input.click();
      return;
    }
    if (action === 'del-photo') {
      openModal('confirm', { title: 'מחיקת תמונה', message: 'התמונה תימחק מהמכשיר.', danger: true, okLabel: 'מחיקה', onOk: function () {
        if (!window.FitPhotos) return;
        FitPhotos.deletePhoto(btn.dataset.id).then(function () { closeModal(); loadPhotos(true); toast('התמונה נמחקה'); });
      } });
      return;
    }
    if (action === 'compare-mode') { ui.compareMode = btn.dataset.mode || 'side'; render(); return; }
    if (action === 'compare-pick') {
      if (btn.dataset.slot === 'a') ui.compareA = btn.dataset.id;
      else ui.compareB = btn.dataset.id;
      render();
      return;
    }


    if (action === 'notify-request') {
      if (!window.FitNotify) return;
      FitNotify.requestPermission().then(function (perm) {
        if (perm === 'granted') toast('ההרשאה ניתנה. אפשר להפעיל תזכורות.');
        else if (perm === 'denied') toast('ההרשאה נחסמה. אפשר לשנות בהגדרות המכשיר.');
        render();
      });
      return;
    }
    if (action === 'notify-toggle') {
      if (!window.FitNotify) return;
      const key = btn.dataset.key;
      const on = btn.checked;
      const apply = function () { FitNotify.patchNotifications({ [key]: on }); render(); haptic(8); };
      if (on && FitNotify.permission() !== 'granted') {
        FitNotify.requestPermission().then(function (perm) {
          if (perm !== 'granted') { toast(perm === 'denied' ? 'ההרשאה נחסמה בהגדרות המכשיר' : 'צריך לאשר התראות כדי להפעיל תזכורות'); render(); return; }
          apply();
          FitNotify.tick();
        });
        return;
      }
      apply();
      if (on) FitNotify.tick();
      return;
    }

    if (action === 'open-start') {
      openModal('start-kind');
      return;
    }
    if (action === 'start-kind') {
      if (btn.dataset.kind === 'cardio') { openModal('start-cardio'); return; }
      openModal('start');
      return;
    }
    if (action === 'pick-cardio') {
      openCardioLog(btn.dataset.id);
      return;
    }
    if (action === 'resume-cardio') {
      loadCardioSession();
      if (ui.cardio && ui.cardio.activityId) {
        openModal('cardio-log', { activityId: ui.cardio.activityId });
      }
      return;
    }
    if (action === 'cardio-toggle') { toggleCardioTimer(); return; }
    if (action === 'save-cardio') { saveCardioSession(); return; }
    if (action === 'discard-cardio') {
      loadCardioSession();
      const snap = ui.cardio ? JSON.parse(JSON.stringify(ui.cardio)) : null;
      const dirty = !!(snap && (snap.running || Number(snap.elapsedMs) > 0 || Number(snap.durationMin) > 0 || snap.distanceKm || snap.avgHr || snap.notes));
      discardCardioSession();
      if (!dirty) return;
      haptic();
      toastUndo('נמחק', function () {
        ui.cardio = snap;
        persistCardio();
        openModal('cardio-log', { activityId: snap.activityId });
      });
      return;
    }
    if (action === 'delete-workout') {
      pushWorkoutDelete(btn.dataset.id);
      closeModal();
      return;
    }
    if (action === 'wo-more') {
      ui.woMore = ui.woMore === btn.dataset.id ? null : btn.dataset.id;
      render();
      return;
    }
    if (action === 'wo-more-close') { ui.woMore = null; render(); return; }
    if (action === 'tpl-more') {
      ui.tplMore = ui.tplMore === btn.dataset.id ? null : btn.dataset.id;
      render();
      return;
    }
    if (action === 'tpl-more-close') { ui.tplMore = null; render(); return; }
    if (action === 'wo-delete') {
      const id = btn.dataset.id;
      const w = Store.getWorkout ? Store.getWorkout(id) : (state().workouts || []).find(function (x) { return x.id === id; });
      ui.woMore = null;
      openModal('confirm', {
        title: 'למחוק את האימון?',
        message: (w ? (typeLabel(w) + (w.date ? ' · ' + E.formatDay(w.date) : '')) : 'האימון') + ' יימחק. אפשר לבטל מיד אחר כך.',
        danger: true,
        okLabel: 'מחיקה',
        onOk: function () { pushWorkoutDelete(id); closeModal(); }
      });
      return;
    }
    if (action === 'start-live' || action === 'resume-live') { closeModal(); openLive(); return; }
    if (action === 'start-template') {
      const tpl = Store.getTemplate(btn.dataset.id);
      if (!tpl) { toast('התבנית לא נמצאה'); return; }
      openModal('start-preview', { templateId: tpl.id });
      return;
    }
    if (action === 'apply-load-rec') {
      const rec = root.FitLive && root.FitLive.applyLoadRecommendation && root.FitLive.applyLoadRecommendation();
      if (rec) toast('הוחלה: ' + rec.label);
      else toast('אין המלצה לתרגיל הזה');
      render();
      return;
    }
    if (action === 'load-rec-info') {
      openModal('metric-info', { kind: 'recommendation', reason: btn.dataset.reason || '' });
      return;
    }
    if (action === 'metric-info') {
      ev.stopPropagation();
      openModal('metric-info', { kind: btn.dataset.kind || 'recovery' });
      return;
    }
    if (action === 'widget-range') {
      ui.widgetRange = Number(btn.dataset.days) || 30;
      renderOverlay();
      return;
    }
    if (action === 'toast-undo') { undoLast(); return; }
    if (action === 'home-smart') {
      haptic();
      const doWhat = btn.dataset.do;
      if (doWhat === 'resume-live') { openLive(); return; }
      if (doWhat === 'resume-cardio') {
        loadCardioSession();
        if (ui.cardio && ui.cardio.activityId) openModal('cardio-log', { activityId: ui.cardio.activityId });
        return;
      }
      if (doWhat === 'open-start') { openModal('start-kind'); return; }
      if (doWhat === 'log-breakfast' || doWhat === 'log-meal') { setTab('nutrition'); return; }
      if (doWhat === 'open-metric') {
        openModal('fit-detail', { kind: btn.dataset.kind || 'consistency', date: homeDay().day });
        return;
      }
      return;
    }
    if (action === 'trend-range') {
      ui.trendRange = Number(btn.dataset.days) || 90;
      render();
      return;
    }
    if (action === 'start-template-go') {
      closeModal();
      const tpl = Store.getTemplate(btn.dataset.id);
      if (!tpl) { toast('התבנית לא נמצאה'); return; }
      const L = root.FitLive;
      if (L.getSession()) L.discard();
      L.startFromTemplate(tpl);
      L.startClocks();
      L.requestWakeLock();
      ui.tab = 'live';
      ui.editingTemplate = null;
      ui.liveSummary = null;
      try { location.hash = '#/live'; } catch (e) { /* ignore */ }
      render();
      window.scrollTo(0, 0);
      haptic(16);
      return;
    }
    if (action === 'live-swap') {
      const sess = root.FitLive.getSession();
      if (!sess) return;
      const idx = btn.dataset.index != null ? Number(btn.dataset.index) : sess.currentEx;
      const ex = sess.exercises[idx];
      if (ex && ex.sets && ex.sets.length) { toast('אפשר להחליף רק לפני שמתעדים סטים'); return; }
      ui.swapQuery = '';
      ui.swapScope = 'today';
      openModal('live-swap', { index: idx });
      return;
    }
    if (action === 'live-unswap') {
      const res = root.FitLive.unswapExercise();
      if (!res || !res.ok) {
        toast(res && res.error === 'has-sets' ? 'אפשר לבטל רק לפני שמתעדים סטים' : 'אין החלפה לביטול');
        return;
      }
      toast('חזרנו לתרגיל המקורי');
      render();
      return;
    }
    if (action === 'pick-swap-ex' || action === 'create-swap-ex') {
      const idx = ui.modal && ui.modal.props ? Number(ui.modal.props.index) : (root.FitLive.getSession() || {}).currentEx;
      const name = action === 'create-swap-ex' ? (ui.swapQuery || '') : btn.dataset.name;
      const always = ui.swapScope === 'always' && root.FitLive.canSwapAlways && root.FitLive.canSwapAlways();
      const res = always ? root.FitLive.swapExerciseAlways(idx, name) : root.FitLive.swapExercise(idx, name);
      if (!res || !res.ok) {
        toast(res && res.error === 'has-sets' ? 'אפשר להחליף רק לפני שמתעדים סטים' : 'לא הצלחתי להחליף');
        return;
      }
      closeModal();
      toast(res.same ? 'זה אותו תרגיל' : (res.template ? 'הוחלף גם בתוכנית' : 'הוחלף לאימון הזה'));
      return;
    }
    if (action === 'live-skip') { root.FitLive.skipExercise(); render(); return; }
    if (action === 'live-unskip') { root.FitLive.unskipExercise(); render(); return; }
    if (action === 'update-template-from-live') {
      const sum = ui.liveSummary;
      if (sum && sum.templateId && sum.templatePayload) {
        Store.updateTemplate(sum.templateId, sum.templatePayload);
        toast('התבנית עודכנה');
      }
      ui.liveSummary = null;
      setTab('workouts');
      return;
    }
    if (action === 'chart-tip') { showChartTip(btn, btn.dataset.tip); return; }
    if (action === 'new-template') {
      closeModal();
      ui.editingTemplate = { id: 'tmp_' + Date.now(), name: '', days: [], type: 'full', exercises: [] };
      ui.tab = 'workouts';
      try { location.hash = '#/template/new'; } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'edit-template') {
      const tpl = Store.getTemplate(btn.dataset.id);
      if (!tpl) return;
      ui.editingTemplate = JSON.parse(JSON.stringify(tpl));
      ui.tab = 'workouts';
      try { location.hash = '#/template/' + encodeURIComponent(tpl.id); } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'dup-template') {
      const copy = Store.duplicateTemplate(btn.dataset.id);
      if (copy) toast('התבנית שוכפלה');
      return;
    }
    if (action === 'del-template') {
      openModal('confirm', {
        title: 'למחוק את התבנית?',
        message: 'הפעולה לא ניתנת לביטול.',
        danger: true,
        okLabel: 'מחיקה',
        onOk: function () { Store.deleteTemplate(btn.dataset.id); closeModal(); toast('התבנית נמחקה'); }
      });
      return;
    }
    if (action === 'close-template') { ui.editingTemplate = null; setTab('workouts'); return; }
    if (action === 'tpl-type') { if (ui.editingTemplate) { collectTemplateDraft(); ui.editingTemplate.type = btn.dataset.type; render(); } return; }
    if (action === 'toggle-tpl-day') {
      if (!ui.editingTemplate) return;
      collectTemplateDraft();
      const d = Number(btn.dataset.day);
      const days = (ui.editingTemplate.days || []).map(Number);
      const i = days.indexOf(d);
      if (i >= 0) days.splice(i, 1); else days.push(d);
      ui.editingTemplate.days = days.sort(function (a, b) { return a - b; });
      render();
      return;
    }
    if (action === 'add-tex' || action === 'add-tex-name') {
      const name = action === 'add-tex-name' ? btn.dataset.name : ((document.getElementById('tpl-ex-name') || {}).value || '');
      if (!String(name).trim()) { toast('יש להזין שם תרגיל'); return; }
      collectTemplateDraft(); // v59: keep the typed template name and fields
      if (!ui.editingTemplate.exercises) ui.editingTemplate.exercises = [];
      const sug = root.FitLive && root.FitLive.planSuggestion ? root.FitLive.planSuggestion(name, '', 8, 12) : { weight: '', reps: 8 };
      const n = String(name).trim();
      const bw = !!(E.isBodyweightName && E.isBodyweightName(n));
      const st = !!(E.isStaticName && E.isStaticName(n));
      ui.editingTemplate.exercises.push({
        id: 'tex_' + Date.now(), name: n, sets: 3,
        repsMode: 'range',
        repsMin: st ? 0 : (sug.reps || 8), repsMax: st ? 0 : (sug.reps || 12),
        secsMin: st ? (sug.secs || 45) : '',
        secsMax: st ? (sug.secs || 45) : '',
        weight: bw || st ? (sug.weight || '') : (sug.weight || ''),
        restSec: '', notes: '', supersetId: '',
        bodyweight: bw || st,
        static: st
      });
      render();
      return;
    }
    if (action === 'toggle-tex-max') {
      collectTemplateDraft();
      const ex = ui.editingTemplate.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.repsMode = isMaxReps(ex) ? 'range' : 'max';
      render();
      return;
    }
    if (action === 'toggle-tex-bw') {
      collectTemplateDraft();
      const ex = ui.editingTemplate.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.bodyweight = !isBwEx(ex, ex.name);
      if (ex.bodyweight && (ex.weight === 20 || ex.weight === 20.0)) ex.weight = '';
      render();
      return;
    }
    if (action === 'toggle-tex-static') {
      collectTemplateDraft();
      const ex = ui.editingTemplate.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.static = !isStaticEx(ex, ex.name);
      if (ex.static) {
        if (!ex.secsMin) ex.secsMin = 45;
        if (!ex.secsMax) ex.secsMax = ex.secsMin || 45;
        if (ex.bodyweight == null || (E.isStaticName && E.isStaticName(ex.name))) ex.bodyweight = true;
      } else if (!ex.repsMin) {
        ex.repsMin = 8;
        ex.repsMax = ex.repsMax || 12;
      }
      render();
      return;
    }
    if (action === 'show-tex-rest') {
      collectTemplateDraft();
      const ex = ui.editingTemplate.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.restSec = C.REST_DEFAULT_SEC || 90;
      render();
      const input = document.querySelector('.builder-ex[data-ex-index="' + btn.dataset.index + '"] [data-texk="restSec"]');
      if (input) input.focus();
      return;
    }
    if (action === 'hide-tex-rest') {
      collectTemplateDraft();
      const ex = ui.editingTemplate.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.restSec = '';
      render();
      return;
    }
    if (action === 'toggle-sheet-bw') {
      const draft = workoutDraft();
      if (!draft) return;
      collectWorkoutDraftFromDom();
      const ex = draft.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.bodyweight = !isBwEx(ex, ex.name);
      renderOverlay();
      fillLastHints();
      return;
    }
    if (action === 'toggle-sheet-static') {
      const draft = workoutDraft();
      if (!draft) return;
      collectWorkoutDraftFromDom();
      const ex = draft.exercises[Number(btn.dataset.index)];
      if (!ex) return;
      ex.static = !isStaticEx(ex, ex.name);
      if (ex.static && ex.reps && !ex.secs) { ex.secs = ex.reps; ex.reps = 0; }
      renderOverlay();
      fillLastHints();
      return;
    }
    if (action === 'del-tex') {
      collectTemplateDraft();
      ui.editingTemplate.exercises.splice(Number(btn.dataset.index), 1);
      render();
      return;
    }
    if (action === 'move-tex') {
      collectTemplateDraft();
      const i = Number(btn.dataset.index);
      const to = i + Number(btn.dataset.dir);
      const arr = ui.editingTemplate.exercises;
      if (to < 0 || to >= arr.length) return;
      const tmp = arr[i]; arr[i] = arr[to]; arr[to] = tmp;
      render();
      return;
    }
    if (action === 'superset-tex') {
      collectTemplateDraft();
      const i = Number(btn.dataset.index);
      const arr = ui.editingTemplate.exercises;
      if (!arr[i + 1]) { toast('צריך תרגיל הבא לסופרסט'); return; }
      const sid = arr[i].supersetId || arr[i + 1].supersetId || ('ss_' + Date.now());
      arr[i].supersetId = sid;
      arr[i + 1].supersetId = sid;
      render();
      return;
    }
    if (action === 'save-template') {
      collectTemplateDraft();
      const nameEl = document.getElementById('tpl-name');
      const name = nameEl ? nameEl.value.trim() : (ui.editingTemplate.name || '');
      if (!name) { toast('יש לתת שם לתבנית'); return; }
      ui.editingTemplate.name = name;
      // v59: an exercise without a name is not saved
      ui.editingTemplate.exercises = (ui.editingTemplate.exercises || []).filter(function (ex) { return ex && String(ex.name || '').trim(); })
        .map(function (ex) { ex.name = String(ex.name).trim(); delete ex._quickError; return ex; });
      if (!ui.editingTemplate.exercises.length) { toast('הוסיפו לפחות תרגיל אחד'); render(); return; }
      if (ui.editingTemplate._newProgram) {
        const np = Store.addProgram(ui.editingTemplate._newProgram);
        if (np) ui.editingTemplate.programId = np.id;
        delete ui.editingTemplate._newProgram;
      }
      const isNew = !ui.editingTemplate.id || String(ui.editingTemplate.id).indexOf('tmp_') === 0;
      if (isNew) Store.addTemplate(Object.assign({}, ui.editingTemplate, { id: undefined }));
      else Store.updateTemplate(ui.editingTemplate.id, ui.editingTemplate);
      toast('התבנית נשמרה');
      ui.editingTemplate = null;
      setTab('workouts');
      haptic(16);
      return;
    }
    if (action === 'new-menu') {
      closeModal();
      ui.editingMenu = { id: 'tmp_' + Date.now(), name: '', days: [], applyOn: '', meals: [] };
      ui.tab = 'nutrition';
      try { location.hash = '#/menu/new'; } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'edit-menu') {
      const menu = Store.getMenu(btn.dataset.id);
      if (!menu) return;
      ui.editingMenu = JSON.parse(JSON.stringify(menu));
      ui.tab = 'nutrition';
      try { location.hash = '#/menu/' + encodeURIComponent(menu.id); } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'dup-menu') {
      const copy = Store.duplicateMenu(btn.dataset.id);
      if (copy) toast('התפריט שוכפל');
      return;
    }
    if (action === 'del-menu') {
      openModal('confirm', {
        title: 'למחוק את התפריט?',
        message: 'הפעולה לא ניתנת לביטול.',
        danger: true,
        okLabel: 'מחיקה',
        onOk: function () { Store.deleteMenu(btn.dataset.id); closeModal(); toast('התפריט נמחק'); }
      });
      return;
    }
    if (action === 'close-menu') { ui.editingMenu = null; setTab('nutrition'); return; }
    if (action === 'menu-apply') { if (ui.editingMenu) { collectMenuDraft(); ui.editingMenu.applyOn = btn.dataset.val; render(); } return; }
    if (action === 'toggle-menu-day') {
      if (!ui.editingMenu) return;
      collectMenuDraft();
      const d = Number(btn.dataset.day);
      const days = (ui.editingMenu.days || []).map(Number);
      const i = days.indexOf(d);
      if (i >= 0) days.splice(i, 1); else days.push(d);
      ui.editingMenu.days = days.sort(function (a, b) { return a - b; });
      render();
      return;
    }
    if (action === 'add-meal-slot') {
      collectMenuDraft();
      if (!ui.editingMenu.meals) ui.editingMenu.meals = [];
      ui.editingMenu.meals.push({ id: 'meal_' + Date.now(), name: btn.dataset.name || 'ארוחה', time: '', foods: [] });
      render();
      return;
    }
    if (action === 'del-meal-row') {
      collectMenuDraft();
      ui.editingMenu.meals.splice(Number(btn.dataset.index), 1);
      render();
      return;
    }
    if (action === 'move-meal') {
      collectMenuDraft();
      const i = Number(btn.dataset.index);
      const to = i + Number(btn.dataset.dir);
      const arr = ui.editingMenu.meals;
      if (to < 0 || to >= arr.length) return;
      const tmp = arr[i]; arr[i] = arr[to]; arr[to] = tmp;
      render();
      return;
    }
    if (action === 'add-meal-food') {
      collectMenuDraft();
      const food = Store.getFood(btn.dataset.id);
      const meal = ui.editingMenu.meals[Number(btn.dataset.mi)];
      if (!food || !meal) return;
      meal.foods = meal.foods || [];
      meal.foods.push({
        id: 'mf_' + Date.now(), foodId: food.id, name: food.name, qty: 1,
        protein: food.protein, calories: food.calories, carbs: food.carbs, fat: food.fat
      });
      render();
      return;
    }
    if (action === 'del-menu-food') {
      collectMenuDraft();
      const meal = ui.editingMenu.meals[Number(btn.dataset.mi)];
      if (meal) meal.foods.splice(Number(btn.dataset.fi), 1);
      render();
      return;
    }
    if (action === 'save-menu') {
      collectMenuDraft();
      const nameEl = document.getElementById('menu-name');
      const name = nameEl ? nameEl.value.trim() : (ui.editingMenu.name || '');
      if (!name) { toast('יש לתת שם לתפריט'); return; }
      ui.editingMenu.name = name;
      if (!ui.editingMenu.meals.length) { toast('הוסיפו לפחות ארוחה אחת'); return; }
      const isNew = !ui.editingMenu.id || String(ui.editingMenu.id).indexOf('tmp_') === 0;
      if (isNew) Store.addMenu(Object.assign({}, ui.editingMenu, { id: undefined }));
      else Store.updateMenu(ui.editingMenu.id, ui.editingMenu);
      toast('התפריט נשמר');
      ui.editingMenu = null;
      setTab('nutrition');
      haptic(16);
      return;
    }
    if (action === 'apply-menu') {
      const date = ui.nutritionDate || E.todayISO();
      Store.applyMenuToDate(btn.dataset.id, date);
      toast('התפריט הוחל על היום');
      ui.editingMenu = null;
      setTab('nutrition');
      return;
    }
    if (action === 'toggle-done-meal') {
      const k = (btn.dataset.date || '') + ':' + (btn.dataset.mid || '');
      ui.mealExpanded = ui.mealExpanded || {};
      ui.mealExpanded[k] = !ui.mealExpanded[k];
      render();
      return;
    }
    if (action === 'eat-meal') { doMealAction('eat', btn.dataset.date, btn.dataset.mid); return; }
    if (action === 'skip-meal') { doMealAction('skip', btn.dataset.date, btn.dataset.mid); return; }
    if (action === 'undo-meal') {
      Store.setMealStatus(btn.dataset.date, btn.dataset.mid, 'pending');
      toast('הסימון בוטל');
      return;
    }
    if (action === 'replace-meal') {
      swipeClose(false);
      openModal('meal-replace', { date: btn.dataset.date, mealId: btn.dataset.mid, text: '', items: [], off: null, sugg: [] });
      return;
    }
    if (action === 'rep-pick') {
      const r = repState(); const s0 = r && (r.sugg || [])[Number(btn.dataset.k)];
      if (!s0) return;
      r.items.push(Object.assign({}, s0.item)); r.text = ''; r.off = null;
      render();
      return;
    }
    if (action === 'rep-step') {
      const r = repState(); const i = Number(btn.dataset.i); const it = r && r.items[i];
      if (!it) return;
      r.items[i] = repStep(it, Number(btn.dataset.d));
      render();
      return;
    }
    if (action === 'rep-del') { const r = repState(); if (r) { r.items.splice(Number(btn.dataset.i), 1); render(); } return; }
    if (action === 'rep-off') {
      const r = repState(); const t = btn.dataset.q;
      if (!r || !t) return;
      r.off = { q: t, loading: true };
      refreshRepSugg();
      root.FitFood.searchProducts(t).then(function (results) {
        if (r.off && r.off.q === t) { r.off = { q: t, results: results }; refreshRepSugg(); }
      }).catch(function () {
        if (r.off && r.off.q === t) { r.off = { q: t, error: 'Open Food Facts לא זמין כרגע. נסו שוב עוד רגע.' }; refreshRepSugg(); }
      });
      return;
    }
    if (action === 'rep-confirm') {
      const r = repState();
      if (!r || !r.items.length) return;
      const date = r.date, mid = r.mealId;
      const day0 = Store.getDayMenu(date);
      const m0 = day0 && (day0.meals || []).find(function (m) { return m.id === mid; });
      const prev = m0 ? (m0.status || 'pending') : 'pending';
      const res = Store.replaceMeal(date, mid, r.items);
      closeModal();
      if (!res) return;
      haptic(14);
      const what = res.rows.length === 1 ? String(res.rows[0].name || res.rows[0].label).replace(/\s*·.*$/, '') : res.rows.length + ' פריטים';
      toastUndo((m0 ? m0.name : 'הארוחה') + ' הוחלפה ב' + what, function () { Store.setMealStatus(date, mid, 'pending'); });
      return;
    }
    if (action === 'swap-food') {
      ui.swapMeal = { date: btn.dataset.date, mealId: btn.dataset.mid, foodId: btn.dataset.fid };
      openModal('swap-food');
      return;
    }
    if (action === 'pick-swap-food') {
      const food = Store.getFood(btn.dataset.id);
      if (food && ui.swapMeal) {
        Store.replaceDayMealFood(ui.swapMeal.date, ui.swapMeal.mealId, ui.swapMeal.foodId, {
          foodId: food.id, name: food.name, qty: 1,
          protein: food.protein, calories: food.calories, carbs: food.carbs, fat: food.fat
        });
        toast('המאכל הוחלף להיום בלבד');
      }
      ui.swapMeal = null;
      closeModal();
      return;
    }

    if (action === 'cancel-live') {
      const sess = root.FitLive.getSession && root.FitLive.getSession();
      const hasSets = !!(sess && (sess.exercises || []).some(function (ex) { return ex.sets && ex.sets.length; }));
      if (!hasSets) {
        root.FitLive.discard();
        setTab('workouts');
        return;
      }
      openModal('confirm', {
        title: 'יציאה מהאימון?',
        message: 'הסטים שכבר נרשמו באימון הזה יימחקו ולא יישמרו בהיסטוריה.',
        danger: true,
        okLabel: 'יציאה',
        onOk: function () {
          root.FitLive.discard();
          closeModal();
          setTab('workouts');
        }
      });
      return;
    }
    if (action === 'finish-live') {
      const sum = root.FitLive.finish();
      if (!sum) { toast('רשמו לפחות סט אחד'); return; }
      ui.liveSummary = sum;
      ui.tab = 'home';
      try { location.hash = '#/home'; } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'close-summary') { ui.liveSummary = null; setTab('home'); return; }
    if (action === 'live-type') { root.FitLive.setType(btn.dataset.type); render(); return; }
    if (action === 'live-rest') { root.FitLive.setRestSec(Number(btn.dataset.sec)); render(); return; }
    if (action === 'live-add-ex') {
      const input = document.getElementById('live-ex-name');
      const name = input ? input.value : '';
      if (!root.FitLive.addExercise(name)) { toast('יש להזין שם תרגיל'); return; }
      render();
      return;
    }
    if (action === 'live-pick-ex') {
      if (!root.FitLive.addExercise(btn.dataset.name)) { toast('יש להזין שם תרגיל'); return; }
      render();
      return;
    }
    if (action === 'swap-scope') { ui.swapScope = btn.dataset.scope === 'always' ? 'always' : 'today'; render(); return; }
    if (action === 'live-set-edit') { openModal('live-set', { ex: Number(btn.dataset.ex), set: Number(btn.dataset.set) }); return; }
    if (action === 'live-set-save' || action === 'live-set-del') {
      const p = (ui.modal && ui.modal.props) || {};
      if (action === 'live-set-del') {
        const gone = root.FitLive.deleteSet(p.ex, p.set);
        closeModal();
        if (gone) toast('הסט נמחק');
        render();
        return;
      }
      const val = function (id) { const el = document.getElementById(id); return el ? el.value : null; };
      const row = root.FitLive.editSet(p.ex, p.set, { weight: val('se-weight'), reps: val('se-reps'), secs: val('se-secs') });
      if (!row) { toast('יש להזין משקל, חזרות או זמן'); return; }
      closeModal();
      toast('הסט עודכן');
      render();
      return;
    }
    if (action === 'live-toggle-edit') { ui.liveEdit = !ui.liveEdit; render(); return; }
    if (action === 'live-toggle-list') {
      const sess0 = root.FitLive.getSession();
      const cur = ui.liveList != null ? !!ui.liveList : !(sess0 && sess0.templateId);
      ui.liveList = !cur;
      render();
      if (ui.liveList) { const panel = document.querySelector('#main .live-all'); if (panel) panel.scrollIntoView({ block: 'start', behavior: 'auto' }); }
      return;
    }
    if (action === 'live-move') {
      const ok = root.FitLive.moveExercise(Number(btn.dataset.index), Number(btn.dataset.dir));
      if (ok) haptic(8);
      render();
      return;
    }
    if (action === 'live-ss') {
      const i = Number(btn.dataset.index);
      const done = btn.dataset.link === '1' ? root.FitLive.linkSuperset(i) : root.FitLive.unlinkSuperset(i);
      if (done) { haptic(8); toast(btn.dataset.link === '1' ? 'חוברו לסופרסט' : 'הסופרסט נותק'); }
      render();
      return;
    }
    if (action === 'live-select-ex') {
      root.FitLive.selectExercise(Number(btn.dataset.index));
      render();
      // overnight QA: picking an exercise from «האימון הזה» (bottom of the page) left the
      // view at the bottom; the chosen exercise (and its log button) is at the top
      const card = document.querySelector('#main .live-ex');
      if (card) {
        const top = card.getBoundingClientRect().top;
        if (top < 0 || top > window.innerHeight * 0.6) window.scrollTo(0, Math.max(0, window.scrollY + top - 8));
      }
      return;
    }
    if (action === 'live-step') {
      const field = btn.dataset.field;
      let delta = Number(btn.dataset.delta);
      if (btn.dataset.dir) {
        const dir = Number(btn.dataset.dir) || 0;
        const sess = root.FitLive.getSession && root.FitLive.getSession();
        const draft = sess && sess.draft;
        const ex = sess && sess.exercises ? sess.exercises[sess.currentEx] : null;
        if (field === 'weight') {
          const step = E.weightStep ? E.weightStep(ex && ex.name, draft && draft.weight) : 2.5;
          delta = dir * step;
        } else if (field === 'secs') delta = dir * 5;
        else delta = dir * 1;
      }
      root.FitLive.stepDraft(field, delta);
      haptic();
      render();
      return;
    }
    if (action === 'live-hold-start') {
      if (!root.FitLive.startHold) return;
      if (root.FitLive.unlockAudio) root.FitLive.unlockAudio();
      root.FitLive.startHold({ leadMs: Number(btn.dataset.lead) || 0 });
      render();
      return;
    }
    if (action === 'live-hold-stop') {
      const row = root.FitLive.stopHold && root.FitLive.stopHold();
      if (row && row.pr) toast('שיא חדש! ⭐');
      render();
      return;
    }
    if (action === 'live-log') {
      // overnight QA: a double tap logged two identical sets; nobody logs two sets in 0.7s
      if (ev.isTrusted && Date.now() - (ui.lastSetAt || 0) < 700) return;
      if (ev.isTrusted) ui.lastSetAt = Date.now();
      if (root.FitLive.unlockAudio) root.FitLive.unlockAudio();
      const row = root.FitLive.logSet();
      if (!row) { toast('יש להזין משקל, חזרות או זמן'); return; }
      haptic();
      if (row.pr) toast('שיא חדש! ⭐');
      render();
      return;
    }
    if (action === 'live-undo') { root.FitLive.undoLastSet(); render(); return; }
    if (action === 'skip-rest') {
      if (root.FitLive.commitRest) root.FitLive.commitRest();
      else root.FitLive.cancelRest();
      render();
      return;
    }
    // ---------- quick log ----------
    if (action === 'ql-parse') {
      const q = qlState();
      const ta = document.getElementById('ql-text');
      q.text = ta ? ta.value : q.text;
      if (!String(q.text || '').trim()) { toast('כתבו מה אכלתם'); return; }
      q.search = null;
      q.busy = true;
      render();
      root.FitFood.parseFoodText(q.text).then(function (items) {
        q.busy = false;
        q.items = (q.items || []).filter(function (it) { return it.fromCode; }).concat(items);
        render();
        if (items.some(function (it) { return it.unmatched; })) toast('חלק לא זוהה · אפשר לחפש במאגר המוצרים');
      });
      return;
    }
    if (action === 'ql-clear') { ui.quick = null; render(); return; }
    if (action === 'ql-step') {
      const q = qlState();
      const i = Number(btn.dataset.i);
      const it = q.items && q.items[i];
      if (!it || it.unmatched) return;
      const g = Number(it.grams) || 0;
      const food = it.dbId && root.FitFood.byId ? root.FitFood.byId[it.dbId] : null;
      const unit = food && food.u && food.u.g ? food.u.g : (food && food.pc ? food.pc : (Number(it.servingG) > 0 ? Number(it.servingG) : 0));
      const step = unit && unit <= 250 ? unit : (g >= 200 ? 25 : 10);
      const next = Math.max(step, g + Number(btn.dataset.d) * step);
      q.items[i] = root.FitFood.rescale(it, next);
      render();
      return;
    }
    if (action === 'ql-srv') {
      const q = qlState();
      const i = Number(btn.dataset.i);
      const it = q.items && q.items[i];
      const g = Number(btn.dataset.g);
      if (!it || it.unmatched || !(g > 0)) return;
      q.items[i] = root.FitFood.rescale(it, g);
      haptic(8);
      render();
      return;
    }
    if (action === 'nut-adj-clear') {
      const date = btn.dataset.date;
      const prev = Store.clearNutritionAdjust(date);
      if (prev) toastUndo('ההזנה הידנית אופסה', function () { Store.restoreNutritionAdjust(date, prev); });
      return;
    }
    if (action === 'ql-del') {
      const q = qlState();
      q.items.splice(Number(btn.dataset.i), 1);
      q.search = null;
      render();
      return;
    }
    if (action === 'ql-search') {
      const q = qlState();
      const i = Number(btn.dataset.i);
      const it = q.items[i];
      if (!it) return;
      q.search = { i: i, loading: true };
      render();
      root.FitFood.searchProducts(it.query || it.text).then(function (results) {
        if (q.search && q.search.i === i) { q.search = { i: i, results: results }; render(); }
      }).catch(function () {
        if (q.search && q.search.i === i) { q.search = { i: i, error: 'המאגר לא זמין כרגע. נסו שוב עוד רגע.' }; render(); }
      });
      return;
    }
    if (action === 'ql-pick') {
      const q = qlState();
      const i = Number(btn.dataset.i);
      const r = q.search && q.search.results && q.search.results[Number(btn.dataset.r)];
      if (r) q.items[i] = r;
      q.search = null;
      render();
      return;
    }
    if (action === 'ql-barcode') { const q = qlState(); q.barcode = !q.barcode; render(); return; }
    if (action === 'ql-off') {
      const q = qlState();
      const t = btn.dataset.q || qlSearchText(q.text);
      if (!t) return;
      q.off = { q: t, loading: true };
      refreshQlSugg();
      root.FitFood.searchProducts(t).then(function (results) {
        if (q.off && q.off.q === t) { q.off = { q: t, results: results }; refreshQlSugg(); }
      }).catch(function () {
        if (q.off && q.off.q === t) { q.off = { q: t, error: 'Open Food Facts לא זמין כרגע. נסו שוב עוד רגע.' }; refreshQlSugg(); }
      });
      return;
    }
    if (action === 'ql-sugg-pick') {
      const q = qlState();
      const s0 = (ui.qlSugg || [])[Number(btn.dataset.k)];
      if (!s0) return;
      q.items.push(Object.assign({}, s0.item));
      q.text = '';
      q.off = null;
      const ta = document.getElementById('ql-text');
      if (ta) ta.value = '';
      render();
      return;
    }
    if (action === 'ql-past-log') {
      const s0 = (ui.qlSugg || [])[Number(btn.dataset.k)];
      if (!s0) return;
      const rows = Store.addFoodLog(btn.dataset.date || ui.nutritionDate || E.todayISO(), [Object.assign({}, s0.item)]);
      haptic(14);
      if (rows[0]) toastUndo('נוסף: ' + String(rows[0].name || rows[0].label).replace(/\s*·.*$/, ''), function () { Store.undoFoodLogAdd([rows[0].id]); });
      return;
    }
    if (action === 'ql-code-go') {
      const q = qlState();
      const el = document.getElementById('ql-code');
      q.code = el ? el.value : q.code;
      const ta = document.getElementById('ql-text');
      if (ta) q.text = ta.value;
      const code = String(q.code || '').replace(/\D/g, '');
      if (!root.FitFood.validBarcode(code)) { toast('ברקוד לא תקין · 8 או 13 ספרות מתחת לפסים'); return; }
      barcodeToLog(code);
      return;
    }
    if (action === 'ql-add') {
      const q = qlState();
      const date = btn.dataset.date || ui.nutritionDate || E.todayISO();
      const items = q.items;
      ui.quick = null;
      const rows = Store.addFoodLog(date, items);
      render();
      haptic(14);
      // v55: «1 פריטים» → the name; and one undo for the whole addition
      if (!rows.length) return;
      const what = rows.length === 1 ? String(rows[0].name || rows[0].label).replace(/\s*·.*$/, '') : rows.length + ' פריטים';
      toastUndo('נוסף ליומן: ' + what, function () { Store.undoFoodLogAdd(rows.map(function (r) { return r.id; })); });
      return;
    }
    if (action === 'home-log-food') {
      setTab('nutrition');
      setTimeout(function () { const t = document.getElementById('ql-text'); if (t) { t.scrollIntoView({ block: 'center' }); try { t.focus(); } catch (e) { /* ignore */ } } }, 60);
      return;
    }
    if (action === 'rest-alert') {
      Store.updateSettings({ restAlert: btn.dataset.mode });
      if (btn.dataset.mode === 'sound' || btn.dataset.mode === 'both') { if (root.FitLive && root.FitLive.unlockAudio) root.FitLive.unlockAudio(); }
      haptic(8);
      render();
      return;
    }
    if (action === 'menu-off' || action === 'menu-on') {
      Store.updateSettings({ menuOff: action === 'menu-off' });
      toast(action === 'menu-off' ? 'התפריט הוסתר · אפשר להפעיל שוב בתחתית' : 'התפריט מוצג');
      render();
      return;
    }
    if (action === 'sm-manage') { ui.smManage = !ui.smManage; render(); return; }
    if (action === 'sm-log') {
      const rows = Store.logSavedMeal(btn.dataset.id, btn.dataset.date || ui.nutritionDate || E.todayISO());
      haptic(14);
      render();
      if (rows.length) toastUndo('נוסף ליומן: ' + rows.length + ' פריטים', function () { Store.undoFoodLogAdd(rows.map(function (r) { return r.id; })); });
      return;
    }
    if (action === 'sm-del') {
      const row = Store.deleteSavedMeal(btn.dataset.id);
      render();
      if (row) toastUndo('נמחקה «' + row.name + '»', function () { Store.restoreSavedMeal(row); });
      return;
    }
    if (action === 'sm-save') { openModal('save-meal', { src: btn.dataset.src, date: btn.dataset.date || ui.nutritionDate || E.todayISO() }); return; }
    if (action === 'sm-save-go') {
      const p = (ui.modal && ui.modal.props) || {};
      const items = p.src === 'ql' ? (qlState().items || []).filter(function (it) { return !it.unmatched; }) : (Store.listFoodLog(p.date) || []);
      const picked = items.filter(function (it, i) { const c = document.querySelector('[data-sm-pick="' + i + '"]'); return !c || c.checked; });
      const nameEl = document.getElementById('sm-name');
      const row = Store.saveMeal(nameEl ? nameEl.value : '', picked);
      if (!row) { toast('בחרו לפחות פריט אחד'); return; }
      closeModal();
      toast('נשמרה «' + row.name + '» · לחיצה אחת להוספה');
      render();
      return;
    }
    if (action === 'copy-yesterday') {
      const date = btn.dataset.date || ui.nutritionDate || E.todayISO();
      const rows = Store.copyFoodLog(E.addDays(date, -1), date);
      haptic(14);
      render();
      if (rows.length) toastUndo('הועתקו ' + rows.length + ' פריטים מאתמול', function () { Store.undoFoodLogAdd(rows.map(function (r) { return r.id; })); });
      return;
    }
    if (action === 'ql-recent') {
      const src = (Store.getState().foodLog || []).find(function (r) { return r.id === btn.dataset.id; });
      if (!src) return;
      Store.addFoodLog(btn.dataset.date || ui.nutritionDate || E.todayISO(), [src]);
      haptic(14);
      toast('נוסף: ' + (src.label || src.name));
      return;
    }
    if (action === 'ql-remove') {
      const id = btn.dataset.id;
      const row = Store.removeFoodLog(id);
      if (row) {
        haptic();
        toastUndo('נמחק', function () {
          if (Store.restoreFoodLog) Store.restoreFoodLog(id);
        }, function () {
          if (root.FitSync && FitSync.syncNow && FitSync.status && FitSync.status().signedIn) FitSync.syncNow().catch(function () {});
        });
      }
      return;
    }
    if (action === 'ql-fav') {
      const src = (Store.getState().foodLog || []).find(function (r) { return r.id === btn.dataset.id; });
      if (!src) return;
      const name = src.label || src.name;
      if (Store.findLibrary(src) || Store.listFoods().some(function (f) { return f.name === name; })) { toast('כבר בספרייה'); return; }
      Store.saveToLibrary(Object.assign({}, src, { name: src.name || name }), { revive: true, uses: 1 });
      toast('נשמר בספרייה · לחיצה אחת להוספה');
      return;
    }
    if (/^wc-/.test(action) && wcAction(action, btn)) return;
    if (/^(prog-|tpl-prog|move-tpl)/.test(action) && progAction(action, btn)) return;
    // ---------- menu chat + memory card ----------
    if (action === 'mc-open' || action === 'wiz-start') {
      closeModal();
      ui.menuChat = true;
      ui.tab = 'nutrition';
      ui.mcSeen = null;
      ui.mcFollow = false;
      ui.mcStartChanges = MCx() && MCx().activeChanges ? MCx().activeChanges() : 0;
      ui.mcStartMenu = MCx() ? JSON.stringify(MCx().currentMeals() || null) : '';
      render();
      try { window.scrollTo(0, 0); } catch (e) { /* ignore */ }
      return;
    }
    if (action === 'mc-close') {
      // v52: «סיום» lands on today's menu, with a word if it changed
      const M = MCx();
      const changed = !!M && JSON.stringify(M.currentMeals() || null) !== ui.mcStartMenu;
      document.body.classList.remove('mc-typing');
      ui.menuChat = false;
      ui.nutritionDate = E.todayISO();
      render();
      const sec = document.getElementById('today-menu');
      try {
        if (sec) window.scrollTo(0, Math.max(0, window.scrollY + sec.getBoundingClientRect().top - 12));
      } catch (e) { /* ignore */ }
      if (changed) toast(M.todayLocked && M.todayLocked() ? 'התפריט עודכן · יחול ממחר' : 'התפריט עודכן');
      return;
    }
    if (action === 'mc-toggle') { ui.mcOpen = !(ui.mcOpen !== false); render(); return; }
    if (action === 'mc-more') { ui.mcMore = !ui.mcMore; render(); return; }
    if (ui.mcMore && /^mc-(undo|undo-all|new|fresh)$/.test(action)) { ui.mcMore = false; render(); }
    if (action === 'mc-send') {
      const ta = document.getElementById('mc-input');
      const txt = ta ? String(ta.value || '').trim() : '';
      if (!txt) { toast('כתוב משהו'); return; }
      ui.mcDraft = '';
      sendMenuChat(txt);
      return;
    }
    if (action === 'mc-chip') { sendMenuChat(btn.dataset.text || ''); return; }
    if (action === 'mc-fresh') {
      openModal('confirm', {
        title: 'תפריט חדש מאפס',
        message: 'השיחה תתחיל מחדש והזיכרון נשמר. אפשר לחזור לתפריט הנוכחי עם «ביטול כל השינויים».',
        okLabel: 'בנה תפריט חדש',
        onOk: function () { closeModal(); sendMenuChat('תבנה לי תפריט חדש מאפס', { fresh: true }); }
      });
      return;
    }
    if (action === 'mc-new') {
      // v53: start the conversation over; the menu and the memory stay
      openModal('confirm', {
        title: 'שיחה חדשה',
        message: 'ההודעות הקודמות יימחקו ולא יישלחו יותר ל-AI. התפריט והזיכרון נשארים כמו שהם.',
        okLabel: 'התחל שיחה חדשה',
        cancelLabel: 'להשאיר',
        onOk: function () { closeModal(); ui.mcSeen = null; if (MCx() && MCx().newConversation()) toast('התחלנו שיחה חדשה'); }
      });
      return;
    }
    if (action === 'mc-add-product') {
      const M = MCx();
      const msg = M ? M.messages().find(function (x) { return x.id === btn.dataset.id; }) : null;
      const miss = msg && msg.missing && msg.missing[0];
      openModal('add-product', { draft: { name: miss ? miss.phrase : '', un: 'מנה', g: '', k: '', p: '', c: '', f: '', kind: '', code: '' }, ask: msg ? msg.ask4 || '' : '' });
      return;
    }
    if (action === 'prod-lookup') {
      const d = prodDraft();
      if (!d) return;
      readProdForm(d);
      const code = String(d.code || '').replace(/\D/g, '');
      if (code.length < 8) { toast('מספר הברקוד מתחת לפס, 8–13 ספרות'); return; }
      toast('מחפש…');
      root.FitFood.lookupBarcode(code).then(function (item) {
        if (!item || !item.per100) { toast('הברקוד לא נמצא · אפשר למלא מהתווית'); return; }
        const cur = prodDraft();
        if (!cur) return;
        const r1 = function (v) { return Math.round((Number(v) || 0) * 10) / 10; };
        Object.assign(cur, { name: item.name, g: item.servingG || item.grams || 100, un: item.unit || cur.un || 'מנה', k: Math.round(item.per100.k), p: r1(item.per100.p), c: r1(item.per100.c), f: r1(item.per100.f), code: code });
        render();
      }).catch(function () { toast('המאגר לא זמין כרגע · אפשר למלא מהתווית'); });
      return;
    }
    if (action === 'scan-open') {
      const target = btn.dataset.target || 'ql';
      if (target === 'prod') {
        const d = prodDraft();
        if (d) readProdForm(d);
        openScan('prod', { prodProps: ui.modal && ui.modal.props });
      } else openScan(target);
      return;
    }
    if (action === 'scan-type') { setScanStage('typing'); return; }
    if (action === 'scan-again') { const p = scanProps(); if (p) setScanStage(root.FitScan && root.FitScan.supported() ? 'camera' : 'unsupported', { code: '' }); return; }
    if (action === 'scan-retry') { const p = scanProps(); if (p) scanFound(p.code); return; }
    if (action === 'scan-code-go') {
      const el = document.getElementById('scan-code');
      const p = scanProps();
      if (!p) return;
      p.stage = 'typing';
      scanFound(el ? el.value : '');
      return;
    }
    if (action === 'prod-new') {
      openModal('add-product', { draft: { name: btn.dataset.name || '', un: 'מנה', g: '', k: '', p: '', c: '', f: '', kind: '', code: btn.dataset.code || '' }, ask: '', then: btn.dataset.then || '' });
      return;
    }
    if (action === 'prod-save') {
      const d = prodDraft();
      if (!d) return;
      readProdForm(d);
      const editId = ui.modal.props.editId;
      if (editId) {
        const nm = String(d.name || '').trim();
        const per100 = { k: d.k, p: d.p, c: d.c, f: d.f };
        if (!nm || d.k === '' || d.p === '' || !(Number(d.k) >= 0)) { toast('חסר שם או ערך תזונתי (ל-100 גרם)'); return; }
        const row = Store.editLibraryFood(editId, { name: nm, unit: d.un, grams: d.g, per100: per100, code: String(d.code || '').replace(/\D/g, ''), tags: d.kind ? [d.kind] : [] });
        closeModal();
        toast(row ? 'נשמר: ' + row.name : 'המאכל לא נמצא');
        return;
      }
      const food = MCx() ? MCx().addProduct({ name: d.name, un: d.un, g: d.g, k: d.k, p: d.p, c: d.c, f: d.f, code: d.code, tags: d.kind ? [d.kind] : [] }) : null;
      if (!food) { toast('חסר שם או ערך תזונתי (ל-100 גרם)'); return; }
      const ask = ui.modal.props.ask;
      const then = ui.modal.props.then;
      closeModal();
      if (then === 'ql') {
        const row = Store.findLibrary({ fid: food.id }) || Store.findLibrary({ name: food.name });
        if (row) { qlState().items.push(Store.libraryItem(row)); render(); }
      }
      if (ask && ui.menuChat) { ui.mcDraft = ask; render(); }
      toast('נוסף למוצרים שלי' + (ask && ui.menuChat ? ' · שלח שוב את הבקשה' : ''));
      return;
    }
    if (action === 'prod-remove') {
      if (MCx() && MCx().removeProduct(btn.dataset.id)) { toast('המוצר הוסר'); render(); }
      return;
    }
    if (action === 'mc-retry') { if (MCx()) MCx().retry(btn.dataset.id); return; }
    if (action === 'mc-basic') { if (MCx()) { MCx().applyBasic(); toast('נבנה תפריט בסיסי בלי AI'); } return; }
    if (action === 'mc-undo') {
      const r = MCx() ? MCx().undoChange(btn.dataset.id) : { ok: false };
      toast(r.ok ? (r.partial ? 'בוטל חלקית: חלק מהארוחות שונו שוב אחר כך' : 'השינוי בוטל') : 'אי אפשר לבטל: הארוחות האלה שונו שוב אחר כך');
      return;
    }
    if (action === 'mc-undo-slot') {
      const r = MCx() && MCx().undoSlot ? MCx().undoSlot(btn.dataset.id, btn.dataset.slot) : { ok: false };
      toast(r.ok ? btn.dataset.slot + ': חזר למה שהיה' : 'אי אפשר לבטל: הארוחה הזו שונתה שוב אחר כך');
      return;
    }
    if (action === 'mc-undo-all') {
      // v52: ask first; this throws away every change from the conversation
      openModal('confirm', {
        title: 'לבטל את כל השינויים?',
        message: 'התפריט יחזור למה שהיה לפני השיחה. ההודעות והזיכרון נשארים.',
        okLabel: 'כן, לבטל הכל',
        cancelLabel: 'להשאיר',
        danger: true,
        onOk: function () { closeModal(); if (MCx() && MCx().undoAll()) toast('התפריט חזר למה שהיה לפני השיחה'); }
      });
      return;
    }
    if (action === 'mc-mem-undo') { if (MCx() && MCx().undoMemory(btn.dataset.id)) toast('הזיכרון חזר למה שהיה'); return; }
    if (action === 'mem-toggle') { leaveMemoryText(); if (ui.memOpen) saveMemoryDraft(); ui.memOpen = !ui.memOpen; render(); return; }
    if (action === 'mem-cancel') { leaveMemoryText(); ui.memDraft = null; render(); return; }
    if (action === 'mem-save') { leaveMemoryText(); if (!saveMemoryDraft()) toast('נשמר'); render(); return; }
    if (action === 'meal-toggle') {
      ui.mealOpen = ui.mealOpen || {};
      ui.mealOpen[btn.dataset.key] = !ui.mealOpen[btn.dataset.key];
      haptic(8);
      render();
      return;
    }
    if (action === 'pick-swap-alt') {
      const sm = ui.swapMeal;
      const alt = sm && sm.alts && sm.alts[Number(btn.dataset.idx)];
      if (alt && sm) {
        Store.replaceDayMealFood(sm.date, sm.mealId, sm.foodId, alt);
        toast('המאכל הוחלף להיום בלבד');
      }
      ui.swapMeal = null;
      closeModal();
      return;
    }
    if (action === 'use-food') {
      // v54: a row in the day's log (visible, deletable), with undo
      const food = Store.getFood(btn.dataset.id);
      if (!food) return;
      const rows = Store.addFoodLog(btn.dataset.date || ui.nutritionDate || E.todayISO(), [Store.libraryItem(food)]);
      haptic(14);
      if (rows[0]) toastUndo('נוסף: ' + food.name, function () { Store.undoFoodLogAdd([rows[0].id]); });
      return;
    }
    if (action === 'edit-food') {
      const existing = btn.dataset.id ? Store.getFood(btn.dataset.id) : null;
      // v55: a food with a serving weight is edited per 100 g + serving
      const li = existing && Number(existing.grams) > 0 ? Store.libraryItem(existing) : null;
      if (li && li.per100) {
        const pr = li.per100;
        const kind = (existing.tags || []).find(function (t) { return t === 'dairy' || t === 'meat'; }) || '';
        openModal('add-product', { editId: existing.id, draft: { name: existing.name, un: existing.unit || 'מנה', g: existing.grams, k: pr.k, p: pr.p, c: pr.c, f: pr.f, kind: kind, code: existing.code || '' }, ask: '', then: '' });
        return;
      }
      openModal('food', { food: existing || { name: '', protein: '', calories: '', carbs: '', fat: '' } });
      return;
    }
    if (action === 'save-food') {
      const name = (document.getElementById('food-name') || {}).value || '';
      if (!String(name).trim()) { toast('יש להזין שם'); return; }
      const payload = {
        name: String(name).trim(),
        protein: Number((document.getElementById('food-protein') || {}).value || 0),
        calories: Number((document.getElementById('food-calories') || {}).value || 0),
        carbs: (document.getElementById('food-carbs') || {}).value,
        fat: (document.getElementById('food-fat') || {}).value
      };
      // v54: the serving weight (optional) → per-100 g values follow
      const g = Math.round(Number((document.getElementById('food-grams') || {}).value) || 0);
      if (g > 0) {
        const per = function (v) { return Math.round((Number(v) || 0) / g * 1000) / 10; };
        payload.grams = g;
        payload.per100 = { k: Math.round(payload.calories / g * 100), p: per(payload.protein), c: per(payload.carbs), f: per(payload.fat) };
      } else { payload.grams = 0; payload.per100 = null; }
      const existing = ui.modal && ui.modal.props && ui.modal.props.food && ui.modal.props.food.id;
      if (existing) Store.updateFood(existing, payload);
      else Store.addFood(payload);
      closeModal();
      toast('המאכל נשמר');
      return;
    }
    if (action === 'delete-food') {
      const id = btn.dataset.id;
      openModal('confirm', {
        title: 'מחיקת מאכל',
        message: 'למחוק את המאכל מהספרייה?',
        danger: true,
        okLabel: 'מחיקה',
        onOk: function () { Store.deleteFood(id); closeModal(); toast('נמחק'); }
      });
      return;
    }
    if (action === 'muscle-info') {
      const load = E.weekMuscleLoad(state());
      const m = (load.muscles || []).find(function (x) { return x.id === btn.dataset.muscle; });
      if (m) toast(m.label + ' · ' + (Math.round(m.sets * 10) / 10) + ' סטים השבוע');
      return;
    }
    if (action === 'enter-demo') {
      ui.suppressCeleb = true;
      Store.enterDemoMode();
      snapshotXP();
      ui.suppressCeleb = false;
      ui.exerciseName = null;
      if (window.FitPhotos) FitPhotos.close();
      revokePhotoUrls();
      ui.photoList = null;
      toast('נטענו נתוני דמו');
      setTab('home');
      return;
    }
    if (action === 'exit-demo') {
      ui.suppressCeleb = true;
      Store.exitDemoMode();
      snapshotXP();
      ui.suppressCeleb = false;
      ui.exerciseName = null;
      if (window.FitPhotos) FitPhotos.close();
      revokePhotoUrls();
      ui.photoList = null;
      toast('חזרתם לנתונים האמיתיים');
      setTab('home');
      return;
    }
    if (action === 'open-exercise') {
      openExercise(btn.dataset.name, ui.tab);
      return;
    }
    if (action === 'close-exercise') { closeExercise(); return; }
    if (action === 'ex-sort') {
      ui.exerciseSort = btn.dataset.sort || 'recent';
      render();
      return;
    }
    if (action === 'pick-ex') {
      applyLast(Number(btn.dataset.index), btn.dataset.name, false);
      return;
    }
    if (action === 'copy-last') {
      applyLast(Number(btn.dataset.index), btn.dataset.name, true);
      return;
    }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'dismiss-install') {
      try { localStorage.setItem(C.INSTALL_DISMISS_KEY, '1'); } catch (e) { /* ignore */ }
      render();
      return;
    }
    if (action === 'open-workout') {
      openModal('workout', {
        draft: {
          id: '',
          date: E.todayISO(),
          type: 'chest',
          customType: '',
          exercises: [{ name: '', sets: '', reps: '', weight: '' }],
          duration: '',
          notes: ''
        }
      });
      return;
    }
    if (action === 'edit-workout') {
      const w = Store.getWorkout(btn.dataset.id);
      if (!w) return;
      openModal('workout', {
        draft: {
          id: w.id,
          date: w.date,
          type: w.type,
          customType: w.customType || '',
          exercises: (w.exercises && w.exercises.length) ? w.exercises.map(function (e) { return Object.assign({}, e, { _o: { sets: e.sets, reps: e.reps, weight: e.weight, secs: e.secs } }); }) : [{ name: '', sets: '', reps: '', weight: '' }],
          duration: w.duration || '',
          notes: w.notes || ''
        }
      });
      return;
    }
    if (action === 'draft-type') {
      collectWorkoutDraftFromDom();
      workoutDraft().type = btn.dataset.type;
      renderOverlay();
      return;
    }
    if (action === 'add-ex') {
      collectWorkoutDraftFromDom();
      workoutDraft().exercises.push({ name: '', sets: '', reps: '', weight: '' });
      renderOverlay();
      return;
    }
    if (action === 'remove-ex') {
      collectWorkoutDraftFromDom();
      workoutDraft().exercises.splice(Number(btn.dataset.index), 1);
      if (!workoutDraft().exercises.length) workoutDraft().exercises.push({ name: '', sets: '', reps: '', weight: '' });
      renderOverlay();
      return;
    }
    if (action === 'save-workout') { saveWorkout(); return; }
    if (action === 'confirm-delete-workout') {
      const id = workoutDraft() && workoutDraft().id;
      pushWorkoutDelete(id);
      closeModal();
      return;
    }
    if (action === 'open-weight') {
      const today = E.todayISO();
      const existing = s.weights.find(function (w) { return w.date === today; });
      openModal('weight', { date: today, weight: existing ? existing.weight : (Store.latestWeight() ? Store.latestWeight().weight : '') });
      return;
    }
    if (action === 'save-weight') { saveWeight(); return; }
    if (action === 'open-metrics') {
      openModal('metrics', { date: btn.dataset.date || ui.nutritionDate || E.todayISO() });
      return;
    }
    if (action === 'save-metrics') { saveMetrics(); return; }
    if (action === 'bump-protein') { bump(btn.dataset.date, 'protein', Number(btn.dataset.delta)); return; }
    if (action === 'bump-water') {
      const v = vesselOf(s);
      const sign = Number(btn.dataset.delta) >= 0 ? 1 : -1;
      bump(btn.dataset.date, 'water', sign * v.ml);
      return;
    }
    if (action === 'add-water-ml') {
      const input = document.getElementById('water-partial-ml');
      const ml = Number(input && input.value);
      if (!(ml > 0)) { toast('הזינו כמות במ״ל'); return; }
      bump(btn.dataset.date, 'water', ml);
      if (input) input.value = '';
      toast('נוספו ' + ml + ' מ״ל');
      return;
    }
    if (action === 'set-water') {
      const cur = Store.getNutrition(btn.dataset.date);
      const v = vesselOf(s);
      const units = Number(btn.dataset.value);
      const asMl = Math.round(units * v.ml);
      const current = cur ? (Number(cur.water) || 0) : 0;
      const filled = Math.floor((current + 0.001) / v.ml);
      const next = filled === units ? Math.round((units - 1) * v.ml) : asMl;
      Store.upsertNutrition(btn.dataset.date, { water: Math.max(0, next) });
      return;
    }
    if (action === 'set-water-vessel') {
      const kind = btn.dataset.kind === 'bottle' ? 'bottle' : 'cup';
      const presets = (C.WATER_VESSEL_PRESETS || {})[kind] || [];
      const curMl = Number(s.settings.waterVesselMl) || 0;
      const ml = presets.indexOf(curMl) >= 0 ? curMl : (presets[kind === 'bottle' ? 0 : 1] || (kind === 'bottle' ? 500 : 250));
      Store.updateSettings({ waterVessel: kind, waterVesselMl: ml, waterInMl: true });
      return;
    }
    if (action === 'set-vessel-ml') {
      const ml = Math.max(50, Number(btn.dataset.ml) || 0);
      Store.updateSettings({ waterVesselMl: ml, waterInMl: true });
      return;
    }
    if (action === 'vessel-custom') {
      const input = document.querySelector('[data-action="setting-vessel-ml"]');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (action === 'step-water-goal') {
      const cur = E.waterTarget(s);
      const next = Math.max(250, Math.min(8000, cur + Number(btn.dataset.delta)));
      Store.setTarget('water', 'manual', next);
      return;
    }
    if (action === 'shift-day') {
      const next = E.addDays(ui.nutritionDate || E.todayISO(), Number(btn.dataset.delta));
      if (next > E.todayISO()) return;
      ui.nutritionDate = next;
      render();
      return;
    }
    if (action === 'step-setting') {
      const key = btn.dataset.key;
      const cur = Number(s.settings[key]) || 0;
      const min = key === 'weeklyWorkoutTarget' ? 1 : 1;
      const max = key === 'weeklyWorkoutTarget' ? 14 : 20;
      const next = Math.min(max, Math.max(min, cur + Number(btn.dataset.delta)));
      const patch = {};
      patch[key] = next;
      Store.updateSettings(patch);
      return;
    }
    if (action === 'export') { exportData(); return; }
    if (action === 'import') {
      const input = document.getElementById('import-file');
      if (input) input.click();
      return;
    }
    if (action === 'confirm-clear') {
      openModal('confirm', {
        title: Store.isDemoMode() ? 'מחיקת נתוני הדמו' : 'מחיקת כל הנתונים',
        message: Store.isDemoMode()
          ? 'יימחקו רק נתוני הדמו מהמכשיר. הנתונים האמיתיים יישארו כמו שהם.'
          : 'כל האימונים, התזונה, המשקל והמדדים יימחקו מהמכשיר הזה. היעדים יחזרו לברירת המחדל.',
        danger: true,
        okLabel: 'מחיקה',
        onOk: function () {
          Store.clearAll();
          if (window.FitPhotos) FitPhotos.clearAll();
          revokePhotoUrls();
          ui.photoList = [];
          closeModal();
          toast('הנתונים נמחקו');
        }
      });
      return;
    }

    if (action === 'confirm-cancel') {
      const fn = ui.modal && ui.modal.props && ui.modal.props.onCancel;
      if (fn) fn();
      else closeModal();
      return;
    }
    if (action === 'confirm-ok') {
      const fn = ui.modal && ui.modal.props && ui.modal.props.onOk;
      if (fn) fn();
      return;
    }
    if (action === 'badge-info') {
      openModal('badge', { id: btn.dataset.id });
      return;
    }
    if (action === 'hm-day') {
      const iso = btn.dataset.date;
      if (!iso || iso > E.todayISO()) return;
      const w = E.workoutsOn(s, iso);
      const n = E.nutritionOn(s, iso);
      const bits = [E.formatDayLong(iso)];
      if (w.length) bits.push(w.length + ' אימונים');
      if (n) bits.push((Number(n.protein) || 0) + ' גרם חלבון');
      toast(bits.join(' · '));
      return;
    }
  }

  function onChange(ev) {
    const el = ev.target;
    if (!el) return;
    if (el.id === 'mem-text') {
      // v50: save in place a moment after blur, without re-rendering under the
      // finger (the tap that blurred it must still land on its button), and
      // without pulling focus back into the textarea.
      clearTimeout(ui.memSaveT);
      ui.memSaveT = setTimeout(saveMemoryInPlace, 250);
      return;
    }
    if (el.dataset && el.dataset.repGrams != null && repState()) {
      const r = repState(); const i = Number(el.dataset.repGrams); const g = Number(el.value);
      if (r.items[i] && g > 0) { r.items[i] = root.FitFood.rescale(r.items[i], g); render(); }
      return;
    }
    if (el.dataset && el.dataset.logGrams != null) {
      const g = Number(el.value);
      if (!(g > 0) || !Store.updateFoodLogGrams) { render(); return; }
      const row = Store.updateFoodLogGrams(el.dataset.logGrams, g);
      if (row) { toast('עודכן: ' + (row.label || row.name)); render(); }
      return;
    }
    if (el.dataset && el.dataset.qlGrams != null && ui.quick) {
      const i = Number(el.dataset.qlGrams);
      const it = ui.quick.items[i];
      if (it && !it.unmatched && Number(el.value) > 0) {
        ui.quick.items[i] = root.FitFood.rescale(it, Number(el.value));
        render();
      }
      return;
    }
    if (el.dataset.liveTarget) {
      if (!root.FitLive || !root.FitLive.editSessionTarget) return;
      const patch = {};
      if (el.dataset.liveTarget === 'repsRange') {
        const raw = String(el.value || '').trim();
        const m = raw.match(/^(\d+)\s*[-–—]\s*(\d+)$/) || raw.match(/^(\d+)$/);
        if (!m) return;
        patch.repsMin = Number(m[1]);
        patch.repsMax = Number(m[2] || m[1]);
        patch.targetReps = patch.repsMin;
      } else {
        patch[el.dataset.liveTarget] = el.value;
      }
      const sess = root.FitLive.getSession();
      root.FitLive.editSessionTarget(sess ? sess.currentEx : 0, patch);
      render();
      return;
    }
    if (el.dataset.setRest != null) {
      if (root.FitLive && root.FitLive.setSetRest) {
        root.FitLive.setSetRest(Number(el.dataset.ex), Number(el.dataset.set), el.value);
      }
      render();
      return;
    }
    if (el.id === 'import-file' && el.files && el.files[0]) {
      const file = el.files[0];
      el.value = '';
      openModal('confirm', {
        title: 'ייבוא נתונים',
        message: 'הייבוא יחליף את כל הנתונים השמורים במכשיר. להמשיך?',
        danger: true,
        okLabel: 'ייבוא',
        onOk: function () { importFile(file); }
      });
      return;
    }
    if (el.id === 'photo-file' && el.files && el.files[0]) {
      const file = el.files[0];
      el.value = '';
      if (!window.FitPhotos) return;
      const poseEl = document.getElementById('photo-pose');
      const dateEl = document.getElementById('photo-date');
      toast('מכווץ ושומר…');
      FitPhotos.addPhoto({ pose: poseEl ? poseEl.value : 'front', date: dateEl ? dateEl.value : E.todayISO() }, file)
        .then(function () { toast('התמונה נשמרה'); loadPhotos(true); })
        .catch(function () { toast('שמירת התמונה נכשלה'); });
      return;
    }
    if (el.dataset.action === 'compare-slider') {
      ui.comparePos = Number(el.value) || 0;
      const wrap = document.getElementById('compare-slider');
      if (wrap) wrap.style.setProperty('--pos', ui.comparePos + '%');
      return;
    }
    if (el.dataset.action === 'notify-setting') {
      const key = el.dataset.key;
      const val = el.value;
      if (!window.FitNotify || !key) return;
      const patch = {};
      if (key === 'lowHpThreshold') patch[key] = Math.max(10, Math.min(90, Number(val) || 50));
      else patch[key] = val;
      FitNotify.patchNotifications(patch);
      return;
    }
    if (el.dataset.action === 'profile-field') {
      const key = el.dataset.key;
      const num = Number(el.value);
      if (key === 'activity') { if (el.value) Store.setProfile({ activity: el.value }); render(); return; }
      if (key === 'age') {
        if (num >= 14 && num <= 90) Store.setProfile({ birthYear: new Date().getFullYear() - Math.round(num) });
        else toast('גיל בין 14 ל-90');
      } else if (key === 'heightCm') {
        if (num >= 120 && num <= 230) Store.setProfile({ heightCm: Math.round(num) });
        else toast('גובה בין 120 ל-230 ס״מ');
      } else if (key === 'weightKg') {
        if (num >= 30 && num <= 300) Store.setProfileWeight(num);
        else toast('משקל בין 30 ל-300 ק״ג');
      }
      render();
      return;
    }
    if (el.dataset.action === 'target-input') {
      const key = el.dataset.key;
      const num = Number(el.value);
      if (el.value === '') Store.setTarget(key, 'auto');
      else if (Number.isFinite(num) && num > 0) Store.setTarget(key, 'manual', num);
      render();
      return;
    }
    if (el.dataset.action === 'setting-vessel-ml') {
      const ml = Math.max(50, Math.round(Number(el.value) || 0));
      if (!(ml >= 50)) return;
      Store.updateSettings({ waterVesselMl: ml, waterInMl: true });
      return;
    }
    if (el.dataset.action === 'setting') {
      const key = el.dataset.key;
      let val = el.value;
      if ((key === 'dailyCalorieTarget' || key === 'dailyCarbTarget' || key === 'dailyFatTarget') && val === '') {
        const patch = {};
        patch[key] = '';
        Store.updateSettings(patch);
        return;
      }
      if (key === 'displayName') {
        Store.updateSettings({ displayName: val });
        return;
      }
      const num = Number(val);
      // v51: an empty/invalid/zero required target is rejected and the field
      // shows the saved value again (before, '' saved a protein target of 0)
      if (val === '' || !Number.isFinite(num) || num < 0 || (key === 'dailyProteinTarget' && num <= 0)) { render(); return; }
      const patch = {};
      patch[key] = key === 'restTargetSec' ? Math.max(15, Math.min(600, Math.round(num))) : num;
      Store.updateSettings(patch);
      return;
    }
    if (el.dataset.draft || el.dataset.ex != null) syncDraftFromInput(el);
  }

  function parseHash() {
    const h = (location.hash || '#/home').replace(/^#\/?/, '');
    const parts = h.split('/');
    const tab = parts[0] || 'home';
    if (tab === 'exercise') {
      ui.exerciseName = decodeURIComponent(parts.slice(1).join('/') || '');
      if (!ui.tab || ui.tab === 'home') ui.tab = 'progress';
      return;
    }
    ui.exerciseName = null;
    ui.view = null;
    if (tab === 'summary') {
      ui.tab = 'progress';
      ui.view = 'summary';
      ui.summaryStart = parts[1] || null;
      return;
    }
    if (tab === 'body') {
      ui.tab = 'progress';
      ui.view = 'body';
      loadPhotos();
      return;
    }
    ui.summaryStart = null;
    if (tab === 'live') {
      ui.tab = 'live';
      return;
    }
    if (tab === 'template') {
      ui.tab = 'workouts';
      const id = decodeURIComponent(parts.slice(1).join('/') || '');
      if (id === 'new') {
        ui.editingTemplate = { id: 'tmp_' + Date.now(), name: '', days: [], type: 'full', exercises: [] };
      } else if (id) {
        const tpl = Store.getTemplate(id);
        ui.editingTemplate = tpl ? JSON.parse(JSON.stringify(tpl)) : null;
      }
      return;
    }
    if (tab === 'menu') {
      ui.tab = 'nutrition';
      const id = decodeURIComponent(parts.slice(1).join('/') || '');
      if (id === 'new') {
        ui.editingMenu = { id: 'tmp_' + Date.now(), name: '', days: [], applyOn: '', meals: [] };
      } else if (id) {
        const menu = Store.getMenu(id);
        ui.editingMenu = menu ? JSON.parse(JSON.stringify(menu)) : null;
      }
      return;
    }
    ui.editingTemplate = null;
    ui.editingMenu = null;
    if (['home', 'workouts', 'nutrition', 'progress', 'settings'].indexOf(tab) >= 0) ui.tab = tab;
  }

  function onHash() {
    if (ui.modal) return;
    parseHash();
    render();
  }

  function init() {
    applyTheme();
    try {
      window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () {
        if (getThemePref() === 'system') applyTheme('system');
      });
    } catch (err) { /* ignore */ }
    Store.load();
    applyRecoveryTint();
    try {
      if (new URLSearchParams(location.search).get('demo') === '1' && !Store.isDemoMode()) {
        ui.suppressCeleb = true;
        Store.enterDemoMode();
        ui.suppressCeleb = false;
      }
    } catch (err) { /* ignore */ }
    ui.nutritionDate = E.todayISO();
    loadCardioSession();
    parseHash();
    // v64: a brand-new user starts with the short profile flow (skippable)
    if (isFreshUser(state())) { ui.onboard = { mode: 'new', step: 1, draft: draftFromState(state()), err: '', pick: null }; markOnboardSeen(); }
    snapshotXP();

    if (root.FitLive) {
      if (root.FitLive.restore() && ui.tab === 'live') {
        root.FitLive.startClocks();
        root.FitLive.requestWakeLock();
      }
      root.FitLive.onTick(function (ev) {
        if (ev.type === 'elapsed') {
          const el = document.getElementById('elapsed-clock');
          if (el) el.textContent = formatElapsed(ev.ms);
        } else if (ev.type === 'rest') {
          const el = document.getElementById('rest-count');
          if (el) el.textContent = root.FitLive.formatHoldClock ? root.FitLive.formatHoldClock(ev.elapsed || 0) : ev.elapsed;
          const banner = document.getElementById('rest-banner');
          if (banner) banner.classList.toggle('over-target', !!(ev.target && ev.elapsed >= ev.target));
          const sub = document.getElementById('rest-sub');
          if (sub && ev.target) sub.textContent = (ev.elapsed >= ev.target ? '✓ הגיע היעד · ' : '') + 'יעד ' + formatSecs(ev.target);
        } else if (ev.type === 'rest-target') {
          toast('הגיע יעד המנוחה');
          const banner = document.getElementById('rest-banner');
          if (banner) banner.classList.add('over-target');
        } else if (ev.type === 'hold' || ev.type === 'hold-phase') {
          const el = document.getElementById('hold-count');
          if (ev.type === 'hold-phase' || !el) {
            render();
            return;
          }
          if (el && ev.state) el.textContent = ev.state.display;
          const banner = document.getElementById('hold-banner');
          if (banner && ev.state) {
            banner.classList.toggle('overtime', !!ev.state.overtime);
            banner.classList.toggle('ready', ev.state.phase === 'ready');
          }
          const sub = document.getElementById('hold-sub');
          if (sub && ev.state) {
            sub.textContent = ev.state.phase === 'ready' ? 'מתחילים בעוד רגע'
              : (ev.state.isMax ? 'ספירה קדימה עד שתעצרו'
              : (ev.state.overtime ? 'המשיכו או עצרו כדי לרשום' : ('יעד ' + formatSecs(ev.state.target))));
          }
        }
      });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && root.FitLive.getSession()) {
          root.FitLive.requestWakeLock();
          if (root.FitLive.unlockAudio) root.FitLive.unlockAudio();
          if (root.FitLive.pulseRest) root.FitLive.pulseRest();
          render();
        }
      });
    }
    Store.subscribe(function () { maybeCelebrate(); render(); });
    window.addEventListener('pagehide', function () { commitPendingUndo(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') commitPendingUndo();
      // v54: never leave the camera on in the background
      if (document.visibilityState === 'hidden' && ui.scanCtl) { const p = scanProps(); if (p && p.stage === 'camera') setScanStage('paused'); else stopScan(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && ui.cardio && ui.cardio.running) {
        requestCardioWake();
        const el = document.getElementById('cardio-timer');
        if (el) el.textContent = E.formatCardioClock(E.cardioElapsedMs(ui.cardio, Date.now()));
      }
    });
    document.addEventListener('click', onClick);
    bindMealSwipe();
    document.addEventListener('submit', function (ev) {
      const form = ev.target && ev.target.id === 'sync-auth-form' ? ev.target : (ev.target && ev.target.closest ? ev.target.closest('#sync-auth-form') : null);
      if (!form) return;
      ev.preventDefault();
      ev.stopPropagation();
      runPasswordAuth('signin');
    });
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', function (ev) {
      const el = ev.target;
      if (!el || ev.isComposing) return;
      if (el.id === 'wc-input' && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        const txt = String(el.value || '').trim();
        if (txt) { ui.wcDraft = ''; sendPlanChat(txt); }
      }
      if ((el.id === 'prog-name-input' || el.id === 'prog-sug-name') && ev.key === 'Enter') {
        ev.preventDefault();
        progAction(el.id === 'prog-name-input' ? 'prog-name-save' : 'prog-sug-accept', el);
      }
      if (el.id === 'mc-input' && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        const txt = String(el.value || '').trim();
        if (txt) { ui.mcDraft = ''; sendMenuChat(txt); }
      }
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewport);
      window.visualViewport.addEventListener('scroll', syncViewport);
      syncViewport();
    }
    // editing the memory text: the chat sheet steps aside for the keyboard
    document.addEventListener('focusin', function (ev) { if (ev.target && ev.target.id === 'mem-text') document.body.classList.add('mem-editing'); });
    document.addEventListener('focusout', function (ev) { if (ev.target && ev.target.id === 'mem-text') document.body.classList.remove('mem-editing'); });
    // v52: while typing to the chat, the memory card and extras fold away
    document.addEventListener('focusin', function (ev) { if (ev.target && (ev.target.id === 'mc-input' || ev.target.id === 'wc-input')) document.body.classList.add('mc-typing'); });
    document.addEventListener('focusout', function (ev) {
      if (!ev.target || (ev.target.id !== 'mc-input' && ev.target.id !== 'wc-input')) return;
      setTimeout(function () {
        const ae = document.activeElement;
        if (!ae || (ae.id !== 'mc-input' && ae.id !== 'wc-input')) document.body.classList.remove('mc-typing');
      }, 150);
    });
    if (root.FitMenuChat) {
      root.FitMenuChat.onChange(function () { if (ui.tab === 'nutrition' && !ui.memQuiet) render(); });
      if (root.FitMenuChat.onStream) root.FitMenuChat.onStream(onMenuStream);
      if (root.FitWorkoutChat) {
        root.FitWorkoutChat.onChange(function () { if (ui.tab === 'workouts' && ui.planChat && !ui.memQuiet) render(); });
        root.FitWorkoutChat.onStream(onPlanStream);
      }
    }
    document.addEventListener('input', function (ev) {
      const el = ev.target;
      if (el && el.dataset.cardio) { syncCardioField(el); return; }
      if (el && /^prod-(g|k|p|un)$/.test(el.id || '') && prodDraft()) {
        // v55: the serving preview follows the label numbers as they are typed
        const d = prodDraft();
        readProdForm(d);
        const pv = document.querySelector('.prod-preview');
        const g = Number(d.g) || 0;
        if (pv && g > 0 && d.k !== '') pv.textContent = 'ב-' + (d.un || 'מנה') + ' (' + g + ' ג׳): ' + Math.round(Number(d.k) * g / 100) + ' קק״ל · ' + Math.round((Number(d.p) || 0) * g / 10) / 10 + ' ג׳ חלבון';
        return;
      }
      if (el && el.dataset.liveDraft && root.FitLive && root.FitLive.setDraft) {
        const patch = {};
        patch[el.dataset.liveDraft] = el.value;
        root.FitLive.setDraft(patch);
        return;
      }
      if (el && (el.dataset.draft || el.dataset.ex != null)) syncDraftFromInput(el);
      if (el && el.dataset.exk === 'name') updateExAutocomplete(el);
      if (el && el.id === 'live-ex-name') updateLiveExSuggest(el);
      if (el && el.dataset.tex != null) onTexInput(el);
      if (el && el.id === 'tpl-name' && ui.editingTemplate) ui.editingTemplate.name = el.value;
      if (el && el.dataset.meal != null) syncMeal(el);
      if (el && el.id === 'wc-input') { ui.wcDraft = el.value; el.style.height = 'auto'; el.style.height = Math.min(96, el.scrollHeight) + 'px'; return; }
      if (el && el.id === 'mc-input') { ui.mcDraft = el.value; el.style.height = 'auto'; el.style.height = Math.min(96, el.scrollHeight) + 'px'; return; }
      if (el && el.id === 'mem-text') {
        ui.memDraft = el.value;
        const card = el.closest('.mem-card');
        const st = card && card.querySelector('.mem-state');
        const dirty = MCx() ? el.value !== MCx().memoryText(state()) : true;
        if (card) card.classList.toggle('dirty', dirty);
        if (st) st.textContent = dirty ? 'לא נשמר' : 'נשמר';
        return;
      }
      if (el && el.id === 'ql-text') {
        qlState().text = el.value;
        clearTimeout(ui.qlSuggTimer);
        ui.qlSuggTimer = setTimeout(refreshQlSugg, 120);
        return;
      }
      if (el && el.id === 'ql-code') { qlState().code = el.value; return; }
      if (el && el.id === 'rep-text' && repState()) {
        repState().text = el.value;
        clearTimeout(ui.repSuggTimer);
        ui.repSuggTimer = setTimeout(refreshRepSugg, 120);
        return;
      }
      if (el && el.id === 'swap-query') {
        ui.swapQuery = el.value;
        const pos = el.selectionStart;
        render();
        const q = document.getElementById('swap-query');
        if (q) {
          q.focus();
          try { q.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
        }
        return;
      }
    });
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', function (ev) {
      if (!ui.modal) return;
      // iOS Safari sometimes fires popstate when the keyboard opens or the
      // page zooms; ignore those if we are still on this modal's history entry.
      if (ev.state && ev.state.fitModal && ev.state.fitModal === ui.modal.gen) return;
      ui.modal = null;
      render();
    });
    render();
  }

  root.FitUI = {
    init: init,
    render: render,
    setTab: setTab,
    toast: toast,
    ui: ui
  };
})(typeof window !== 'undefined' ? window : globalThis);
