// v64: body profile → targets (Mifflin-St Jeor), auto/manual modes, migration of
// existing manual targets, weight changes moving auto targets, sync of the
// «body» group, AI profile line (nothing identifying), onboarding/settings UI rules.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const rootDir = path.join(__dirname, '..');
let n = 0;
function assert(c, m) { if (!c) { console.error('FAIL: ' + m); process.exit(1); } n++; }
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), m + ' → got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b));

const mem = {};
const ctx = {
  console, Date, Math, Number, String, Array, Object, JSON, parseInt, isFinite, Promise, setTimeout, clearTimeout,
  localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } }
};
ctx.window = ctx; ctx.globalThis = ctx;
ctx.document = { addEventListener: function () {}, visibilityState: 'visible' };
function run(f) { vm.runInNewContext(fs.readFileSync(path.join(rootDir, f), 'utf8'), ctx, { filename: f }); }
['js/config.js', 'js/engine.js', 'js/food.js', 'js/store.js', 'js/sync.js', 'js/menu-chat.js', 'js/workout-chat.js'].forEach(run);
const E = ctx.FitEngine, Store = ctx.FitStore, Sync = ctx.FitSync, C = ctx.FitConfig;
const Y = new Date().getFullYear();
const P = (o) => Object.assign({ sex: 'm', birthYear: Y - 30, heightCm: 180, activity: 'moderate', goal: 'maintain' }, o || {});
const pick = (t) => ({ calories: t.calories, protein: t.protein, fat: t.fat, carbs: t.carbs, water: t.water });

// ---- 1) formulas -------------------------------------------------------
// BMR = 10·kg + 6.25·cm − 5·age + s; TDEE = BMR × factor; goal adjusts; macros as documented
let t = E.computeBodyTargets(P(), 80);
assert(t.bmr === 1780 && t.tdee === 2759 && t.factor === 1.55, 'male 30y 180cm 80kg moderate: BMR 1780, TDEE 2759');
eq(pick(t), { calories: 2750, protein: 145, fat: 85, carbs: 350, water: 2750 }, 'maintain targets');
t = E.computeBodyTargets(P({ goal: 'cut' }), 80);
assert(t.adjustPct === -15 && t.calories === 2350 && t.protein === 175 && t.proteinPerKg === 2.2, 'cut normal −15 %, protein 2.2 g/kg');
eq(pick(t), { calories: 2350, protein: 175, fat: 70, carbs: 255, water: 2750 }, 'cut targets');
t = E.computeBodyTargets(P({ goal: 'bulk' }), 80);
assert(t.adjustPct === 10 && t.calories === 3050 && t.protein === 160, 'bulk normal +10 %, protein 2.0 g/kg');
assert(E.computeBodyTargets(P({ goal: 'cut', pace: 'slow' }), 80).adjustPct === -10 && E.computeBodyTargets(P({ goal: 'cut', pace: 'fast' }), 80).adjustPct === -20, 'cut pace −10 / −20');
assert(E.computeBodyTargets(P({ goal: 'bulk', pace: 'slow' }), 80).adjustPct === 5 && E.computeBodyTargets(P({ goal: 'bulk', pace: 'fast' }), 80).adjustPct === 15, 'bulk pace +5 / +15');
assert(E.computeBodyTargets(P({ goal: 'maintain', pace: 'fast' }), 80).adjustPct === 0, 'pace does not move maintenance');
assert(E.computeBodyTargets(P({ goal: 'cut', pace: 'bogus' }), 80).pace === 'normal', 'unknown pace = normal');
// women: s = −161
t = E.computeBodyTargets(P({ sex: 'f', birthYear: Y - 28, heightCm: 165, activity: 'light', goal: 'cut' }), 60);
eq([t.bmr, t.tdee, t.calories, t.protein, t.fat, t.carbs], [1330, 1829, 1550, 130, 45, 155], 'woman 28y 165cm 60kg light cut');
// «prefer not to say»: midpoint constant −78
t = E.computeBodyTargets(P({ sex: 'x', birthYear: Y - 40, heightCm: 170, activity: 'high' }), 70);
eq([t.bmr, t.tdee, t.calories], [1485, 2561, 2550], 'sex x uses −78');
// calorie floor 1200 for women, protein ≥ 2 g/kg only down to the 60 g minimum, carbs ≥ 50 g
t = E.computeBodyTargets(P({ sex: 'f', birthYear: Y - 50, heightCm: 150, activity: 'sedentary', goal: 'cut', pace: 'fast' }), 45);
assert(t.calories === 1200 && t.water === 1500, 'floor 1200 kcal and 1.5 L water minimum');
t = E.computeBodyTargets(P({ sex: 'f', birthYear: Y - 40, heightCm: 160, activity: 'sedentary', goal: 'cut', pace: 'fast' }), 130);
eq([t.calories, t.protein, t.fat, t.carbs], [1850, 185, 80, 100], 'heavy user: fat 27 %, carbs the remainder');
// fat minimum 0.6 g/kg beats 27 % when calories are low
t = E.computeBodyTargets(P({ sex: 'f', birthYear: Y - 50, heightCm: 150, activity: 'sedentary', goal: 'cut', pace: 'fast' }), 90);
assert(t.fat >= 0.6 * 90 - 2.5, 'fat ≥ 0.6 g/kg (' + t.fat + ')');
// extreme case: carbs never below 50 g
t = E.computeBodyTargets(P({ sex: 'f', birthYear: Y - 55, heightCm: 140, activity: 'sedentary', goal: 'cut', pace: 'fast' }), 120);
assert(t.carbs >= 50, 'carbs ≥ 50 g');
// protein ≤ 40 % of calories
assert(t.protein * 4 <= t.calories * 0.4 + 10, 'protein ≤ 40 % of kcal');
// rounding: kcal to 50, macros to 5, water to 250
t = E.computeBodyTargets(P({ heightCm: 177, goal: 'cut' }), 77.3);
assert(t.calories % 50 === 0 && t.protein % 5 === 0 && t.fat % 5 === 0 && t.carbs % 5 === 0 && t.water % 250 === 0, 'rounding');
t = E.computeBodyTargets(P({ activity: 'very_high' }), 70);
assert(t.water === 2750, 'very high activity adds 500 ml (70·33 + 500 → 2.75 L)');
// validity
assert(!E.computeBodyTargets(P({ sex: '' }), 80) && !E.computeBodyTargets(P({ birthYear: Y - 10 }), 80) && !E.computeBodyTargets(P({ heightCm: 90 }), 80) &&
  !E.computeBodyTargets(P({ activity: 'x' }), 80) && !E.computeBodyTargets(P({ goal: '' }), 80) && !E.computeBodyTargets(P(), 0) && !E.computeBodyTargets(null, 80), 'incomplete or out-of-range → no targets');
eq(C.PROFILE_ACTIVITY.map(a => a.label), ['יושבני', 'קל', 'בינוני', 'גבוה', 'גבוה מאוד'], 'five Hebrew activity levels');
eq(C.PROFILE_GOALS.map(a => a.label), ['חיטוב', 'שמירה', 'מסה'], 'goals');

// ---- 2) migration: typed targets are manual, defaults are auto ------------
function load(settings, weights) {
  mem['hazi-fit-v1'] = '';
  Store.importJSON({ data: { settings: settings, weights: weights || [] } });
  return Store.getState();
}
let s = load({ dailyProteinTarget: 160, dailyCalorieTarget: 2200, dailyFatTarget: 70, dailyCarbTarget: 240, dailyWaterTarget: 2500, waterInMl: true });
eq(s.settings.targetMode, { calories: 'manual', protein: 'manual', fat: 'manual', carbs: 'manual', water: 'manual' }, 'non-default values are marked manual on load');
s = load({ dailyProteinTarget: 150, dailyCalorieTarget: '', waterInMl: true, dailyWaterTarget: 2000 });
eq(s.settings.targetMode, {}, 'default-only values stay unmarked (auto)');
s = load({ dailyProteinTarget: 150, dailyCalorieTarget: '', dailyWaterTarget: 8 });
assert(Object.keys(s.settings.targetMode).length === 0 && s.settings.dailyWaterTarget === 2000, 'old 8-cups water default (= 2 L) is not manual');
s = load({ dailyProteinTarget: 150, dailyCalorieTarget: '' }, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
Store.setProfile(P({ goal: 'cut' }));
let nt = E.nutritionTargets(Store.getState());
assert(nt.hasProfile && nt.protein === 175 && nt.calories === 2350 && nt.auto.protein && nt.auto.calories && nt.source.protein === 'profile', 'default-only values become auto once a profile exists');
// a manual protein survives creating a profile
s = load({ dailyProteinTarget: 160, dailyCalorieTarget: '' }, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
Store.setProfile(P({ goal: 'cut' }));
nt = E.nutritionTargets(Store.getState());
assert(nt.protein === 160 && nt.manual.protein && nt.source.protein === 'manual' && nt.calories === 2350 && !nt.manual.calories, 'typed protein is never overwritten by a profile');
// before v64 (no targetMode at all in the state object) the same rule applies
nt = E.nutritionTargets({ settings: { dailyProteinTarget: 140, dailyCalorieTarget: 2100 }, weights: [] });
assert(nt.manual.protein && nt.manual.calories && nt.protein === 140 && nt.calories === 2100 && !nt.hasProfile, 'engine treats pre-v64 non-default values as manual');
// no profile → the old behavior exactly
nt = E.nutritionTargets({ settings: { dailyProteinTarget: 150, dailyCalorieTarget: '' }, weights: [{ date: '2026-12-01', weight: 80 }] });
assert(nt.protein === 150 && nt.calories === 2400 && nt.fat === 70 && nt.carbs === 295 && E.calorieTarget({ settings: { dailyCalorieTarget: '' }, weights: [] }) === 0, 'without a profile: weight×30, 27 % fat, hidden calories');
assert(E.calorieTarget({ settings: { dailyCalorieTarget: 2000 } }) === 2000, 'typed calories count without a profile');

// ---- 3) auto / manual toggling -----------------------------------------
s = load({ dailyProteinTarget: 150, dailyCalorieTarget: '' }, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
Store.setProfile(P());
const auto0 = E.nutritionTargets(Store.getState());
Store.setTarget('calories', 'manual', 2000);
nt = E.nutritionTargets(Store.getState());
assert(nt.calories === 2000 && nt.manual.calories && nt.source.calories === 'manual', 'manual calories');
assert(nt.fat === 60 && nt.carbs === (Math.round((2000 - 145 * 4 - 60 * 9) / 4 / 5) * 5) && nt.auto.fat && nt.auto.carbs, 'auto fat/carbs follow the calories in effect: ' + nt.fat + '/' + nt.carbs);
assert(Store.getState().settings.dailyCalorieTarget === 2000 && Store.getState().settings.targetMode.calories === 'manual', 'stored as value + mode');
Store.setTarget('calories', 'auto');
nt = E.nutritionTargets(Store.getState());
assert(nt.calories === auto0.calories && nt.auto.calories && Store.getState().settings.dailyCalorieTarget === '' && Store.getState().settings.targetMode.calories === 'auto', 'back to automatic restores the computed value');
Store.setTarget('protein', 'manual', 200); Store.setTarget('water', 'manual', 3000);
nt = E.nutritionTargets(Store.getState());
assert(nt.protein === 200 && E.proteinTarget(Store.getState()) === 200 && nt.water === 3000 && E.waterTarget(Store.getState()) === 3000, 'manual protein and water');
Store.setTarget('protein', 'auto'); Store.setTarget('water', 'auto');
assert(E.proteinTarget(Store.getState()) === 145 && E.waterTarget(Store.getState()) === 2750 && Store.getState().settings.dailyProteinTarget === 150 && Store.getState().settings.dailyWaterTarget === 2000, 'auto protein/water');
assert(Store.setTarget('calories', 'manual', 0) === 'auto' && Store.getState().settings.dailyCalorieTarget === '', 'an empty/zero value means auto');
assert(Store.getState().settings.bodyAt && Store.getState().settings.profile.updatedAt, 'edits are stamped (bodyAt, profile.updatedAt)');

// ---- 4) a new weight moves auto targets, not manual ones ------------------
s = load({ dailyProteinTarget: 150, dailyCalorieTarget: '' }, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
Store.setProfile(P({ goal: 'cut' }));
const before = E.nutritionTargets(Store.getState());
Store.setTarget('fat', 'manual', 60);
Store.setProfileWeight(75);
const after = E.nutritionTargets(Store.getState());
assert(after.calories < before.calories && after.protein < before.protein && after.carbs !== before.carbs, 'auto targets follow the new weight');
assert(after.fat === 60 && after.manual.fat, 'manual fat unchanged');
const today = E.todayISO();
const rows = Store.getState().weights.filter(w => w.date === today);
assert(rows.length === 1 && rows[0].weight === 75 && rows[0].updatedAt, 'profile weight writes one normal weight entry for today (stamped)');
Store.setProfileWeight(75);
assert(Store.getState().weights.filter(w => w.date === today).length === 1, 'same weight again changes nothing');
Store.setProfileWeight(74.5);
assert(Store.getState().weights.filter(w => w.date === today).length === 1 && E.latestWeightKg(Store.getState()) === 74.5, 'a changed weight updates today\'s entry');

// ---- 5) sync: the body group travels together, newest bodyAt wins ----------
const old = '2026-01-01T00:00:00.000Z', mid = '2026-06-01T00:00:00.000Z', fresh = '2099-01-01T00:00:00.000Z';
const L = (bodyAt, extra) => ({ settings: Object.assign({ updatedAt: mid, bodyAt: bodyAt, profile: P({ updatedAt: bodyAt }), targetMode: { protein: 'manual' }, dailyProteinTarget: 170, dailyCalorieTarget: '', dailyFatTarget: '', dailyCarbTarget: '', dailyWaterTarget: 2000 }, extra || {}) });
let merged = Sync.mergeStates(L(mid), { settings: Object.assign({}, L(fresh).settings, { profile: P({ goal: 'bulk', updatedAt: fresh }), dailyProteinTarget: 150, targetMode: {} }) });
assert(merged.settings.profile.goal === 'bulk' && merged.settings.dailyProteinTarget === 150 && merged.settings.targetMode.protein === undefined && merged.settings.bodyAt === fresh, 'newer remote profile + modes replace the local group');
merged = Sync.mergeStates(L(fresh), { settings: Object.assign({}, L(old).settings, { updatedAt: fresh, profile: P({ goal: 'cut', updatedAt: old }), dailyProteinTarget: 99 }) });
assert(merged.settings.profile.goal === 'maintain' && merged.settings.dailyProteinTarget === 170 && merged.settings.targetMode.protein === 'manual', 'newer local profile survives a remote copy with a newer general settings stamp');
merged = Sync.mergeStates(L(old), { settings: { updatedAt: fresh, displayName: 'x' } });
assert(merged.settings.displayName === 'x' && merged.settings.profile && merged.settings.profile.sex === 'm', 'a remote without a profile does not wipe the local one');
const round = Store.exportState ? null : null;
// survives normalize (export/import)
s = load(L(mid).settings, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
assert(s.settings.profile.sex === 'm' && s.settings.targetMode.protein === 'manual' && s.settings.bodyAt === mid, 'profile + modes survive load');

// ---- 6) AI line: no name, no birth date -----------------------------------
s = load({ displayName: 'חזי כהן', dailyProteinTarget: 150, dailyCalorieTarget: '', waterInMl: true, dailyWaterTarget: 2000 }, [{ id: 'w1', date: '2026-12-01', weight: 80 }]);
assert(E.profileLineForAI(Store.getState()) === '', 'no profile → no line');
Store.setProfile(P({ goal: 'cut' }));
const line = E.profileLineForAI(Store.getState());
assert(/חיטוב/.test(line) && /בינוני/.test(line) && /80 ק״ג/.test(line) && /גיל 30–34/.test(line) && !/חזי|כהן|@/.test(line) && !new RegExp(String(Y - 30)).test(line), 'profile line: goal, activity, weight, age bracket only: ' + line);
const MC = ctx.FitMenuChat, WC = ctx.FitWorkoutChat;
const body = MC.requestBody('תבנה לי תפריט', true);
assert(body.memory.indexOf(line) >= 0 && body.memory.indexOf('חזי') < 0 && body.targets.calories === 2350 && body.targets.protein === 175, 'menu chat gets the profile line and the computed targets, never the name');
assert(JSON.stringify(body).indexOf('חזי') < 0 && JSON.stringify(body).indexOf(String(Y - 30)) < 0, 'nothing identifying in the menu request');
Store.updateSettings({ menuMemoryText: 'לא אוכל טונה' });
assert(MC.requestBody('x', true).memory.split('\n')[0] === 'לא אוכל טונה' && Store.getState().settings.menuMemoryText === 'לא אוכל טונה', 'the user\'s memory text is untouched; the line is only added to the request');
if (WC && WC.requestBody) {
  const wb = WC.requestBody(Store.getState(), true);
  assert(wb.memory.indexOf(line) >= 0 && JSON.stringify(wb).indexOf('חזי') < 0, 'workout chat gets the profile line');
}

// ---- 7) UI rules (source) --------------------------------------------------
const ui = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const css = fs.readFileSync(path.join(rootDir, 'styles.css'), 'utf8');
const ob = ui.slice(ui.indexOf('function startOnboarding'), ui.indexOf('function renderProfileCard'));
assert(ob.length > 3000 && !/pushState|openModal|history\./.test(ob), 'onboarding is a plain page: no history entries, no modal');
assert(/data-action="ob-skip"/.test(ob) && /'אחר כך'/.test(ob) && /data-action="ob-confirm">אישור</.test(ob), 'skippable («אחר כך») and ends with «אישור»');
assert(/total = 3/.test(ob) && /ob\.step === 2/.test(ob) && /draftTargets\(d\)/.test(ob), 'three screens');
assert(/isFreshUser/.test(ui) && /!Store\.isDemoMode\(\) \|\| signedInNow\(\)|Store\.isDemoMode\(\) \|\| signedInNow\(\) \|\| onboardSeen\(\)/.test(ui), 'first-run only for a fresh, signed-out, non-demo user');
assert(/השלם פרופיל כדי לקבל יעדים מדויקים/.test(ui) && /profile-card-dismiss/.test(ui), 'home card for users without a profile, dismissible');
assert(/הפרופיל שלי/.test(ui) && /renderProfileSettings\(s\) \+ themeCard/.test(ui), '«הפרופיל שלי» is the first settings card after demo');
assert(/אוטומטי/.test(ui) && /חזרה לחישוב אוטומטי/.test(ui) && /data-action="target-auto"/.test(ui) && /ידני/.test(ui), 'auto badge, manual badge and reset link');
assert(/ob-pick/.test(ui) && /לאמץ/.test(ui) && /Store\.setTarget\(k, 'manual', keep\)/.test(ui), 'existing users choose per target whether to adopt; declined = kept as manual');
assert(/יעדים לפי הפרופיל/.test(ui), 'nutrition summary says «לפי הפרופיל» when profile-based');
const sum = ui.slice(ui.indexOf('function renderNutritionSummary'), ui.indexOf('function renderNutrition()'));
assert(/nt\.hasProfile/.test(sum) && /שומן ≈ 27%/.test(sum) && /else if/.test(sum), '27 % footnote only without a profile');
assert(/\.ob-act \{[^}]*min-height: 56px/.test(css) && /\.ob-skip \{ min-height: 44px/.test(css) && /\.tgt-reset \{ min-height: 44px/.test(css) && /\.ob-pick \{[^}]*min-height: 44px/.test(css), '44px targets');
assert(/id="ob-age" min="14" max="90" step="1" inputmode="numeric"/.test(ui) && /id="ob-weight"[^>]*inputmode="decimal"/.test(ui), 'numeric keyboards');
['profileComplete', 'bodyTargets', 'computeBodyTargets', 'calorieTarget', 'targetIsManual', 'profileLineForAI'].forEach(k => assert(typeof E[k] === 'function', 'engine exports ' + k));
assert(!/dailyCalorieTarget\) \|\| 0;/.test(ui), 'the UI reads the effective calorie target, not the raw setting');

console.log('profile: ' + n + ' checks passed');
