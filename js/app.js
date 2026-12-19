'use strict';

/* =========================================================
   保存
   ========================================================= */
const STORE_KEY = 'calorie-tracker-v1';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const KCAL_PER_KG = 7200;
// 目標体重へのペース。減量は維持カロリーの割合（体の小さい人ほど減らす量も小さく）、増量は1日の上乗せ kcal
const PACES = {
  slow: { label: 'ゆっくり', lossPct: 0.10, gain: 150 },
  normal: { label: 'ふつう', lossPct: 0.15, gain: 300 },
  fast: { label: '早め', lossPct: 0.20, gain: 500 },
};
// 減量中に食べる量の下限。医師などの指導なしで続ける目安として、よく使われる線（女性1,200／男性1,500）。
// 基礎代謝のほうが高ければ基礎代謝
const MIN_INTAKE = { female: 1200, male: 1500 };
function intakeFloor(bmrKcal) { return Math.max(bmrKcal, MIN_INTAKE[state.profile.sex] || MIN_INTAKE.male); }

// データの形の版。形を変えたら上げて、migrate に古い形からの直し方を足す
const SCHEMA_VERSION = 2;

function emptyState() {
  return { version: SCHEMA_VERSION, profile: null, days: {}, myFoods: [], recent: [], active: null, routines: [], routineId: null, customEx: [], restSec: 90 };
}

// 読めなかったときは、空のデータで上書きして記録を消さないように保存を止める
let loadError = null;
function loadState() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyState();
    const st = migrate(JSON.parse(raw));
    loadError = null;
    return st;
  } catch (e) {
    console.error(e);
    if (raw) {
      loadError = e.message;
      try { localStorage.setItem(STORE_KEY + '-unread', raw); } catch (e2) { /* 控えが取れなくても保存は止めたまま */ }
    }
    return emptyState();
  }
}

// 古い形のデータを今の形に直す（起動時とバックアップの読み込み時）
function migrate(data) {
  if (!data || typeof data !== 'object' || typeof data.days !== 'object') throw new Error('形式が違います');
  const v = data.version || 1;
  if (v > SCHEMA_VERSION) throw new Error('新しい版のアプリのデータです。アプリを更新してください');
  const st = Object.assign(emptyState(), data);
  if (v < 2) {
    // 2: 記録すべてに id、日ごとに更新日時 u（あとで同期するときの目印）
    for (const d of Object.values(st.days)) {
      d.foods = d.foods || []; d.exercises = d.exercises || []; d.workouts = d.workouts || [];
      for (const x of [...d.foods, ...d.exercises, ...d.workouts]) if (!x.id) x.id = uid();
      if (!d.u) d.u = 0;
    }
    for (const f of st.myFoods) if (!f.id) f.id = uid();
  }
  st.version = SCHEMA_VERSION;
  return st;
}

let state = loadState();

/* 画面の色（標準は暗い）。記録とは別に保存する */
const THEME_KEY = 'calorie-tracker-theme';
function getTheme() { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; }
function setTheme(t) {
  try { localStorage.setItem(THEME_KEY, t); } catch (e) { /* 保存できなくても表示だけ変える */ }
  applyTheme();
}
function applyTheme() {
  const t = getTheme();
  if (t === 'light') document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'light' ? '#f3f6f9' : '#121212');
}
applyTheme();

let saveWarned = false;
// 日ごとの中身を覚えておき、変わった日にだけ更新日時 u を付ける
let daySnap = new Map();
const dayJson = (d) => JSON.stringify({ ...d, u: undefined });
function snapDays() { daySnap = new Map(Object.entries(state.days).map(([k, d]) => [k, dayJson(d)])); }
function stampDays() {
  const now = Date.now();
  for (const [k, d] of Object.entries(state.days)) {
    const j = dayJson(d);
    if (daySnap.get(k) !== j) { d.u = now; daySnap.set(k, j); }
  }
}
snapDays();
function save() {
  if (loadError) {
    if (!saveWarned) { saveWarned = true; alert('記録を読み込めなかったため、保存を止めています（' + loadError + '）。'); }
    return;
  }
  stampDays();
  state.savedAt = Date.now();
  saveFile();
  scheduleCloud();
  if (typeof scheduleWatch === 'function') scheduleWatch();
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
    saveWarned = false;
  } catch (e) {
    console.error(e);
    // 保存できないまま入力を続けると、更新したときに消えてしまうので知らせる
    if (!saveWarned) { saveWarned = true; alert(window.Capacitor ? 'この端末に保存できませんでした。iPhone の空き容量を確認して、アプリを開き直してください。' : 'この端末に保存できませんでした。プライベートブラウズや「すべてのCookieをブロック」の設定を確認してください。'); }
  }
}
// 別のタブや、しばらく裏にあった画面が古い中身のまま保存して、新しい記録を上書きしないように、
// 画面に戻ったときと、別のタブで保存されたときに読み直す
function reloadState() {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw && raw !== JSON.stringify(state)) { state = loadState(); snapDays(); if (typeof render === 'function') render(); }
}
addEventListener('storage', (e) => { if (e.key === STORE_KEY) reloadState(); });
addEventListener('pageshow', (e) => { if (e.persisted) reloadState(); });
navigator.storage?.persist?.().catch(() => {});

/* ---------- アプリ版：端末内のファイルに保存する ----------
   localStorage は iPhone の空きが少ないと消されることがあるので、アプリ版では
   アプリ専用のファイル（Library フォルダ。消されず、iCloud バックアップにも入る）を正とする。
   書いている途中で落ちても前の記録が残るよう、2つのファイルに交互に書き、読むときは新しいほうを使う。
   localStorage は速く読むための控えとして今までどおり書く。 */
const FS = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.Filesystem : null;
const FILE_SLOTS = ['tabetore-data-a.json', 'tabetore-data-b.json'];
let fileSlot = 0;          // 次に書くファイル
let fileTimer = null;
let fileQueue = Promise.resolve();
let fileWarned = false;
let fileReady = false;     // 起動時の読み込みが終わるまでは書かない（古い中身で上書きしないため）

async function readSlot(path) {
  try {
    const r = await FS.readFile({ path, directory: 'LIBRARY', encoding: 'utf8' });
    return { path, raw: r.data, data: JSON.parse(r.data) };
  } catch (e) {
    return null; // 無い・読めないファイルは使わない
  }
}
function writeFileNow() {
  if (!FS || !fileReady || loadError) return fileQueue;
  clearTimeout(fileTimer); fileTimer = null;
  const json = JSON.stringify(state);
  const path = FILE_SLOTS[fileSlot];
  fileSlot = 1 - fileSlot;
  fileQueue = fileQueue.then(() => FS.writeFile({ path, data: json, directory: 'LIBRARY', encoding: 'utf8', recursive: true }))
    .then(() => { fileWarned = false; })
    .catch((e) => {
      console.error('file save', e);
      if (!fileWarned) { fileWarned = true; alert('記録をファイルに保存できませんでした。端末の空き容量を確認してください。'); }
    });
  return fileQueue;
}
// 続けて保存されることが多いので少しまとめて書く。画面を閉じるときはすぐ書く
function saveFile() {
  if (!FS || !fileReady) return;
  clearTimeout(fileTimer);
  fileTimer = setTimeout(writeFileNow, 400);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && fileTimer) writeFileNow(); });

// 起動時：ファイルと localStorage のうち新しいほうを使う。初めてのときは今の記録をファイルに移す
async function loadFromFile() {
  const slots = (await Promise.all(FILE_SLOTS.map(readSlot))).filter(Boolean);
  slots.sort((a, b) => (b.data.savedAt || 0) - (a.data.savedAt || 0));
  const best = slots[0];
  if (best) fileSlot = FILE_SLOTS.indexOf(best.path) === 0 ? 1 : 0; // 新しいほうは残し、古いほうに書く
  const localAt = state.savedAt || 0;
  if (best && !loadError && (best.data.savedAt || 0) >= localAt) { // 同じならファイルを正とする（localStorage が消えたときも 0 同士になる）
    try {
      state = migrate(best.data); snapDays(); loadError = null;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 控えなので失敗してもよい */ }
    } catch (e) {
      console.error(e); // 新しい版のアプリのデータなど。今の記録で続けるが、ファイルは上書きしない
      loadError = e.message;
    }
  }
  fileReady = true;
  // ファイルがまだ無い（初めて）か、localStorage のほうが新しいときはファイルに書く
  if (!loadError && (!best || localAt > (best.data.savedAt || 0))) await writeFileNow();
}
async function clearFiles() {
  if (!FS) return;
  // 書き込みの順番待ちに入れて、消したあとに古い書き込みが残らないようにする
  clearTimeout(fileTimer); fileTimer = null;
  fileQueue = fileQueue.then(() => Promise.all(FILE_SLOTS.map((path) => FS.deleteFile({ path, directory: 'LIBRARY' }).catch(() => {}))));
  return fileQueue;
}

/* =========================================================
   小物
   ========================================================= */
const $ = (sel, root = document) => root.querySelector(sel);
const r0 = (n) => Math.round(n);
const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n) => r0(n).toLocaleString('ja-JP');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}
function diffDays(a, b) {
  return Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
}
const todayStr = () => ymd(new Date());
function dateLabel(s) {
  const d = parseYmd(s);
  const w = '日月火水木金土'[d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日(${w})`;
}

// カタカナ→ひらがな、英字小文字、空白除去
function norm(s) {
  return String(s)
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .toLowerCase()
    .replace(/[\s　]/g, '');
}

// undo を渡すと「元に戻す」ボタン付きで少し長く出す
// iPhone の軽い振動（触覚フィードバック）。アプリ版だけで動き、Web 版では何もしない
function haptic(kind) {
  const H = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins.Haptics : null;
  if (!H) return;
  const p = kind === 'success' ? H.notification({ type: 'SUCCESS' })
    : kind === 'warning' ? H.notification({ type: 'WARNING' })
    : H.impact({ style: kind === 'medium' ? 'MEDIUM' : 'LIGHT' });
  p?.catch?.(() => {});
}

function toast(msg, undo) {
  const t = $('#toast');
  t.textContent = msg;
  if (undo) {
    const b = document.createElement('button');
    b.className = 'toast-undo';
    b.textContent = '元に戻す';
    b.onclick = () => { t.hidden = true; undo(); };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, undo ? 5000 : 1800);
}

function day(date, create = false) {
  let d = state.days[date];
  if (!d && create) {
    d = state.days[date] = { weight: null, steps: null, foods: [], exercises: [], workouts: [] };
  }
  if (d && !d.workouts) d.workouts = [];
  return d || { weight: null, steps: null, foods: [], exercises: [], workouts: [] };
}

function cleanupDay(date) {
  const d = state.days[date];
  // クラウド同期中は、空になった日も残す（消したことをサーバーに伝えるため）
  if (d && !state.cloud?.on && !d.weight && !d.steps && !d.foods.length && !d.exercises.length && !(d.workouts || []).length) delete state.days[date];
}

/* =========================================================
   計算
   ========================================================= */
function age(date) {
  return parseYmd(date).getFullYear() - state.profile.birthYear;
}

// その日以前で最新の体重（なければプロフィールの体重）
function weightOn(date) {
  let best = null, bestDate = '';
  for (const [k, v] of Object.entries(state.days)) {
    if (v.weight && k <= date && k > bestDate) { best = v.weight; bestDate = k; }
  }
  return best ?? state.profile.weightKg;
}

function bmr(date) {
  const p = state.profile;
  const w = weightOn(date);
  const base = 10 * w + 6.25 * p.heightCm - 5 * age(date);
  return p.sex === 'female' ? base - 161 : base + 5;
}

function exerciseKcal(mets, minutes, w) {
  return Math.max(0, (mets - 1)) * w * (minutes / 60) * 1.05;
}

function stepsKcal(steps, date) {
  if (!steps) return 0;
  const km = steps * (state.profile.heightCm * 0.45) / 100000;
  return exerciseKcal(3.0, (km / 4) * 60, weightOn(date));
}

function targets(date) {
  const p = state.profile;
  const w = weightOn(date);
  const b = bmr(date);
  const maintain = b * p.activity;
  let deficit = 0;
  let daysLeft = null;
  const warnings = [];

  // 目標体重まで 0.5kg 以上あれば、選んだペースで1日の差を決める
  const diff = p.goalWeight ? w - p.goalWeight : 0;
  // 今の体重がすでに細い人には、減らさなくてよいと伝える（BMI 18.5未満は減らさず維持にする）
  const bmiNow = w / (p.heightCm / 100) ** 2;
  const tooThin = diff >= 0.5 && bmiNow < 18.5;
  if (tooThin) {
    warnings.push(`今の体重（BMI ${r1(bmiNow)}）はすでに十分細いので、カロリーを減らす必要はありません。目標は維持の量にしています。体を引き締めたいなら、筋トレとたんぱく質がおすすめです。`);
  } else if (diff >= 0.5 && bmiNow < 20) {
    warnings.push(`今の体重（BMI ${r1(bmiNow)}）は標準の範囲です。無理に減らさなくても大丈夫です。`);
  }
  if (Math.abs(diff) >= 0.5 && !tooThin) {
    const pace = PACES[p.pace] || PACES.normal;
    deficit = diff > 0 ? maintain * pace.lossPct : -pace.gain;
  }

  let intake = maintain - deficit;
  if (deficit > 0) {
    // 下限より下げない。下限に当たったら、実際に減らせる量で目標日を出す
    const floor = intakeFloor(b);
    if (intake < floor) {
      intake = Math.min(maintain, floor);
      deficit = maintain - intake;
      warnings.push(deficit > 0
        ? `食べる量は${fmt(r0(floor))}kcalより下げないようにしています。早く減らしたいときは、運動や歩数で消費を増やしてください。`
        : '今の活動レベルでは、食事だけでは減らせません。運動や歩数で消費を増やすと減っていきます。');
    }
  }
  if (deficit !== 0) daysLeft = Math.ceil((Math.abs(diff) * KCAL_PER_KG) / Math.abs(deficit));
  if (!tooThin && p.goalWeight && p.goalWeight / (p.heightCm / 100) ** 2 < 18.5) {
    warnings.push(`目標体重（BMI ${r1(p.goalWeight / (p.heightCm / 100) ** 2)}）は「やせ」の範囲です。BMI 18.5以上（${r1(18.5 * (p.heightCm / 100) ** 2)}kg以上）を目安にしてください。`);
  }

  const protein = w * (p.proteinPerKg || 1.6);
  const fat = (intake * 0.25) / 9;
  const carb = Math.max(0, (intake - protein * 4 - fat * 9) / 4);

  return { bmr: b, maintain, deficit, daysLeft, intake, protein, fat, carb, warnings, weight: w };
}

function summary(date) {
  const d = day(date);
  const t = targets(date);
  const sum = (k) => d.foods.reduce((a, f) => a + (f[k] || 0), 0);
  const intake = sum('kcal');
  const ex = d.exercises.reduce((a, e) => a + e.kcal, 0) + (d.workouts || []).reduce((a, w) => a + w.kcal, 0);
  const st = stepsKcal(d.steps, date);
  const burn = t.maintain + ex + st;
  return {
    t, intake, p: sum('p'), f: sum('f'), c: sum('c'),
    ex, st, burn, balance: intake - burn, hasFood: d.foods.length > 0,
  };
}

/* =========================================================
   画面の状態
   ========================================================= */
const ui = {
  tab: 'today',
  date: todayStr(),
  range: 30,
};

function setTab(tab) {
  ui.tab = tab;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['today', 'fitness', 'graph', 'settings'].forEach((v) => { $('#view-' + v).hidden = v !== tab; });
  render();
  window.scrollTo(0, 0);
}

function render() {
  if (!state.profile) { renderOnboarding(); return; }
  $('#tabbar').hidden = false;
  if (ui.tab === 'today') renderToday();
  else if (ui.tab === 'fitness') renderFitness();
  else if (ui.tab === 'graph') renderGraph();
  else renderSettings();
}

/* =========================================================
   今日
   ========================================================= */
function renderDateNav() {
  const isToday = ui.date === todayStr();
  $('#topbar').innerHTML = `
    <button class="iconbtn" id="prev" aria-label="前の日">‹</button>
    <div class="datenav"><div class="date">${dateLabel(ui.date)}</div></div>
    ${isToday ? '<span style="width:38px"></span>' : '<button class="pill" id="go-today">今日</button>'}
    <button class="iconbtn" id="next" aria-label="次の日">›</button>`;
  $('#prev').onclick = () => { ui.date = addDays(ui.date, -1); render(); };
  $('#next').onclick = () => { ui.date = addDays(ui.date, 1); render(); };
  if (!isToday) $('#go-today').onclick = () => { ui.date = todayStr(); render(); };
}

function renderToday() {
  renderDateNav();
  const s = summary(ui.date);
  const d = day(ui.date);
  const remain = s.t.intake - s.intake;
  const ratio = Math.min(s.intake / s.t.intake, 1.5);
  const C = 2 * Math.PI * 54;
  const over = s.intake > s.t.intake;

  const pfcRow = (label, val, goal, color) => `
    <div class="pfc-row">
      <span>${label}</span>
      <div class="bar"><div style="width:${Math.min(100, (val / goal) * 100)}%;background:${color}"></div></div>
      <span class="num">${r0(val)}/${r0(goal)}g</span>
    </div>`;

  // 食事は2×2のタイル。中身は押すと下から出る
  const tiles = MEALS.map((m) => {
    const items = d.foods.filter((f) => f.meal === m.key);
    const kcal = items.reduce((a, f) => a + f.kcal, 0);
    if (!items.length) {
      return `<button class="meal-tile empty-tile" data-meal="${m.key}"><span class="mt-label">${m.label}</span><span class="mt-add">＋ 追加</span></button>`;
    }
    const names = esc(items[0].name) + (items.length > 1 ? ` ほか${items.length - 1}品` : '');
    return `<button class="meal-tile" data-meal="${m.key}"><span class="mt-label">${m.label}</span>
      <span class="mt-kcal">${fmt(kcal)}<small>kcal</small></span><span class="mt-names">${names}</span></button>`;
  }).join('');

  const notices = [...s.t.warnings];
  const low = lowIntakeDays(ui.date);
  if (low >= 3) notices.push(`直近7日のうち${low}日、基礎代謝を下回っています`);
  const exKcal = s.ex;
  const fabMeal = mealByHour();

  $('#view-today').innerHTML = `
    <div class="card today-sum">
      <div class="summary">
        <div class="ring">
          <svg viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="54" fill="none" stroke="var(--chip)" stroke-width="12"/>
            <circle cx="60" cy="60" r="54" fill="none" stroke="${over ? 'var(--warn)' : 'var(--accent)'}" stroke-width="12"
              stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - Math.min(ratio, 1))}"/>
          </svg>
          <div class="center">
            <div class="small">${over ? 'オーバー' : 'あと'}</div>
            <div class="big">${fmt(Math.abs(remain))}</div>
          </div>
        </div>
        <div class="stats">
          <div class="stat"><div class="label">摂取</div><div class="value">${fmt(s.intake)}</div></div>
          <div class="stat"><div class="label">目標 ${infoBtn('target')}</div><div class="value">${fmt(s.t.intake)}</div></div>
          <button class="stat stat-btn" id="burn-detail"><div class="label">消費 ›</div><div class="value">${fmt(s.burn)}</div></button>
          <div class="stat"><div class="label">収支</div><div class="value ${s.balance > 0 ? 'pos' : 'neg'}">${s.balance > 0 ? '+' : '−'}${fmt(Math.abs(s.balance))}</div></div>
        </div>
      </div>
      <div class="pfc">
        ${pfcRow(`P ${infoBtn('pfc')}`, s.p, s.t.protein, 'var(--p)')}
        ${pfcRow('F', s.f, s.t.fat, 'var(--f)')}
        ${pfcRow('C', s.c, s.t.carb, 'var(--c)')}
      </div>
    </div>

    ${notices.length ? `<button class="notice notice-line" id="notice-more"><span>${esc(notices[0])}${notices.length > 1 ? ` ほか${notices.length - 1}件` : ''}</span><span>›</span></button>` : ''}

    <div class="meal-tiles">${tiles}</div>

    <div class="card body-row">
      <button id="row-ex"><span class="label">運動${state.active ? '（筋トレ中）' : ''}</span><span class="value ${exKcal ? 'neg' : ''}">${exKcal ? '−' + fmt(exKcal) : '—'}</span></button>
      <button id="row-weight"><span class="label">体重</span><span class="value">${d.weight != null ? r1(d.weight) : `<span class="ph">${r1(weightOn(ui.date))}</span>`}<small>kg</small></span></button>
      <button id="row-steps"><span class="label">歩数</span><span class="value">${d.steps != null ? fmt(d.steps) : '<span class="ph">0</span>'}</span></button>
    </div>

    <button class="fab" id="fab">${ic('plus')} ${MEALS.find((m) => m.key === fabMeal).label}を記録</button>`;

  const v = $('#view-today');
  v.querySelectorAll('[data-meal]').forEach((b) => {
    b.onclick = () => (d.foods.some((f) => f.meal === b.dataset.meal) ? openMealSheet(b.dataset.meal) : openFoodPicker(b.dataset.meal));
  });
  $('#fab').onclick = () => openFoodPicker(fabMeal);
  $('#row-ex').onclick = () => setTab('fitness');
  $('#row-weight').onclick = () => openBodyInput('weight');
  $('#row-steps').onclick = () => openBodyInput('steps');
  $('#burn-detail').onclick = () => {
    openSheet(`
      <div class="sheet-title"><h3>消費の内訳</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
      <div class="list-row"><div>基礎代謝 × 活動（${state.profile.activity}）</div><b>${fmt(s.t.maintain)} kcal</b></div>
      <div class="list-row"><div>運動</div><b>${fmt(s.ex)} kcal</b></div>
      <div class="list-row"><div>歩数</div><b>${fmt(s.st)} kcal</b></div>
      <div class="list-row"><div><b>合計</b></div><b>${fmt(s.burn)} kcal</b></div>
      <div class="hint" style="margin-top:8px">基礎代謝は ${fmt(s.t.bmr)} kcal。${infoBtn('target')} 目標の決め方</div>`, { short: true });
    $('#close').onclick = closeSheet;
  };
  if (notices.length) {
    $('#notice-more').onclick = () => {
      const full = [...s.t.warnings];
      if (low >= 3) full.push(`直近7日のうち${low}日、食べた量が基礎代謝（${fmt(s.t.bmr)}kcal）を下回っています。減らしすぎると代謝が下がって停滞・リバウンドしやすくなります。`);
      openSheet(`
        <div class="sheet-title"><h3>お知らせ</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
        ${full.map((w) => `<div class="notice">${esc(w)}</div>`).join('')}
        ${low >= 3 ? `<button class="linkbtn" data-info="adapt" style="margin-top:8px">減らしすぎると代謝が落ちる、とは？ ›</button>` : ''}`, { short: true });
      $('#close').onclick = closeSheet;
    };
  }
}

// 時間帯に合う食事（右下のボタン用）
function mealByHour() {
  const h = new Date().getHours();
  if (h >= 4 && h < 10) return 'breakfast';
  if (h >= 10 && h < 15) return 'lunch';
  if (h >= 15 && h < 17) return 'snack';
  if (h >= 17 && h < 23) return 'dinner';
  return 'snack';
}

// 食事タイルを押したとき：中身と追加
function openMealSheet(mealKey) {
  const m = MEALS.find((x) => x.key === mealKey);
  const items = day(ui.date).foods.filter((f) => f.meal === mealKey);
  const kcal = items.reduce((a, f) => a + f.kcal, 0);
  openSheet(`
    <div class="sheet-title"><h3>${m.label} <span class="meta">${fmt(kcal)} kcal</span></h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <ul class="items">
      ${items.map((f) => `
        <li class="item" data-food="${f.id}">
          <div><div class="name">${esc(f.name)}${isEst(f.key) ? EST_BADGE : ''}</div><div class="sub">${esc(qtyLabel(f))}・P${r1(f.p)} F${r1(f.f)} C${r1(f.c)}</div></div>
          <div class="kcal">${fmt(f.kcal)}</div>
          <button class="iconbtn item-del" data-delfood="${f.id}" aria-label="${esc(f.name)}を削除">${ic('x')}</button>
        </li>`).join('')}
    </ul>
    <div class="btnrow"><button class="btn primary" id="meal-add">${ic('plus')} ${m.label}に追加</button></div>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#meal-add').onclick = () => openFoodPicker(mealKey);
  document.querySelectorAll('#sheet-body [data-food]').forEach((li) => { li.onclick = () => openFoodEdit(li.dataset.food); });
  document.querySelectorAll('#sheet-body [data-delfood]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      const date = ui.date;
      const dd = day(date, true);
      const idx = dd.foods.findIndex((f) => f.id === b.dataset.delfood);
      if (idx < 0) return;
      const [removed] = dd.foods.splice(idx, 1);
      cleanupDay(date);
      save(); render();
      if (dd.foods.some((f) => f.meal === mealKey)) openMealSheet(mealKey); else closeSheet();
      toast(`${removed.name}を削除しました`, () => {
        const d2 = day(date, true);
        d2.foods.splice(Math.min(idx, d2.foods.length), 0, removed);
        save(); render();
        if (sheetIsOpen()) openMealSheet(mealKey);
      });
    };
  });
}

// 体重・歩数の入力
function openBodyInput(kind) {
  const d = day(ui.date);
  const isW = kind === 'weight';
  const cur = isW ? d.weight : d.steps;
  openSheet(`
    <div class="sheet-title"><h3>${isW ? '体重' : '歩数'}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="amount">
      <input type="number" inputmode="${isW ? 'decimal' : 'numeric'}" step="${isW ? 0.1 : 1}" id="bi-val" value="${cur ?? ''}" placeholder="${isW ? r1(weightOn(ui.date)) : '0'}">
      <span class="unit">${isW ? 'kg' : '歩'}</span>
    </div>
    ${isW ? '<div class="hint" style="text-align:center">朝、トイレのあとに測るのがおすすめです</div>' : '<div class="hint" style="text-align:center">スマホやウォッチの歩数を入れてください</div>'}
    <div class="btnrow">
      ${cur != null ? '<button class="btn ghost" id="bi-clear">消す</button>' : ''}
      <button class="btn primary" id="bi-ok">保存</button>
    </div>`, { short: true });
  const inp = $('#bi-val');
  setTimeout(() => inp.focus(), 50);
  const store = (val) => {
    const dd = day(ui.date, true);
    if (isW) dd.weight = val && val > 20 && val < 400 ? r1(val) : null;
    else dd.steps = val && val > 0 ? r0(val) : null;
    if (dd.src) { delete dd.src[kind]; if (!Object.keys(dd.src).length) delete dd.src; }
    cleanupDay(ui.date);
    save(); closeSheet(); render();
  };
  $('#close').onclick = closeSheet;
  $('#bi-ok').onclick = () => { store(num(inp.value)); if (isW && num(inp.value)) { haptic('success'); toast('体重を記録しました'); } };
  inp.onkeydown = (e) => { if (e.key === 'Enter') $('#bi-ok').click(); };
  if (cur != null) $('#bi-clear').onclick = () => store(null);
}

function qtyLabel(f) {
  if (f.mode === 'g') return `${r0(f.grams)}g`;
  return f.qty === 1 ? f.unit : `${f.unit} × ${f.qty}`;
}

/* =========================================================
   ボトムシート
   ========================================================= */
/* 下から出る画面は、ばねの動きで出し入れする（指で引いて閉じられる）。
   ばねの硬さは「戻るまでの時間 response」と「揺れの止まり方 damping」で決める（1.0 = 行き過ぎない） */
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const wideLayout = matchMedia('(min-width: 720px) and (min-height: 480px)');
const sheetMove = { y: 0, v: 0, raf: 0, closing: false };
function sheetHeight() { return $('#sheet').getBoundingClientRect().height || innerHeight; }
function setSheetY(y) {
  sheetMove.y = y;
  $('#sheet').style.transform = Math.abs(y) < 0.5 ? '' : `translateY(${y}px)`;
  $('#sheet-backdrop').style.opacity = String(Math.max(0, Math.min(1, 1 - y / sheetHeight())));
}
function springSheet(target, { v = 0, response = 0.32, damping = 1, done } = {}) {
  cancelAnimationFrame(sheetMove.raf);
  if (reduceMotion.matches || wideLayout.matches) { setSheetY(target); done?.(); return; }
  const k = (2 * Math.PI / response) ** 2, c = 4 * Math.PI * damping / response;
  const down = target > sheetMove.y;
  sheetMove.v = v;
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(0.032, (now - last) / 1000); last = now;
    sheetMove.v += (-k * (sheetMove.y - target) - c * sheetMove.v) * dt;
    const y = sheetMove.y + sheetMove.v * dt;
    // 閉じるときは画面の外に出た時点で終わり。戻るときは止まるまで
    if ((down && target > 0 && y >= target - 1) || (Math.abs(y - target) < 0.5 && Math.abs(sheetMove.v) < 20)) { setSheetY(target); done?.(); return; }
    setSheetY(y);
    sheetMove.raf = requestAnimationFrame(step);
  };
  sheetMove.raf = requestAnimationFrame(step);
}
function sheetIsOpen() { return !$('#sheet').hidden && !sheetMove.closing; }
function openSheet(html, { short = false } = {}) {
  const wasOpen = sheetIsOpen();
  sheetMove.closing = false;
  $('#sheet-body').innerHTML = html;
  $('#sheet').classList.toggle('short', short);
  $('#sheet').hidden = false;
  $('#sheet-backdrop').hidden = false;
  document.body.style.overflow = 'hidden';
  if (wasOpen) return;
  // 閉じかけの途中なら今の位置から戻す。そうでなければ画面の下から出す
  cancelAnimationFrame(sheetMove.raf);
  if (sheetMove.y <= 0) setSheetY(sheetHeight());
  springSheet(0, { response: 0.35 });
}
function closeSheet() {
  if ($('#sheet').hidden || sheetMove.closing) return;
  sheetMove.closing = true;
  document.body.style.overflow = '';
  springSheet(sheetHeight() + 20, {
    v: Math.max(sheetMove.v, 0), response: 0.3,
    done: () => {
      sheetMove.closing = false;
      $('#sheet').hidden = true;
      $('#sheet-backdrop').hidden = true;
      setSheetY(0);
    },
  });
}
$('#sheet-backdrop').onclick = closeSheet;

// つまみ・見出しのあたりを下に引くと閉じる。離したときの勢いで、閉じるか戻るかを決める
(() => {
  const sheet = $('#sheet');
  let drag = null;
  sheet.addEventListener('pointerdown', (e) => {
    if (wideLayout.matches || sheetMove.closing || e.button > 0) return;
    if (!e.target.closest('.sheet-handle, .sheet-title') || e.target.closest('button, input, select, textarea, a')) return;
    cancelAnimationFrame(sheetMove.raf);
    drag = { id: e.pointerId, startY: e.clientY - sheetMove.y, pts: [{ t: e.timeStamp, y: e.clientY }], moved: false };
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    let y = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(y) < 4) return;
    drag.moved = true;
    // 上に引いたときは、ゴムのように少しだけ動く
    if (y < 0) { const h = sheetHeight(); y = -(1 - 1 / (-y * 0.55 / h + 1)) * h; }
    setSheetY(y);
    drag.pts.push({ t: e.timeStamp, y: e.clientY });
    if (drag.pts.length > 6) drag.pts.shift();
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.moved) { springSheet(0); return; }
    // 直近の動きから速さ（px/秒）を出し、そのまま進んだら止まる位置を予想する
    const a = d.pts[0], b = d.pts[d.pts.length - 1];
    const v = b.t > a.t ? ((b.y - a.y) / (b.t - a.t)) * 1000 : 0;
    const land = sheetMove.y + (v / 1000) * (0.998 / (1 - 0.998));
    if (land > sheetHeight() * 0.5 && sheetMove.y > 0) { sheetMove.v = v; closeSheet(); }
    else springSheet(0, { v });
  };
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
})();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

/* ---------- ご意見箱（Googleフォームに送る。記録データは送らない） ---------- */
const FEEDBACK_URL = 'https://docs.google.com/forms/d/e/1FAIpQLScT4d_yjsnaJOefDbGcG7z8fuavjTuWts7xMsDRVLAghFQPhw/formResponse';
const FEEDBACK_ENTRY = { text: 'entry.866192120', screen: 'entry.1538385586', version: 'entry.1700730853' };
const FEEDBACK_SCREENS = ['全体', '今日', '食事を選ぶ', 'フィットネス（筋トレ）', 'フィットネス（有酸素・その他）', '記録（カレンダー・グラフ）', '設定', 'その他'];
async function appVersion() {
  try { return (await caches.keys()).find((k) => k.startsWith('calorie-'))?.replace('calorie-', '') || '不明'; } catch { return '不明'; }
}
// 検索で見つからなかった食品のリクエスト（ご意見箱と同じフォームに、検索した言葉だけを送る）
const requestedFoods = new Set();
async function requestFood(q, chain, btn) {
  const word = (chain ? `${chain}：` : '') + q.trim();
  if (requestedFoods.has(word)) { toast('リクエスト済みです'); return; }
  if (!navigator.onLine) { toast('ネットにつながっていません。つながってから送ってください'); return; }
  btn.disabled = true; btn.textContent = '送っています…';
  const body = new URLSearchParams({
    [FEEDBACK_ENTRY.text]: `【食品のリクエスト】${word}`,
    [FEEDBACK_ENTRY.screen]: '食事を選ぶ',
    [FEEDBACK_ENTRY.version]: await appVersion(),
  });
  try {
    await fetch(FEEDBACK_URL, { method: 'POST', mode: 'no-cors', body });
    requestedFoods.add(word);
    btn.textContent = 'リクエストしました';
    toast('リクエストを送りました。ありがとうございます');
  } catch {
    btn.disabled = false; btn.textContent = `「${q}」を入れてほしいとリクエスト`;
    toast('送れませんでした。時間をおいてもう一度お試しください');
  }
}
function openFeedback() {
  openSheet(`
    <div class="sheet-title"><h3>ご意見・ご要望</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form">
      <div><label>どの画面について</label><select id="fb-screen">${FEEDBACK_SCREENS.map((s) => `<option>${s}</option>`).join('')}</select></div>
      <div><label>内容</label><textarea id="fb-text" maxlength="2000" placeholder="例: 筋トレの記録で、前回の重さをもっと見やすくしてほしい"></textarea></div>
      <div class="hint">送られるのは、この文章・画面・アプリのバージョンだけです。体重や食事などの記録は送られません。返信はできません。</div>
      <button class="btn primary block" id="fb-send">送る</button>
    </div>`);
  $('#close').onclick = closeSheet;
  $('#fb-send').onclick = async () => {
    const text = $('#fb-text').value.trim();
    if (!text) { toast('内容を書いてください'); return; }
    if (!navigator.onLine) { toast('ネットにつながっていません。つながってから送ってください'); return; }
    const btn = $('#fb-send');
    btn.disabled = true; btn.textContent = '送っています…';
    const body = new URLSearchParams({
      [FEEDBACK_ENTRY.text]: text,
      [FEEDBACK_ENTRY.screen]: $('#fb-screen').value,
      [FEEDBACK_ENTRY.version]: await appVersion(),
    });
    try {
      // Googleフォームは中身を返さない（no-cors）。通信に失敗したときだけ catch に来る
      await fetch(FEEDBACK_URL, { method: 'POST', mode: 'no-cors', body });
      closeSheet(); toast('送りました。ありがとうございます');
    } catch {
      btn.disabled = false; btn.textContent = '送る';
      toast('送れませんでした。時間をおいてもう一度お試しください');
    }
  };
}

/* ---------- 食品を選ぶ ---------- */function allFoods() {
  const mine = state.myFoods.map((f) => ({ ...f, key: 'm' + f.id, cat: 'マイ食品', mine: true, yomi: '' }));
  return [...mine, ...BUILTIN_FOODS];
}
// お店のメニュー（js/shops.js）を食品と同じ形にする。キーは名前ベースなので再生成しても変わらない
let shopFoodCache = null;
// 推定の値か。公式の表示も「目安」なので、アプリに入っている食品（一般の食品 'b…'・お店 's:…'）はすべて推定とする。
// 自分で入れたもの（マイ食品・手入力）は付けない
function isEst(key) {
  return !!key && (key.startsWith('s:') || /^[bg]\d+$/.test(key));
}
const EST_BADGE = '<span class="est" title="推定の値">推定</span>';

function shopFoods() {
  if (shopFoodCache) return shopFoodCache;
  shopFoodCache = [];
  if (typeof SHOPS === 'undefined') return shopFoodCache;
  for (const s of SHOPS) {
    for (const [item, kcal, p, f, c] of s.items) {
      // お菓子などは名前の最後に「1袋(55g)」のような単位がある → 単位として出し、重さがあればグラムでも入れられるように
      const um = s.genre === 'お菓子' && item.match(/\s*(\d+(?:食分|小袋|個包装|袋|枚|箱|個|本|カップ|容器|包装|包|粒|パック|製品|切れ|杯|皿)(?:\s*[（(][^（()）]*[)）])?|\d+(?:\.\d+)?g)$/);
      const label = um ? item.slice(0, um.index).trim() : item;
      const gm = um && um[1].match(/([\d.]+)\s*g/);
      shopFoodCache.push({
        key: `s:${s.id}:${item}`, cat: 'お店', shop: s, chain: s.chain, item: label,
        name: `${s.chain} ${label}`, unit: um ? um[1].replace(/\s+/g, '') : '1食', g: gm ? Number(gm[1]) : null,
        kcal, p: p ?? 0, f: f ?? 0, c: c ?? 0, yomi: s.yomi,
      });
    }
  }
  return shopFoodCache;
}
function findFood(key) {
  if (key.startsWith('s:')) return shopFoods().find((f) => f.key === key);
  return allFoods().find((f) => f.key === key);
}
// よく使う漢字はひらがなに直してから比べる（「鳥むね」「鶏肉」「とりむねにく」でも探せるように）
const KANA_OF = [['唐揚げ', 'からあげ'], ['唐揚', 'からあげ'], ['生姜焼', 'しょうがやき'], ['天ぷら', 'てんぷら'], ['天麩羅', 'てんぷら'], ['親子', 'おやこ'], ['定食', 'ていしょく'], ['餃子', 'ぎょうざ'], ['炒飯', 'ちゃーはん'], ['釜玉', 'かまたま'], ['海老', 'えび'], ['鮭', 'さけ'], ['鮪', 'まぐろ'], ['焼き', 'やき'], ['焼', 'やき'], ['揚げ', 'あげ'],
  ['玉子', 'たまご'], ['丼', 'どん'], ['鶏', 'とり'], ['鳥', 'とり'], ['肉', 'にく'], ['豚', 'ぶた'], ['牛', 'ぎゅう'], ['卵', 'たまご']];
function searchNorm(s) {
  let t = norm(s);
  for (const [k, v] of KANA_OF) t = t.split(k).join(v);
  return t;
}
// 文字が順に並んでいれば当たり（間に別の文字があってよい）。「とりにく」→「とりむねにく」
function inOrder(h, t) {
  let i = 0;
  for (const ch of t) { i = h.indexOf(ch, i); if (i < 0) return false; i++; }
  return true;
}
// 「とりにく」「ぶたにく」「ぎゅうにく」で、その肉の品がまとめて出るように
function meatYomi(f) {
  if (f.cat !== '肉・魚・卵') return '';
  return /^(鶏|鳥)/.test(f.name) ? ' とりにく' : /^豚/.test(f.name) ? ' ぶたにく' : /^牛/.test(f.name) ? ' ぎゅうにく' : '';
}
function matchAll(list, q) {
  const toks = q.split(/[\s　]+/).map(searchNorm).filter(Boolean);
  if (!toks.length) return [];
  const hs = list.map((f) => [f, searchNorm(f.name + ' ' + f.yomi + meatYomi(f))]);
  const hit = hs.filter(([, h]) => toks.every((t) => h.includes(t))).map(([f]) => f);
  if (hit.length) return hit;
  // 1件もないときだけ、間を飛ばした一致も探す（1文字だけの言葉は広すぎるので除く）
  if (toks.some((t) => t.length < 2)) return [];
  return hs.filter(([, h]) => toks.every((t) => inOrder(h, t))).map(([f]) => f);
}
const MAX_RESULTS = 150;

function openFoodPicker(meal) {
  // cart: まとめて追加するカゴ [{food, qty}]。品を押すたびに1つずつ増える
  const pick = { meal, q: '', cat: state.recent.length ? '最近' : 'すべて', chain: null, cart: [] };
  const hasShops = shopFoods().length > 0;
  openSheet(`
    <div class="sheet-title">
      <h3>${MEALS.find((m) => m.key === meal).label}に追加</h3>
      <span class="title-acts"><button class="linkbtn" id="manual">手入力</button><button class="iconbtn" id="pick-close" aria-label="閉じる">${ic('x')}</button></span>
    </div>
    <input class="search" id="q" type="search" placeholder="${hasShops ? '食品名・店名で検索（例: すき家 牛丼）' : '食品名で検索（例: ごはん、からあげ）'}" autocomplete="off">
    <div class="chips" id="chips"></div>
    <div class="results" id="results"></div>
    <div class="btnrow cart-bar" id="cart" hidden></div>`);

  const cats = ['最近', ...(hasShops ? ['お店'] : []), 'すべて', 'マイ食品', ...FOOD_CATEGORIES];
  const inChain = () => pick.cat === 'お店' && pick.chain;
  const drawChips = () => {
    $('#chips').innerHTML = cats.map((c) => `<button class="chip ${pick.cat === c && (!pick.q || inChain()) ? 'active' : ''}" data-cat="${c}">${c}</button>`).join('');
    $('#chips').querySelectorAll('.chip').forEach((b) => {
      b.onclick = () => { pick.cat = b.dataset.cat; pick.chain = null; pick.q = ''; $('#q').value = ''; drawChips(); drawResults(); };
    });
  };
  const drawShopList = () => {
    $('#results').innerHTML = SHOP_GENRES.map((g) => {
      const shops = SHOPS.filter((s) => s.genre === g);
      if (!shops.length) return '';
      return `<div class="shop-genre">${g}</div><div class="shop-grid">${shops.map((s) => `
        <button class="shop-btn" data-chain="${s.id}">${esc(s.chain)}<small>${s.items.length}品</small></button>`).join('')}</div>`;
    }).join('');
    $('#results').querySelectorAll('[data-chain]').forEach((b) => {
      b.onclick = () => { pick.chain = b.dataset.chain; pick.q = ''; $('#q').value = ''; drawResults(); $('#results').scrollTop = 0; };
    });
  };
  const drawResults = () => {
    let list;
    let head = '';
    if (inChain()) {
      const s = SHOPS.find((x) => x.id === pick.chain);
      head = `<div class="chain-head"><button class="linkbtn" id="chain-back">‹ お店一覧</button>
        <span><b>${esc(s.chain)}</b>・${s.items.length}品</span></div>`;
      const mine = shopFoods().filter((f) => f.shop.id === pick.chain);
      list = pick.q ? matchAll(mine, pick.q) : mine;
    } else if (pick.q) {
      list = matchAll([...allFoods(), ...shopFoods()], pick.q);
    } else if (pick.cat === 'お店') {
      drawShopList();
      return;
    } else if (pick.cat === '最近') {
      list = state.recent.map(findFood).filter(Boolean);
    } else if (pick.cat === 'すべて') {
      list = allFoods();
    } else {
      list = allFoods().filter((f) => f.cat === pick.cat);
    }
    const shown = list.slice(0, MAX_RESULTS);
    $('#results').innerHTML = head + (list.length
      ? shown.map((f) => `
          <div class="result" data-key="${esc(f.key)}">
            <div><div class="name">${f.chain && !inChain() ? `<span class="chain-tag">${esc(f.chain)}</span>` : ''}${esc(f.item || f.name)}${f.mine ? '<span class="tag">マイ</span>' : ''}${isEst(f.key) ? EST_BADGE : ''}</div><div class="sub">${esc(f.unit)}・P${r1(f.p)} F${r1(f.f)} C${r1(f.c)}</div></div>
            <div class="kcal">${fmt(f.kcal)} kcal</div>
          </div>`).join('') + (list.length > shown.length ? `<div class="empty" style="padding:12px 4px">ほか${list.length - shown.length}件。言葉を足して絞り込んでください。</div>` : '')
      : `<div class="empty" style="padding:16px 4px">${pick.q ? `見つかりませんでした。「手入力」から追加できます。<button class="btn block" id="req-food" style="margin-top:12px">「${esc(pick.q)}」を入れてほしいとリクエスト</button>` : pick.cat === '最近' ? '最近使った食品はまだありません' : pick.cat === 'マイ食品' ? 'マイ食品はまだありません。「手入力」で保存できます。' : ''}</div>`);
    const req = $('#req-food');
    if (req) req.onclick = () => requestFood(pick.q, pick.chain, req);
    if (head) $('#chain-back').onclick = () => { pick.chain = null; pick.q = ''; $('#q').value = ''; drawChips(); drawResults(); };
    $('#results').querySelectorAll('.result').forEach((el) => {
      el.onclick = () => {
        const food = findFood(el.dataset.key);
        if (!food) return;
        const c = pick.cart.find((x) => x.food.key === food.key);
        if (c) c.qty += 1; else pick.cart.push({ food, qty: 1 });
        drawCart(); markCart();
      };
    });
    markCart();
  };
  // 一覧の品に、カゴに入っている数を出す
  const markCart = () => {
    $('#results').querySelectorAll('.result').forEach((el) => {
      const c = pick.cart.find((x) => x.food.key === el.dataset.key);
      el.classList.toggle('in-cart', !!c);
      el.querySelector('.cart-n')?.remove();
      if (c) el.querySelector('.kcal').insertAdjacentHTML('afterbegin', `<span class="cart-n">×${c.qty}</span>`);
    });
  };
  const drawCart = () => {
    const box = $('#cart');
    box.hidden = !pick.cart.length;
    if (!pick.cart.length) return;
    const kcal = pick.cart.reduce((t, x) => t + x.food.kcal * x.qty, 0);
    box.innerHTML = `
      <div class="cart-chips">${pick.cart.map((x, i) => `<button class="cart-chip" data-i="${i}">${esc(x.food.item || x.food.name)}${x.qty !== 1 ? ` ×${x.qty}` : ''} <span class="cart-minus">−0.5</span></button>`).join('')}</div>
      <button class="btn primary" id="cart-ok">${pick.cart.length}品・${fmt(kcal)} kcal を追加</button>`;
    box.querySelectorAll('.cart-chip').forEach((b) => {
      b.onclick = () => {
        const x = pick.cart[+b.dataset.i];
        if (x.qty > 0.5) x.qty = r1(x.qty - 0.5); else pick.cart.splice(+b.dataset.i, 1);
        drawCart(); markCart();
      };
    });
    $('#cart-ok').onclick = () => {
      const dd = day(ui.date, true);
      for (const { food, qty } of pick.cart) {
        const base = { kcal: food.kcal, p: food.p, f: food.f, c: food.c };
        dd.foods.push({
          id: uid(), meal: pick.meal, name: food.name, unit: food.unit, g: food.g, base,
          mode: 'qty', qty, grams: food.g ? food.g * qty : 100,
          kcal: r0(base.kcal * qty), p: r1(base.p * qty), f: r1(base.f * qty), c: r1(base.c * qty),
          key: food.key,
        });
        state.recent = [food.key, ...state.recent.filter((k) => k !== food.key)].slice(0, 30);
      }
      const n = pick.cart.length;
      save(); closeSheet(); render();
      haptic('success'); toast(`${n}品を追加しました`);
    };
  };

  // 変換が決まる前（下線付きの文字）でも探す。端末によっては変換中に input が来ないので、変換中の知らせとキーでも読み直す
  const qEl = $('#q');
  const onQ = () => { const v = qEl.value.trim(); if (v === pick.q) return; pick.q = v; drawChips(); drawResults(); };
  qEl.oninput = onQ;
  qEl.addEventListener('compositionupdate', () => setTimeout(onQ, 0));
  qEl.addEventListener('keyup', onQ);
  $('#manual').onclick = () => openManualFood(meal, pick.q);
  $('#pick-close').onclick = closeSheet;
  drawChips();
  drawResults();
}

/* ---------- 量を決める（新規・編集共通） ---------- */
function openAmount({ food, meal, entry }) {
  // food: 1単位あたりの値 {name, unit, g, kcal,p,f,c, key}
  const a = {
    meal,
    mode: entry ? entry.mode || 'qty' : 'qty',
    qty: entry ? entry.qty : 1,
    grams: entry ? entry.grams : food.g || 100,
  };
  const base = entry ? entry.base : { kcal: food.kcal, p: food.p, f: food.f, c: food.c };
  const g = entry ? entry.g : food.g;
  const unit = entry ? entry.unit : food.unit;
  const name = entry ? entry.name : food.name;

  const factor = () => (a.mode === 'g' && g ? a.grams / g : a.qty);

  openSheet(`
    <div class="sheet-title">
      <h3>${esc(name)}${isEst(entry ? entry.key : food.key) ? EST_BADGE : ''}</h3>
      <button class="iconbtn" id="close">${ic('x')}</button>
    </div>
    ${g ? `<div class="seg" id="mode"><button data-m="qty">${esc(unit)}単位</button><button data-m="g">グラム</button></div>` : `<div class="hint">1単位 = ${esc(unit)}</div>`}
    <div class="amount">
      <button class="stepper" id="minus">−</button>
      <input type="number" inputmode="decimal" id="amt">
      <button class="stepper" id="plus">＋</button>
    </div>
    <div class="hint" id="amt-unit" style="text-align:center;margin-top:-6px"></div>
    <div class="nutri" id="nutri"></div>
    <div style="margin-top:14px">
      <div class="seg" id="meal">${MEALS.map((m) => `<button data-meal="${m.key}">${m.label}</button>`).join('')}</div>
    </div>
    <div class="btnrow">
      ${entry ? '<button class="btn danger" id="del">削除</button>' : '<button class="btn ghost" id="back">戻る</button>'}
      <button class="btn primary" id="ok">${entry ? '保存' : '追加'}</button>
    </div>`, { short: true });

  const draw = () => {
    if (g) $('#mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === a.mode));
    $('#meal').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.meal === a.meal));
    $('#amt').value = a.mode === 'g' ? a.grams : a.qty;
    $('#amt-unit').textContent = a.mode === 'g' ? 'g' : `× ${unit}`;
    drawNutri();
  };
  const drawNutri = () => {
    const k = factor();
    $('#nutri').innerHTML = `
      <div><div class="l">kcal</div><div class="v">${fmt(base.kcal * k)}</div></div>
      <div><div class="l">P</div><div class="v">${r1(base.p * k)}</div></div>
      <div><div class="l">F</div><div class="v">${r1(base.f * k)}</div></div>
      <div><div class="l">C</div><div class="v">${r1(base.c * k)}</div></div>`;
  };
  const step = (dir) => {
    if (a.mode === 'g') a.grams = Math.max(0, a.grams + dir * 10);
    else a.qty = Math.max(0.5, r1(a.qty + dir * 0.5));
    draw();
  };

  if (g) $('#mode').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (b.dataset.m === a.mode) return;
      if (b.dataset.m === 'g') a.grams = r0(a.qty * g);
      else a.qty = Math.max(0.5, Math.round((a.grams / g) * 2) / 2);
      a.mode = b.dataset.m;
      draw();
    };
  });
  $('#meal').querySelectorAll('button').forEach((b) => { b.onclick = () => { a.meal = b.dataset.meal; draw(); }; });
  $('#minus').onclick = () => step(-1);
  $('#plus').onclick = () => step(1);
  $('#amt').oninput = (e) => {
    const v = num(e.target.value);
    if (v == null || v < 0) return;
    if (a.mode === 'g') a.grams = v; else a.qty = v;
    drawNutri();
  };
  $('#close').onclick = closeSheet;
  if (!entry) $('#back').onclick = () => openFoodPicker(meal);
  else $('#del').onclick = () => {
    const dd = day(ui.date, true);
    dd.foods = dd.foods.filter((f) => f.id !== entry.id);
    cleanupDay(ui.date);
    save(); closeSheet(); render(); toast('削除しました');
  };

  $('#ok').onclick = () => {
    const k = factor();
    if (!(k > 0)) { toast('量を入力してください'); return; }
    const rec = {
      id: entry ? entry.id : uid(),
      meal: a.meal, name, unit, g, base,
      mode: a.mode, qty: a.qty, grams: a.grams,
      kcal: r0(base.kcal * k), p: r1(base.p * k), f: r1(base.f * k), c: r1(base.c * k),
      key: entry ? entry.key : food.key,
    };
    const dd = day(ui.date, true);
    if (entry) {
      dd.foods = dd.foods.map((f) => (f.id === entry.id ? rec : f));
    } else {
      dd.foods.push(rec);
      if (rec.key) state.recent = [rec.key, ...state.recent.filter((x) => x !== rec.key)].slice(0, 30);
    }
    save(); closeSheet(); render();
    haptic('success'); toast(entry ? '保存しました' : `${name}を追加しました`);
  };
  draw();
}

function openFoodEdit(id) {
  const entry = day(ui.date).foods.find((f) => f.id === id);
  if (entry) openAmount({ entry, meal: entry.meal });
}

/* ---------- 手入力 ---------- */
function openManualFood(meal, presetName = '') {
  openSheet(`
    <div class="sheet-title"><h3>手入力</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form">
      <div><label>食品名</label><input type="text" id="m-name" value="${esc(presetName)}" placeholder="例: 会社の近くの定食"></div>
      <div class="row2">
        <div><label>単位</label><input type="text" id="m-unit" value="1人前"></div>
        <div><label>カロリー (kcal)</label><input type="number" inputmode="numeric" id="m-kcal"></div>
      </div>
      <div class="row4" style="grid-template-columns:repeat(3,1fr)">
        <div><label>たんぱく質 g</label><input type="number" inputmode="decimal" id="m-p" placeholder="0"></div>
        <div><label>脂質 g</label><input type="number" inputmode="decimal" id="m-f" placeholder="0"></div>
        <div><label>炭水化物 g</label><input type="number" inputmode="decimal" id="m-c" placeholder="0"></div>
      </div>
      <label class="check"><input type="checkbox" id="m-save" checked> マイ食品に保存して次回から検索に出す</label>
    </div>
    <div class="btnrow">
      <button class="btn ghost" id="back">戻る</button>
      <button class="btn primary" id="ok">次へ</button>
    </div>`, { short: true });

  $('#close').onclick = closeSheet;
  $('#back').onclick = () => openFoodPicker(meal);
  $('#ok').onclick = () => {
    const name = $('#m-name').value.trim();
    const kcal = num($('#m-kcal').value);
    if (!name || kcal == null) { toast('食品名とカロリーを入力してください'); return; }
    const food = {
      name, unit: $('#m-unit').value.trim() || '1人前', g: null, kcal,
      p: num($('#m-p').value) || 0, f: num($('#m-f').value) || 0, c: num($('#m-c').value) || 0,
    };
    if ($('#m-save').checked) {
      const id = uid();
      state.myFoods.unshift({ id, ...food });
      food.key = 'm' + id;
      save();
    }
    openAmount({ food, meal });
  };
}

/* ---------- 運動 ---------- */
function openExercisePicker() {
  openSheet(`
    <div class="sheet-title"><h3>運動を追加</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <input class="search" id="q" type="search" placeholder="運動を検索" autocomplete="off">
    <div class="results" id="results" style="margin-top:8px"></div>
    <button class="btn ghost block" id="custom" style="margin-top:10px">消費カロリーを直接入力</button>`);
  const draw = (q = '') => {
    const nq = norm(q);
    const list = EXERCISES.filter((e) => norm(e.name).includes(nq));
    const w = weightOn(ui.date);
    $('#results').innerHTML = list.map((e, i) => `
      <div class="result" data-i="${EXERCISES.indexOf(e)}">
        <div><div class="name">${esc(e.name)}</div><div class="sub">${e.mets} METs</div></div>
        <div class="kcal">30分 ${fmt(exerciseKcal(e.mets, 30, w))} kcal</div>
      </div>`).join('');
    $('#results').querySelectorAll('.result').forEach((el) => {
      el.onclick = () => openExerciseAmount({ ex: EXERCISES[el.dataset.i] });
    });
  };
  $('#q').oninput = (e) => draw(e.target.value.trim());
  $('#close').onclick = closeSheet;
  $('#custom').onclick = () => openExerciseCustom();
  draw();
}

const MIN_VALS = Array.from({ length: 48 }, (_, i) => (i + 1) * 5); // 5〜240分
function openExerciseAmount({ ex, entry }) {
  const name = entry ? entry.name : ex.name;
  const mets = entry ? entry.mets : ex.mets;
  let min = entry ? entry.min : 30;
  const w = weightOn(ui.date);

  openSheet(`
    <div class="sheet-title"><h3>${esc(name)}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="wp-top">
      <button class="wp-pm" id="minus" aria-label="5分 減らす">−5</button>
      <label class="wp-val"><input type="number" inputmode="numeric" id="amt"><span>分</span></label>
      <button class="wp-pm" id="plus" aria-label="5分 増やす">＋5</button>
    </div>
    ${wheelHtml('min-wheel', MIN_VALS, (m) => `${m}分`)}
    <div style="text-align:center;margin-top:12px;font-size:22px;font-weight:800" id="kcal"></div>
    <div class="hint" style="text-align:center">(${mets} METs − 1) × ${r1(w)}kg × 時間 × 1.05</div>
    <div class="btnrow">
      ${entry ? '<button class="btn danger" id="del">削除</button>' : '<button class="btn ghost" id="back">戻る</button>'}
      <button class="btn primary" id="ok">${entry ? '保存' : '追加'}</button>
    </div>`, { short: true });

  const showKcal = () => { $('#kcal').textContent = `−${fmt(exerciseKcal(mets, min, w))} kcal`; };
  const wh = bindWheel($('#min-wheel'), MIN_VALS, min, (v) => { min = v; $('#amt').value = v; showKcal(); });
  const draw = () => { $('#amt').value = min; showKcal(); wh.go(min); };
  $('#minus').onclick = () => { min = Math.max(5, Math.ceil(min / 5) * 5 - 5); draw(); };
  $('#plus').onclick = () => { min = Math.floor(min / 5) * 5 + 5; draw(); };
  $('#amt').oninput = (e) => {
    const v = num(e.target.value);
    if (v == null || v < 0) return;
    min = v; showKcal(); wh.go(v);
  };
  $('#close').onclick = closeSheet;
  if (entry) $('#del').onclick = () => deleteExercise(entry.id);
  else $('#back').onclick = openExercisePicker;
  $('#ok').onclick = () => {
    if (!(min > 0)) { toast('時間を入力してください'); return; }
    const rec = { id: entry ? entry.id : uid(), name, mets, min, kcal: r0(exerciseKcal(mets, min, w)) };
    upsertExercise(rec, !!entry);
  };
  draw();
}

function openExerciseCustom(entry) {
  openSheet(`
    <div class="sheet-title"><h3>消費カロリーを直接入力</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form">
      <div><label>内容</label><input type="text" id="c-name" value="${esc(entry ? entry.name : '')}" placeholder="例: ジムのマシン"></div>
      <div><label>消費カロリー (kcal)</label><input type="number" inputmode="numeric" id="c-kcal" value="${entry ? entry.kcal : ''}"></div>
      <div class="hint">スマートウォッチなどの値を入れる場合は「アクティブカロリー」（安静時を除いた分）を入れてください。</div>
    </div>
    <div class="btnrow">
      ${entry ? '<button class="btn danger" id="del">削除</button>' : '<button class="btn ghost" id="back">戻る</button>'}
      <button class="btn primary" id="ok">${entry ? '保存' : '追加'}</button>
    </div>`, { short: true });
  $('#close').onclick = closeSheet;
  if (entry) $('#del').onclick = () => deleteExercise(entry.id);
  else $('#back').onclick = openExercisePicker;
  $('#ok').onclick = () => {
    const name = $('#c-name').value.trim() || '運動';
    const kcal = num($('#c-kcal').value);
    if (!(kcal > 0)) { toast('消費カロリーを入力してください'); return; }
    upsertExercise({ id: entry ? entry.id : uid(), name, mets: null, min: null, kcal: r0(kcal) }, !!entry);
  };
}

function upsertExercise(rec, isEdit) {
  const dd = day(ui.date, true);
  if (isEdit) dd.exercises = dd.exercises.map((e) => (e.id === rec.id ? rec : e));
  else dd.exercises.push(rec);
  save(); closeSheet(); render();
  haptic('success'); toast(isEdit ? '保存しました' : `${rec.name}を追加しました`);
}
function deleteExercise(id) {
  const dd = day(ui.date, true);
  dd.exercises = dd.exercises.filter((e) => e.id !== id);
  cleanupDay(ui.date);
  save(); closeSheet(); render(); toast('削除しました');
}
function openExerciseEdit(id) {
  const entry = day(ui.date).exercises.find((e) => e.id === id);
  if (!entry) return;
  if (entry.mets) openExerciseAmount({ entry });
  else openExerciseCustom(entry);
}

/* =========================================================
   記録（カレンダー・グラフ）
   ========================================================= */
function renderGraph() {
  $('#topbar').innerHTML = `<h1>記録</h1>
    <div class="seg" id="range" style="width:180px">${[7, 30, 90].map((n) => `<button data-n="${n}">${n}日</button>`).join('')}</div>`;
  $('#range').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', +b.dataset.n === ui.range);
    b.onclick = () => { ui.range = +b.dataset.n; render(); };
  });

  const end = todayStr();
  const dates = [];
  for (let i = ui.range - 1; i >= 0; i--) dates.push(addDays(end, -i));

  // 体重
  const wpts = dates.map((d, i) => ({ i, d, w: state.days[d]?.weight || null })).filter((p) => p.w);
  const avg = dates.map((d, i) => {
    const ws = [];
    for (let k = 0; k < 7; k++) { const w = state.days[addDays(d, -k)]?.weight; if (w) ws.push(w); }
    return ws.length ? { i, w: ws.reduce((a, b) => a + b, 0) / ws.length } : null;
  }).filter(Boolean);

  // 収支
  const bals = dates.map((d, i) => {
    if (!state.days[d]?.foods.length) return null;
    const s = summary(d);
    return { i, d, bal: s.balance, intake: s.intake, burn: s.burn };
  }).filter(Boolean);

  const logged = bals.length;
  const mean = (arr, k) => (arr.length ? arr.reduce((a, x) => a + x[k], 0) / arr.length : 0);
  const totalBal = bals.reduce((a, x) => a + x.bal, 0);
  const firstW = wpts[0]?.w, lastW = wpts[wpts.length - 1]?.w;

  $('#view-graph').innerHTML = `
    ${calendarCardHtml()}
    <div class="range-note">下のグラフの期間：右上の ${ui.range}日</div>
    <div class="card">
      <h2><span>体重 ${infoBtn('weight')}</span> <span class="meta">${wpts.length ? `${r1(lastW)}kg${wpts.length > 1 ? `（期間内 ${lastW - firstW >= 0 ? '+' : ''}${r1(lastW - firstW)}kg）` : ''}` : ''}</span></h2>
      ${wpts.length ? weightChart(dates, wpts, avg) : '<div class="empty">体重の記録がまだありません。「今日」の画面で入力できます。</div>'}
    </div>
    <div class="card">
      <h2>カロリー収支 <span class="meta">食事を記録した日のみ</span></h2>
      ${logged ? balanceChart(dates, bals) : '<div class="empty">食事の記録がまだありません。</div>'}
      <div class="legend"><span><i style="background:var(--good)"></i>マイナス（減る方向）</span><span><i style="background:var(--warn)"></i>プラス（増える方向）</span></div>
    </div>
    <div class="card">
      <h2>期間のまとめ <span class="meta">${logged}日分の記録</span></h2>
      <div class="statgrid">
        <div class="stat"><div class="label">平均摂取</div><div class="value">${fmt(mean(bals, 'intake'))}<small>kcal/日</small></div></div>
        <div class="stat"><div class="label">平均消費</div><div class="value">${fmt(mean(bals, 'burn'))}<small>kcal/日</small></div></div>
        <div class="stat"><div class="label">平均収支</div><div class="value ${mean(bals, 'bal') > 0 ? 'pos' : 'neg'}">${mean(bals, 'bal') > 0 ? '+' : '−'}${fmt(Math.abs(mean(bals, 'bal')))}<small>kcal/日</small></div></div>
        <div class="stat"><div class="label">収支から見た体重変化</div><div class="value">${totalBal >= 0 ? '+' : '−'}${r1(Math.abs(totalBal) / KCAL_PER_KG)}<small>kg</small></div></div>
      </div>
      <div class="hint" style="margin-top:8px">体脂肪1kg ≒ 7,200kcal として計算。日々の体重は水分などで上下するので、7日平均の動きを見るのがおすすめです。</div>
    </div>
    ${trainingCardHtml()}`;
  bindCalendarCard();
  bindTrainingCard();
}

const CW = 340, CH = 170, PADL = 32, PADR = 8, PADT = 10, PADB = 20;

function xScale(n) {
  return (i) => PADL + (n <= 1 ? 0 : (i / (n - 1)) * (CW - PADL - PADR));
}
function xLabels(dates, x) {
  const n = dates.length;
  const idx = n <= 7 ? dates.map((_, i) => i) : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1];
  return idx.map((i) => {
    const d = parseYmd(dates[i]);
    const anchor = i === n - 1 && n > 1 ? 'end' : i === 0 && n > 7 ? 'start' : 'middle';
    return `<text x="${x(i)}" y="${CH - 4}" text-anchor="${anchor}">${d.getMonth() + 1}/${d.getDate()}</text>`;
  }).join('');
}

function weightChart(dates, pts, avg) {
  const goal = state.profile.goalWeight;
  const vals = pts.map((p) => p.w);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (goal && goal > lo - 3 && goal < hi + 3) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
  const pad = Math.max(0.5, (hi - lo) * 0.15);
  lo = Math.floor((lo - pad) * 2) / 2; hi = Math.ceil((hi + pad) * 2) / 2;
  const x = xScale(dates.length);
  const y = (w) => PADT + (1 - (w - lo) / (hi - lo)) * (CH - PADT - PADB);
  const ticks = [lo, (lo + hi) / 2, hi];
  const line = (arr) => arr.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.w).toFixed(1)}`).join('');
  const showGoal = goal && goal >= lo && goal <= hi;

  return `<svg class="chart" viewBox="0 0 ${CW} ${CH}">
    ${ticks.map((t) => `<line class="grid" x1="${PADL}" x2="${CW - PADR}" y1="${y(t)}" y2="${y(t)}"/><text x="${PADL - 4}" y="${y(t) + 3}" text-anchor="end">${r1(t)}</text>`).join('')}
    ${showGoal ? `<line x1="${PADL}" x2="${CW - PADR}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--warn)" stroke-dasharray="4 3" stroke-width="1.5"/>` : ''}
    ${avg.length > 1 ? `<path d="${line(avg)}" fill="none" stroke="var(--p)" stroke-width="2" opacity=".8"/>` : ''}
    ${pts.length > 1 ? `<path d="${line(pts)}" fill="none" stroke="var(--accent)" stroke-width="1.5" opacity=".5"/>` : ''}
    ${pts.map((p) => `<circle cx="${x(p.i)}" cy="${y(p.w)}" r="${dates.length > 30 ? 2 : 3}" fill="var(--accent)"/>`).join('')}
    ${xLabels(dates, x)}
  </svg>
  <div class="legend"><span><i style="background:var(--accent)"></i>体重</span><span><i style="background:var(--p)"></i>7日平均</span>${showGoal ? `<span><i style="background:var(--warn)"></i>目標 ${goal}kg</span>` : goal ? `<span>目標 ${goal}kg（グラフの範囲外）</span>` : ''}</div>`;
}

function balanceChart(dates, bals) {
  const m = Math.max(500, ...bals.map((b) => Math.abs(b.bal)));
  const lim = Math.ceil(m / 500) * 500;
  const x = xScale(dates.length);
  const y = (v) => PADT + (1 - (v + lim) / (2 * lim)) * (CH - PADT - PADB);
  const slot = (CW - PADL - PADR) / Math.max(1, dates.length);
  const bw = Math.max(2, Math.min(22, slot * 0.7));
  return `<svg class="chart" viewBox="0 0 ${CW} ${CH}">
    ${[-lim, 0, lim].map((t) => `<line class="grid" x1="${PADL}" x2="${CW - PADR}" y1="${y(t)}" y2="${y(t)}"/><text x="${PADL - 4}" y="${y(t) + 3}" text-anchor="end">${t > 0 ? '+' : ''}${t}</text>`).join('')}
    ${bals.map((b) => {
      const top = Math.min(y(b.bal), y(0)), h = Math.abs(y(b.bal) - y(0));
      return `<rect x="${x(b.i) - bw / 2}" y="${top}" width="${bw}" height="${Math.max(1, h)}" rx="2" fill="${b.bal > 0 ? 'var(--warn)' : 'var(--good)'}"/>`;
    }).join('')}
    ${xLabels(dates, x)}
  </svg>`;
}

/* =========================================================
   設定
   ========================================================= */
function profileForm(p) {
  p = p || { sex: 'male', birthYear: new Date().getFullYear() - 35, heightCm: '', weightKg: '', activity: 1.375, goalWeight: '', pace: 'normal', proteinPerKg: 1.6 };
  const ageNow = new Date().getFullYear() - p.birthYear;
  return `
    <div class="form" id="pform">
      <div class="row2">
        <div><label>性別</label>
          <select id="p-sex"><option value="male" ${p.sex === 'male' ? 'selected' : ''}>男性</option><option value="female" ${p.sex === 'female' ? 'selected' : ''}>女性</option></select></div>
        <div><label>年齢</label><input type="number" inputmode="numeric" id="p-age" value="${ageNow}"></div>
      </div>
      <div class="row2">
        <div><label>身長 (cm)</label><input type="number" inputmode="decimal" id="p-height" value="${p.heightCm}"></div>
        <div><label>${state.profile ? '基準の体重 (kg)' : '今の体重 (kg)'}</label><input type="number" inputmode="decimal" step="0.1" id="p-weight" value="${p.weightKg}"></div>
      </div>
      <div>
        <label>活動レベル（運動・歩数は別に記録するので、それ以外の普段の生活で選んでください）${infoBtn('activity')}</label>
        <div class="radio-cards">
          ${ACTIVITY_LEVELS.map((a) => `
            <label class="radio-card"><input type="radio" name="p-act" value="${a.value}" ${+p.activity === a.value ? 'checked' : ''}>
              <div><div class="t">${a.label}（×${a.value}）</div><div class="d">${a.desc}</div></div></label>`).join('')}
        </div>
      </div>
      <div class="row2">
        <div><label>目標体重 (kg)</label><input type="number" inputmode="decimal" step="0.1" id="p-goal" value="${p.goalWeight ?? ''}" placeholder="任意"></div>
        <div><label>ペース ${state.profile ? infoBtn('deficit') : ''}</label><select id="p-pace">${Object.entries(PACES).map(([k, v]) => `<option value="${k}" ${(p.pace || 'normal') === k ? 'selected' : ''}>${v.label}${k === 'normal' ? '（おすすめ）' : ''}</option>`).join('')}</select></div>
      </div>
      <div class="hint">1日の差：減らすときは維持カロリーの ${Object.values(PACES).map((v) => `${v.label} −${Math.round(v.lossPct * 100)}%`).join('／')}、増やすときは ${Object.values(PACES).map((v) => `+${v.gain}`).join('／')}kcal。食べる量は ${fmt(MIN_INTAKE.female)}kcal（女性）／${fmt(MIN_INTAKE.male)}kcal（男性）より下げません（基礎代謝のほうが多ければ基礎代謝まで）。到着の目安日は設定画面の上に出ます。</div>
      <div><label>たんぱく質の目標（体重1kgあたりのg）${state.profile ? infoBtn('pfc') : ''}</label><input type="number" inputmode="decimal" step="0.1" id="p-protein" value="${p.proteinPerKg ?? 1.6}"></div>
      <div class="hint">目安: 健康維持 1.0、減量中 1.2〜1.6、筋トレ中 1.6〜2.0</div>
    </div>`;
}

function readProfileForm() {
  const age = num($('#p-age').value);
  const h = num($('#p-height').value);
  const w = num($('#p-weight').value);
  if (!(age > 5 && age < 120) || !(h > 80 && h < 250) || !(w > 20 && w < 400)) {
    toast('年齢・身長・体重を正しく入力してください');
    return null;
  }
  const goal = num($('#p-goal').value);
  return {
    sex: $('#p-sex').value,
    birthYear: new Date().getFullYear() - age,
    heightCm: h,
    weightKg: w,
    activity: +document.querySelector('input[name=p-act]:checked').value,
    goalWeight: goal && goal > 20 ? goal : null,
    pace: $('#p-pace').value,
    proteinPerKg: num($('#p-protein').value) || 1.6,
  };
}

function renderOnboarding() {
  $('#tabbar').hidden = true;
  ['today', 'fitness', 'graph'].forEach((v) => { $('#view-' + v).hidden = true; });
  $('#view-settings').hidden = false;
  $('#topbar').innerHTML = '<h1>はじめに</h1>';
  $('#view-settings').innerHTML = `
    <div class="card">
      <div class="welcome">
        <div class="welcome-ic">${ic('bowl')}</div>
        <h2>たべトレへようこそ</h2>
        <p>消費カロリーと目標を計算するために、まずプロフィールを入れてください。データはこの端末の中だけに保存されます。</p>
      </div>
    </div>
    <div class="card">${profileForm(null)}
      <button class="btn primary block" id="start" style="margin-top:16px">はじめる</button>
    </div>`;
  $('#start').onclick = () => {
    const p = readProfileForm();
    if (!p) return;
    state.profile = p;
    // 入力した体重を今日の記録にもする
    day(todayStr(), true).weight = r1(p.weightKg);
    save();
    setTab('today');
  };
}

function renderSettings() {
  $('#topbar').innerHTML = '<h1>設定</h1>';
  const t = targets(todayStr());
  $('#view-settings').innerHTML = `
    <div class="card">
      <h2>今日の目標 ${infoBtn('deficit')}</h2>
      <div class="statgrid">
        <div class="stat"><div class="label">基礎代謝</div><div class="value">${fmt(t.bmr)}<small>kcal</small></div></div>
        <div class="stat"><div class="label">維持カロリー</div><div class="value">${fmt(t.maintain)}<small>kcal</small></div></div>
        <div class="stat"><div class="label">目標摂取</div><div class="value">${fmt(t.intake)}<small>kcal</small></div></div>
        <div class="stat"><div class="label">${infoBtn('deficit')} 1日の${t.deficit >= 0 ? '不足' : '上乗せ'}</div><div class="value">${fmt(Math.abs(t.deficit))}<small>kcal</small></div></div>
      </div>
      ${t.daysLeft ? `<div class="hint" style="margin-top:8px">目標まであと${r1(Math.abs(t.weight - state.profile.goalWeight))}kg・このペースなら <b>${(() => { const g = parseYmd(addDays(todayStr(), t.daysLeft)); return `${g.getFullYear()}年${g.getMonth() + 1}月`; })()}ごろ</b>（約${Math.round(t.daysLeft / 7)}週間）</div>` : ''}
    </div>

    <div class="card">
      <h2>プロフィールと目標</h2>
      ${profileForm(state.profile)}
      <button class="btn primary block" id="psave" style="margin-top:16px">保存</button>
    </div>

    <div class="card">
      <h2>マイ食品 <span class="meta">${state.myFoods.length}件</span></h2>
      ${state.myFoods.length ? state.myFoods.map((f) => `
        <div class="list-row">
          <div><div>${esc(f.name)}</div><div class="hint" style="margin:0">${esc(f.unit)}・${fmt(f.kcal)}kcal・P${r1(f.p)} F${r1(f.f)} C${r1(f.c)}</div></div>
          <button class="linkbtn danger" data-delfood="${f.id}">削除</button>
        </div>`).join('') : '<div class="empty">食事の「手入力」で保存した食品がここに並びます</div>'}
    </div>

    ${HEALTH ? `<div class="card">
      <h2>ヘルスケア</h2>
      <div class="list-row">
        <div><div>歩数と体重を読み込む</div><div class="hint" style="margin:0">${state.health?.on ? '開くたびに直近2週間ぶんを読み込みます。手で入れた値は上書きしません' : 'iPhone の「ヘルスケア」から自動で入ります'}</div></div>
        <button class="linkbtn" id="health">${state.health?.on ? '今すぐ読む' : '連携する'}</button>
      </div>
      ${state.health?.on ? '<div class="list-row"><div>連携をやめる</div><button class="linkbtn" id="health-off">やめる</button></div>' : ''}
    </div>` : ''}

    <div class="card">
      <h2>クラウドと AI 連携</h2>
      ${state.cloud?.on ? `
      <div class="list-row">
        <div><div>クラウドと同期中</div><div class="hint" style="margin:0">${state.cloud.last ? `最後の同期 ${cloudTime(state.cloud.last)}` : 'まだ同期していません'}</div></div>
        <button class="linkbtn" id="cloud-now">今すぐ同期</button>
      </div>
      <div class="list-row">
        <div><div>AI と連携</div><div class="hint" style="margin:0">Claude などの AI から食事・筋トレを記録・確認できます</div></div>
        <button class="linkbtn" id="cloud-link">連携コード</button>
      </div>
      <div class="list-row"><div>同期をやめる</div><button class="linkbtn" id="cloud-off">やめる</button></div>` : `
      <div class="list-row">
        <div><div>クラウドと同期する</div><div class="hint" style="margin:0">記録をサーバーにも置きます。AI と連携するのに必要です</div></div>
        <button class="linkbtn" id="cloud-on">始める</button>
      </div>`}
    </div>

    <div class="card">
      <h2>画面の色</h2>
      <div class="seg" id="theme">${[['dark', '暗い'], ['light', '明るい']].map(([k, l]) => `<button data-k="${k}" class="${getTheme() === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    </div>

    <div class="card">
      <h2>データ</h2>
      <div class="list-row">
        <div><div>バックアップを書き出す</div><div class="hint" style="margin:0">機種変更の前に保存しておけます</div></div>
        <button class="linkbtn" id="export">書き出し</button>
      </div>
      <div class="list-row">
        <div><div>バックアップから戻す</div><div class="hint" style="margin:0">今のデータは置き換わります</div></div>
        <button class="linkbtn" id="import">読み込み</button>
        <input type="file" id="importfile" accept="application/json,.json" hidden>
      </div>
      <div class="list-row">
        <div><div>すべてのデータを削除</div></div>
        <button class="linkbtn danger" id="reset">削除</button>
      </div>
    </div>
    <div class="card">
      <h2>データの出どころ</h2>
      <div class="hint" style="margin:0 0 8px">食品の栄養：日本食品標準成分表（八訂）（文部科学省）、各お店の公式の栄養成分表。お店の値の一部は推定です。</div>
      <div class="hint" style="margin:0">筋トレ種目の名前・説明・筋肉・METs の一部：${GUIDE_CREDIT}</div>
    </div>
    <div class="card">
      <h2>ご意見・ご要望</h2>
      <div class="list-row">
        <div><div>ご意見箱</div><div class="hint" style="margin:0">使いにくい所や、ほしい機能を送れます</div></div>
        <button class="linkbtn" id="feedback">書く</button>
      </div>
    </div>
    <div class="foot">たべトレ v1.0 ・ ${state.cloud?.on ? 'データはこの端末とクラウドに保存されています' : 'データはこの端末内にのみ保存されています'}</div>`;

  $('#feedback').onclick = openFeedback;
  $('#theme').querySelectorAll('button').forEach((b) => { b.onclick = () => { setTheme(b.dataset.k); render(); }; });
  if ($('#health')) $('#health').onclick = async () => {
    if (!state.health?.on) {
      try { await HEALTH.requestAuth(); } catch (e) { toast('ヘルスケアに連携できませんでした: ' + (e?.message || e)); return; }
      state.health = { on: true };
      save(); render();
    }
    syncHealth(true);
  };
  if ($('#cloud-on')) $('#cloud-on').onclick = async () => {
    if (!confirm('記録（食事・運動・体重・歩数と目標）をたべトレのサーバーに送って保存します。よろしいですか？')) return;
    try {
      const r = await cloudPost('/api/register', {});
      state.cloud = { on: true, userId: r.userId, token: r.token, since: 0, pushed: 0, last: 0 };
      save(); render();
      await syncCloud(true);
    } catch (e) { toast('サーバーにつながりませんでした: ' + (e?.message || e)); }
  };
  if ($('#cloud-now')) $('#cloud-now').onclick = () => syncCloud(true);
  if ($('#cloud-link')) $('#cloud-link').onclick = openLinkCode;
  if ($('#cloud-off')) $('#cloud-off').onclick = () => {
    if (!confirm('クラウドとの同期をやめますか？（この端末の記録はそのまま残ります。AI との連携も使えなくなります）')) return;
    state.cloud = { on: false };
    save(); render(); toast('同期をやめました');
  };
  if ($('#health-off')) $('#health-off').onclick = () => {
    state.health = { on: false };
    save(); render(); toast('連携をやめました（読み込んだ値は残ります）');
  };
  $('#psave').onclick = () => {
    const p = readProfileForm();
    if (!p) return;
    state.profile = p;
    save(); render(); toast('保存しました');
  };
  document.querySelectorAll('[data-delfood]').forEach((b) => {
    b.onclick = () => {
      const f = state.myFoods.find((x) => x.id === b.dataset.delfood);
      if (!confirm(`「${f.name}」をマイ食品から削除しますか？（記録済みの食事は残ります）`)) return;
      state.myFoods = state.myFoods.filter((x) => x.id !== f.id);
      state.recent = state.recent.filter((k) => k !== 'm' + f.id);
      save(); render();
    };
  });
  $('#export').onclick = exportData;
  $('#import').onclick = () => $('#importfile').click();
  $('#importfile').onchange = importData;
  $('#reset').onclick = () => {
    if (!confirm('すべての記録とプロフィールを削除します。元に戻せません。よろしいですか？')) return;
    localStorage.removeItem(STORE_KEY);
    clearFiles();
    state = emptyState(); snapDays(); loadError = null;
    ui.date = todayStr();
    render();
  };
}

async function exportData() {
  const json = JSON.stringify({ ...state, cloud: undefined }, null, 1); // 同期の鍵はバックアップに入れない
  // アプリ版：一時ファイルに書いて、iPhone の「共有」画面を出す（「ファイル」に保存・AirDrop など）
  const Share = window.Capacitor?.Plugins?.Share;
  if (FS && Share) {
    try {
      const r = await FS.writeFile({ path: `tabetore-backup-${todayStr()}.json`, data: json, directory: 'CACHE', encoding: 'utf8' });
      await Share.share({ title: 'たべトレのバックアップ', files: [r.uri] });
    } catch (e) {
      if (!/cancel/i.test(e?.message || '')) { console.error(e); toast('書き出せませんでした: ' + (e?.message || e)); }
    }
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tabetore-backup-${todayStr()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      const next = migrate(data);
      if (!confirm('バックアップの内容で今のデータを置き換えます。よろしいですか？')) return;
      if (state.cloud?.on) next.cloud = { ...state.cloud, pushed: 0 };
      state = next; snapDays(); loadError = null;
      save(); render(); haptic('success'); toast('読み込みました');
    } catch (err) {
      toast('読み込めませんでした: ' + err.message);
    }
  };
  reader.readAsText(file);
  e.target.value = '';
}

/* =========================================================
   起動
   ========================================================= */
// iPhone の Safari は、これが無いと「押している間」の見た目（:active）を出さない
document.addEventListener('touchstart', () => {}, { passive: true });
document.querySelectorAll('.tabbar button').forEach((b) => { b.onclick = () => setTab(b.dataset.tab); });

/* ---------- ヘルスケア（アプリ版だけ）：歩数と体重を読み込む ---------- */
var HEALTH = window.Capacitor?.isNativePlatform?.() ? (window.Capacitor.Plugins?.TabetoreHealth || null) : null;
let healthBusy = false;
async function syncHealth(loud = false) {
  if (!HEALTH || !state.health?.on) return;
  if (healthBusy) { if (loud) toast('読み込み中です'); return; }
  healthBusy = true;
  try {
    const to = todayStr();
    const from = ui.date < addDays(to, -13) ? ui.date : addDays(to, -13);
    // 返事が来ないまま止まらないよう、15秒で打ち切る
    const r = await Promise.race([
      HEALTH.read({ from, to }),
      new Promise((_, ng) => setTimeout(() => ng(new Error('時間切れ')), 15000)),
    ]);
    let changed = false;
    for (const [dt, v] of Object.entries(r.steps || {})) changed = applyHealth(dt, 'steps', v) || changed;
    for (const [dt, v] of Object.entries(r.weight || {})) changed = applyHealth(dt, 'weight', v) || changed;
    if (changed) { save(); render(); }
    if (loud) toast(changed ? 'ヘルスケアから読み込みました' : '新しい歩数・体重はありませんでした');
  } catch (e) {
    console.error(e);
    if (loud) toast('ヘルスケアを読めませんでした: ' + (e?.message || e));
  } finally {
    healthBusy = false;
  }
}
// 手で入れた値は上書きしない。ヘルスケアから入れた値（src が health）だけ新しくする
function applyHealth(dt, kind, v) {
  const cur = state.days[dt];
  if (cur && cur[kind] != null && cur.src?.[kind] !== 'health') return false;
  const val = kind === 'weight' ? r1(v) : r0(v);
  if (kind === 'weight' ? !(val > 20 && val < 400) : !(val > 0)) return false;
  if (cur && cur[kind] === val) return false;
  const d = day(dt, true);
  d[kind] = val;
  d.src = { ...(d.src || {}), [kind]: 'health' };
  return true;
}

/* ---------- クラウド同期と AI 連携 ----------
   アプリの記録が正。変わった日（u が前回送った時刻より新しい日）だけ送り、
   ほかの端末の記録と、AI が入れた記録（ops）を受け取って自分の記録に入れる。 */
// サーバーの住所（Cloudflare に公開したもの）。Mac の中のサーバーで試すときは 'http://127.0.0.1:8787' にする
var CLOUD_URL = 'https://tabetore.tabetore-server.workers.dev';
var cloudTimer = null;
var cloudBusy = null;
function cloudTime(t) { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; }
async function cloudPost(path, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch(CLOUD_URL + path, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...(state.cloud?.token ? { Authorization: 'Bearer ' + state.cloud.token } : {}) },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `エラー ${res.status}`);
    return j;
  } catch (e) {
    throw e.name === 'AbortError' ? new Error('時間切れ') : e;
  } finally { clearTimeout(timer); }
}
// 続けて記録したときにまとめて送れるよう、少し待ってから同期する
function scheduleCloud() {
  if (!state.cloud?.on) return;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => syncCloud(), 4000);
}
function syncCloud(loud = false) {
  if (!state.cloud?.on || loadError) return Promise.resolve();
  if (cloudBusy) { if (loud) toast('同期中です'); return cloudBusy; }
  clearTimeout(cloudTimer);
  cloudBusy = (async () => {
    let got = 0;
    try {
      // AI の書き込みを受け取ったら、その日を送り直すためにもう一度回す（最大3回）
      for (let pass = 0; pass < 3; pass++) {
        const c = state.cloud;
        const sentAt = Date.now();
        const days = {};
        for (const [k, d] of Object.entries(state.days)) if ((d.u || 0) > (c.pushed || 0) || !c.pushed) days[k] = d;
        const t = state.profile ? targets(todayStr()) : null;
        const meta = t ? {
          goals: { date: todayStr(), intake: r0(t.intake), protein: r0(t.protein), fat: r0(t.fat), carb: r0(t.carb) },
          customEx: (state.customEx || []).map((e) => e.name), // AI が自分で足した種目名も使えるように
        } : undefined;
        const r = await cloudPost('/api/sync', { since: c.since || 0, days, meta, ack: c.ack || [] });
        if (!state.cloud?.on || state.cloud.token !== c.token) return; // 途中で同期をやめた
        let changed = false;
        // ほかの端末の記録：こちらより後で直されたものだけ入れる
        for (const [k, d] of Object.entries(r.days || {})) {
          const cur = state.days[k];
          if (cur && (cur.u || 0) >= (d.u || 0)) continue;
          state.days[k] = d;
          daySnap.set(k, dayJson(d)); // 受け取っただけなので u を付け直さない
          changed = true;
        }
        // AI からの書き込み
        const ack = [];
        for (const o of r.ops || []) {
          ack.push(o.id);
          if (!o.date || !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) continue;
          if (o.op === 'add' && o.data?.id && o.data.name) {
            const d = day(o.date, true);
            if (!d.foods.some((f) => f.id === o.data.id)) { d.foods.push(o.data); got++; changed = true; }
          } else if (o.op === 'set_plan') {
            // AI が用意した筋トレメニュー。同じ日は新しいもので置き換え、null なら取り消し
            const d = day(o.date, true);
            if (o.data && Array.isArray(o.data.items)) d.plan = o.data; else delete d.plan;
            got++; changed = true;
          } else if (o.op === 'add_workout' && o.data?.id && Array.isArray(o.data.items)) {
            const d = day(o.date, true);
            d.workouts = d.workouts || [];
            if (!d.workouts.some((w) => w.id === o.data.id)) {
              // 消費カロリーは、その日の体重などを使ってここで計算する（筋トレ画面の記録と同じ計算）
              const w = { ...o.data, type: 'strength' };
              const r = state.profile ? strengthKcal(w, o.date) : { kcal: 0, method: '' };
              w.kcal = r0(r.kcal); w.method = r.method;
              d.workouts.push(w); got++; changed = true;
            }
          } else if (o.op === 'delete' && o.data?.id && state.days[o.date]) {
            const d = state.days[o.date];
            const n = d.foods.length + (d.workouts || []).length;
            d.foods = d.foods.filter((f) => f.id !== o.data.id);
            if (d.workouts) d.workouts = d.workouts.filter((w) => w.id !== o.data.id);
            if (d.foods.length + (d.workouts || []).length !== n) { got++; changed = true; }
          }
        }
        state.cloud = { ...state.cloud, since: r.now, pushed: sentAt, ack, last: Date.now() };
        save();
        clearTimeout(cloudTimer); // save() が予約した同期は、ここで回すので要らない
        if (changed) render();
        if (!ack.length) break;
      }
      if (loud) toast(got ? `AI からの変更を ${got} 件入れました` : '同期しました');
      else if (got) toast(`AI からの変更を ${got} 件入れました`);
      if (ui.tab === 'settings') render();
    } catch (e) {
      console.error('cloud', e);
      if (loud) toast('同期できませんでした: ' + (e?.message || e));
    } finally {
      cloudBusy = null;
    }
  })();
  return cloudBusy;
}
async function openLinkCode() {
  let r;
  try { r = await cloudPost('/api/link-code', {}); } catch (e) { toast('連携コードを出せませんでした: ' + (e?.message || e)); return; }
  const url = CLOUD_URL + '/mcp';
  openSheet(`
    <h2>AI と連携</h2>
    <div class="hint">1. AI（Claude など）の設定で「コネクタを追加」を選び、この住所を入れます</div>
    <div class="list-row"><div style="word-break:break-all">${esc(url)}</div><button class="linkbtn" id="copy-url">コピー</button></div>
    <div class="hint" style="margin-top:12px">2. 開いたページで、この連携コードを入れます（10分で使えなくなります）</div>
    <div style="font-size:40px;font-weight:800;letter-spacing:4px;text-align:center;margin:12px 0">${esc(r.code)}</div>
    <div class="hint">連携すると、AI があなたの食事・運動・体重・歩数を見て、食事や筋トレの記録・メニュー作りができるようになります。</div>
    <button class="btn primary block" id="link-close" style="margin-top:16px">閉じる</button>`, { short: true });
  $('#copy-url').onclick = async () => {
    try { await navigator.clipboard.writeText(url); toast('コピーしました'); } catch (e) { toast('コピーできませんでした'); }
  };
  $('#link-close').onclick = closeSheet;
}

// アプリを開いたまま日付が変わったら「今日」に追従する
let lastToday = todayStr();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { reloadState(); syncHealth(); syncCloud(); }
  if (document.visibilityState === 'visible' && todayStr() !== lastToday) {
    if (ui.date === lastToday) ui.date = todayStr();
    lastToday = todayStr();
    render();
  }
});

// アプリ版（Capacitor）ではファイルが端末内にあるので、オフライン用キャッシュは使わない
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !window.Capacitor) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

if (FS) {
  loadFromFile().catch((e) => { console.error(e); fileReady = true; }).finally(() => { render(); syncHealth(); syncCloud(); });
} else {
  render();
  syncCloud();
}
