'use strict';
// フィットネスタブ。app.js より先に読み込む（関数宣言だけで、読み込み時には何も実行しない）

/* =========================================================
   計算
   ========================================================= */
const STRENGTH_METS = { light: 3.5, normal: 5.0, hard: 6.0 };
const INTENSITY_LABEL = { light: '軽め', normal: '普通', hard: '高強度' };
const REST_CHOICES = [60, 90, 120, 180];

function workoutsOf(date) {
  return state.days[date]?.workouts || [];
}

function restingPerMin(date) {
  return bmr(date) / 1440;
}

// Keytel式（総消費kcal/分）から安静分を引く
function keytelNet(hr, min, date) {
  const w = weightOn(date), a = age(date);
  const gross = state.profile.sex === 'female'
    ? (-20.4022 + 0.4472 * hr - 0.1263 * w + 0.074 * a) / 4.184
    : (-55.0969 + 0.6309 * hr + 0.1988 * w + 0.2017 * a) / 4.184;
  return Math.max(0, (gross - restingPerMin(date)) * min);
}

function strengthKcal({ min, intensity, hr }, date) {
  if (!(min > 0)) return { kcal: 0, method: '' };
  if (hr >= 90) return { kcal: keytelNet(hr, min, date), method: `心拍数 ${hr}拍/分（Keytel式）` };
  const mets = STRENGTH_METS[intensity || 'normal'];
  return { kcal: exerciseKcal(mets, min, weightOn(date)), method: `時間×強さ（${INTENSITY_LABEL[intensity || 'normal']} ${mets}METs）` };
}

function cardioKcal(e, date) {
  const act = CARDIO.find((a) => a.key === e.act);
  const w = weightOn(date);
  const min = e.min;
  if (!act || !(min > 0)) return { kcal: 0, method: '' };
  if (e.hr >= 90) return { kcal: keytelNet(e.hr, min, date), method: `心拍数 ${e.hr}拍/分（Keytel式）` };
  if (e.watts > 0 && act.mode === 'bike') {
    const gross = (e.watts * min * 60) / 1000 / 4.184 / 0.24;
    return { kcal: Math.max(0, gross - restingPerMin(date) * min), method: `ワット数 ${e.watts}W（効率24%）` };
  }
  if (e.watts > 0 && act.mode === 'row') {
    return { kcal: (4 * e.watts * min) / 60, method: `ワット数 ${e.watts}W（Concept2式）` };
  }
  if (e.km > 0 && (act.mode === 'walk' || act.mode === 'run')) {
    const S = (e.km * 1000) / min; // m/分
    const G = (e.incline || 0) / 100;
    // 歩き/走りは速度で決める（時速8km以上は走りの式）
    const running = act.mode === 'run' ? S >= 100 : S > 134;
    const vo2 = running ? 0.2 * S + 0.9 * S * G + 3.5 : 0.1 * S + 1.8 * S * G + 3.5;
    const kmh = r1((S * 60) / 1000);
    return {
      kcal: ((vo2 - 3.5) * w / 1000) * 5 * min,
      method: `距離と速度 時速${kmh}km${G ? `・傾斜${e.incline}%` : ''}（ACSM式・${running ? '走り' : '歩き'}）`,
    };
  }
  return { kcal: exerciseKcal(act.mets, min, w), method: `時間×強さ（${act.mets}METs）` };
}

function exInfo(name) {
  return STRENGTH_EXERCISES.find((e) => e.name === name) || (state.customEx || []).find((e) => e.name === name) || { name, part: 'その他', kind: 'w' };
}

// 推定最大挙上重量（Epley）。12回以下のセットだけ
function est1RM(set) {
  if (!(set.w > 0) || !(set.r > 0) || set.r > 12) return null;
  return set.r === 1 ? set.w : set.w * (1 + set.r / 30);
}

// 過去の記録（新しい順）: [{date, sets}]
function exHistory(name, beforeDate = '9999') {
  const out = [];
  for (const [date, d] of Object.entries(state.days)) {
    if (date >= beforeDate) continue;
    for (const wo of d.workouts || []) {
      if (wo.type !== 'strength') continue;
      for (const it of wo.items) if (it.ex === name && it.sets.length) out.push({ date, sets: it.sets });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

function setLabel(s, kind) {
  if (kind === 'sec') return `${s.r}秒${s.w ? `（${s.w}kg）` : ''}`;
  if (kind === 'bw') return s.w ? `+${s.w}kg×${s.r}` : `${s.r}回`;
  return `${s.w}kg×${s.r}`;
}

/* =========================================================
   進行中の筋トレ
   ========================================================= */
function isLive() {
  return state.active && !state.active.manual;
}
function elapsedMin() {
  return state.active ? (Date.now() - state.active.startedAt) / 60000 : 0;
}
function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(ss).padStart(2, '0')}`;
}

// plan: ルーティンの種目設定 {sets, rmin, rmax, step}。あればそのセット数で始める
function newItem(ex, plan = null) {
  const prev = exHistory(ex, '9999')[0];
  const n = plan ? plan.sets : prev ? prev.sets.length : 3;
  return {
    ex, sets: Array.from({ length: Math.max(1, n) }, () => ({ w: null, r: null, done: false })),
    plan: plan ? { rmin: plan.rmin, rmax: plan.rmax, step: plan.step } : null,
  };
}

function startWorkout(routine = null, rday = null) {
  const manual = ui.date !== todayStr();
  state.active = {
    id: uid(), date: ui.date, startedAt: Date.now(), manual,
    title: rday ? rday.name : '', intensity: 'normal', hr: null,
    rid: routine && rday ? routine.id : null, rday: rday ? rday.id : null,
    items: rday ? rday.exs.map((e) => newItem(e.ex, e)) : [], restEnd: null,
  };
  save();
  closeSheet();
  setTab('fitness');
}

function openStartSheet() {
  if (state.active) { setTab('fitness'); return; }
  migrateTemplates();
  const r = curRoutine();
  const nd = nextRoutineDay(r, ui.date);
  const dayRow = (d) => `<div class="result" data-rday="${d.id}"><div><div class="name">${esc(d.name)}</div>
    <div class="sub">${d.exs.length ? d.exs.map((e) => esc(e.ex)).join('・') : '種目なし'}</div></div><div class="kcal">›</div></div>`;
  openSheet(`
    <div class="sheet-title"><h3>筋トレを開始</h3><button class="iconbtn" id="close">✕</button></div>
    ${ui.date !== todayStr() ? `<div class="hint" style="margin-bottom:8px">${dateLabel(ui.date)}の記録として入れます（時間は終了時に入力）</div>` : ''}
    ${r ? `
      ${nd ? `<button class="btn primary block start-next" data-rday="${nd.id}"><span>${esc(nd.name)}を始める</span><small>${esc(r.name)}・${r.mode === 'week' ? '今日の曜日の日' : '次の日'}</small></button>`
        : `<div class="hint">${esc(r.name)}：今日の曜日に割り当てた日はありません。下から選んで始められます。</div>`}
      <div class="shop-genre" style="margin-top:16px">ほかの日を選ぶ</div>
      ${r.days.filter((d) => !nd || d.id !== nd.id).map(dayRow).join('')}
      <button class="btn ghost block" id="empty" style="margin-top:14px">ルーティンを使わずに始める</button>`
    : `<button class="btn primary block" id="empty">空のワークアウトで始める</button>
      <div class="hint" style="margin-top:12px">ルーティンを作ると、次にやる日の種目とセット数が入った状態で始められます。</div>
      <button class="btn ghost block" id="mk-rt" style="margin-top:8px">ルーティンを作る</button>`}`, { short: true });
  $('#close').onclick = closeSheet;
  $('#empty').onclick = () => startWorkout();
  if ($('#mk-rt')) $('#mk-rt').onclick = openNewRoutine;
  document.querySelectorAll('[data-rday]').forEach((el) => {
    el.onclick = () => startWorkout(r, r.days.find((d) => d.id === el.dataset.rday));
  });
}

/* ---------- 休憩タイマー ---------- */
let audioCtx = null;
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* 音が出せない環境 */ }
}
function beep() {
  if (navigator.vibrate) navigator.vibrate([250, 120, 250]);
  if (!audioCtx) return;
  [0, 0.25, 0.5].forEach((t) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.25, audioCtx.currentTime + t);
    g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + t + 0.18);
    o.connect(g).connect(audioCtx.destination);
    o.start(audioCtx.currentTime + t);
    o.stop(audioCtx.currentTime + t + 0.2);
  });
}
function restSec() {
  return state.restSec || 90;
}
function startRest() {
  if (!state.active) return;
  state.active.restEnd = Date.now() + restSec() * 1000;
  save();
  tickRest();
}
function tickRest() {
  const bar = $('#restbar');
  const a = state.active;
  if (!a || !a.restEnd) { bar.hidden = true; return; }
  const left = a.restEnd - Date.now();
  if (left <= 0) {
    a.restEnd = null;
    save();
    bar.hidden = true;
    beep();
    toast('休憩終了！次のセットへ');
    return;
  }
  bar.hidden = false;
  bar.innerHTML = `
    <span>休憩 <b>${fmtClock(left)}</b></span>
    <button data-rest="-15">−15秒</button><button data-rest="15">＋15秒</button><button data-rest="skip">スキップ</button>`;
  bar.querySelectorAll('[data-rest]').forEach((b) => {
    b.onclick = () => {
      if (b.dataset.rest === 'skip') a.restEnd = null;
      else a.restEnd += +b.dataset.rest * 1000;
      save();
      tickRest();
    };
  });
}
setInterval(() => {
  tickRest();
  const el = document.getElementById('elapsed');
  if (el && isLive()) {
    el.textContent = fmtClock(Date.now() - state.active.startedAt);
    const k = document.getElementById('live-kcal');
    if (k) k.textContent = fmt(strengthKcal({ min: elapsedMin(), intensity: state.active.intensity, hr: state.active.hr }, state.active.date).kcal);
  }
}, 1000);

/* =========================================================
   画面
   ========================================================= */
function renderFitness() {
  migrateTemplates();
  renderDateNav();
  const date = ui.date;
  const wos = workoutsOf(date);
  const others = day(date).exercises;
  const sum = (arr) => arr.reduce((a, x) => a + x.kcal, 0);
  const st = sum(wos.filter((w) => w.type === 'strength'));
  const ca = sum(wos.filter((w) => w.type === 'cardio'));
  const ot = sum(others);

  const recHtml = [
    ...wos.map((w) => {
      if (w.type === 'strength') {
        const sets = w.items.reduce((a, it) => a + it.sets.length, 0);
        return `<li class="item" data-wo="${w.id}"><div><div class="name">💪 ${esc(w.title || '筋トレ')}</div>
          <div class="sub">${r0(w.min)}分・${w.items.length}種目 ${sets}セット・${esc(w.items.map((i) => i.ex).slice(0, 3).join('、'))}${w.items.length > 3 ? '…' : ''}</div></div><div class="kcal">−${fmt(w.kcal)}</div></li>`;
      }
      const act = CARDIO.find((a) => a.key === w.act);
      return `<li class="item" data-wo="${w.id}"><div><div class="name">🏃 ${esc(act ? act.name : w.act)}</div>
        <div class="sub">${r0(w.min)}分${w.km ? `・${w.km}km` : ''}${w.watts ? `・${w.watts}W` : ''}${w.hr ? `・心拍${w.hr}` : ''}</div></div><div class="kcal">−${fmt(w.kcal)}</div></li>`;
    }),
    ...others.map((e) => `<li class="item" data-ex="${e.id}"><div><div class="name">⚽ ${esc(e.name)}</div><div class="sub">${e.min ? e.min + '分' : '直接入力'}</div></div><div class="kcal">−${fmt(e.kcal)}</div></li>`),
  ].join('');

  $('#view-fitness').innerHTML = `
    ${state.active ? activeHtml() : ''}
    <div class="card">
      <div class="stats" style="grid-template-columns:repeat(4,1fr)">
        <div class="stat"><div class="label">運動の消費 ${infoBtn('fitcalc')}</div><div class="value">${fmt(st + ca + ot)}<small>kcal</small></div></div>
        <div class="stat"><div class="label">筋トレ</div><div class="value" style="font-size:15px">${fmt(st)}</div></div>
        <div class="stat"><div class="label">有酸素</div><div class="value" style="font-size:15px">${fmt(ca)}</div></div>
        <div class="stat"><div class="label">その他</div><div class="value" style="font-size:15px">${fmt(ot)}</div></div>
      </div>
      <div class="fit-actions">
        <button class="btn primary" id="fit-strength">💪 ${state.active ? '筋トレ中' : '筋トレを開始'}</button>
        <button class="btn ghost" id="fit-cardio">🏃 有酸素</button>
        <button class="btn ghost" id="fit-other">⚽ その他</button>
      </div>
    </div>
    <div class="card">
      <h2>${dateLabel(date)}の記録</h2>
      <ul class="items">${recHtml || '<div class="empty">まだ記録がありません</div>'}</ul>
    </div>
    ${routineCardHtml()}
    <div class="card">
      <h2>休憩タイマー</h2>
      <div class="seg" id="restsel">${REST_CHOICES.map((s) => `<button data-s="${s}" class="${s === restSec() ? 'active' : ''}">${s}秒</button>`).join('')}</div>
      <div class="hint">セットに ✓ を付けると自動で始まります。終わると音と振動でお知らせします（iPhoneは振動なし。画面を閉じている間は鳴りません）。</div>
    </div>`;

  $('#fit-strength').onclick = () => (state.active ? document.getElementById('active-card').scrollIntoView({ behavior: 'smooth' }) : openStartSheet());
  $('#fit-cardio').onclick = () => openCardioPicker();
  $('#fit-other').onclick = openExercisePicker;
  const v = $('#view-fitness');
  v.querySelectorAll('[data-wo]').forEach((li) => { li.onclick = () => openWorkoutEdit(li.dataset.wo); });
  v.querySelectorAll('[data-ex]').forEach((li) => { li.onclick = () => openExerciseEdit(li.dataset.ex); });
  bindRoutineCard();
  $('#restsel').querySelectorAll('button').forEach((b) => {
    b.onclick = () => { state.restSec = +b.dataset.s; save(); render(); };
  });
  if (state.active) bindActive();
}

function activeHtml() {
  const a = state.active;
  const live = !a.manual;
  return `
    <div class="card active-card" id="active-card">
      <div class="active-head">
        <div>
          <input class="title-input" id="a-title" value="${esc(a.title)}" placeholder="筋トレ（名前を付けられます）">
          <div class="hint" style="margin:0">${a.date === todayStr() ? '' : dateLabel(a.date) + 'の記録・'}${live ? `経過 <b id="elapsed">${fmtClock(Date.now() - a.startedAt)}</b>・約<b id="live-kcal">${fmt(strengthKcal({ min: elapsedMin(), intensity: a.intensity, hr: a.hr }, a.date).kcal)}</b>kcal` : '時間は終了時に入力'}</div>
        </div>
      </div>
      ${a.items.map((it, i) => exCardHtml(it, i)).join('')}
      <button class="btn ghost block" id="add-exercise" style="margin-top:10px">＋ 種目を追加</button>
      <div class="btnrow">
        <button class="btn danger" id="a-cancel">破棄</button>
        <button class="btn primary" id="a-finish">終了して記録</button>
      </div>
    </div>`;
}

function exCardHtml(it, i) {
  const info = exInfo(it.ex);
  const prev = exHistory(it.ex, state.active.date)[0];
  const unit = info.kind === 'sec' ? '秒' : '回';
  const sug = upSuggestion(it, prev);
  const pl = it.plan;
  return `
    <div class="ex-card" data-i="${i}">
      <div class="ex-head">
        <button class="ex-name" data-hist="${esc(it.ex)}">${esc(it.ex)} <span>›</span></button>
        <button class="iconbtn" data-rmex="${i}" aria-label="種目を削除">✕</button>
      </div>
      ${pl && pl.rmax ? `<div class="target">目標 ${it.sets.length}セット × ${pl.rmin && pl.rmin !== pl.rmax ? `${pl.rmin}〜` : ''}${pl.rmax}${unit}</div>` : ''}
      ${sug ? `<div class="suggest">前回 ${sug.n}セットとも${sug.r}${unit}以上できました。<b>${sug.to}kg</b> に上げますか？
        <div class="acts"><button class="linkbtn" data-up="${i}">上げる</button><button class="linkbtn muted" data-keep="${i}">今回はそのまま</button></div></div>` : ''}
      ${prev ? `<div class="prev">前回 ${prev.date.slice(5).replace('-', '/')}: ${prev.sets.map((s) => setLabel(s, info.kind)).join(', ')}
        <button class="linkbtn" data-copyprev="${i}">前回と同じ</button></div>` : ''}
      <div class="set-head"><span>#</span><span>${info.kind === 'bw' ? '加重kg' : 'kg'}</span><span>${unit}</span><span></span></div>
      ${it.sets.map((s, j) => {
        const ps = prev?.sets[j] || prev?.sets[prev.sets.length - 1];
        return `<div class="set-row ${s.done ? 'done' : ''}">
          <span class="no">${j + 1}</span>
          <input type="number" inputmode="decimal" step="0.5" data-w="${i}:${j}" value="${s.w ?? ''}" placeholder="${ps?.w ?? (info.kind === 'w' ? '' : '0')}">
          <input type="number" inputmode="numeric" data-r="${i}:${j}" value="${s.r ?? ''}" placeholder="${ps?.r ?? ''}">
          <button class="check" data-done="${i}:${j}" aria-label="セット完了">✓</button>
        </div>`;
      }).join('')}
      <div class="ex-foot">
        <button class="linkbtn" data-addset="${i}">＋ セット</button>
        ${it.sets.length > 1 ? `<button class="linkbtn danger" data-rmset="${i}">− セット</button>` : ''}
      </div>
    </div>`;
}

function bindActive() {
  const a = state.active;
  const v = $('#active-card');
  const ij = (s) => s.split(':').map(Number);
  $('#a-title').oninput = (e) => { a.title = e.target.value; save(); };
  v.querySelectorAll('[data-w]').forEach((inp) => {
    inp.oninput = () => { const [i, j] = ij(inp.dataset.w); a.items[i].sets[j].w = num(inp.value); save(); };
  });
  v.querySelectorAll('[data-r]').forEach((inp) => {
    inp.oninput = () => { const [i, j] = ij(inp.dataset.r); a.items[i].sets[j].r = num(inp.value); save(); };
  });
  v.querySelectorAll('[data-done]').forEach((b) => {
    b.onclick = () => {
      unlockAudio();
      const [i, j] = ij(b.dataset.done);
      const s = a.items[i].sets[j];
      if (!s.done) {
        // 空欄なら前回の値（薄く出ている値）を使う
        const row = b.closest('.set-row');
        if (s.w == null) s.w = num(row.querySelector('[data-w]').placeholder);
        if (s.r == null) s.r = num(row.querySelector('[data-r]').placeholder);
        if (!(s.r > 0)) { toast(exInfo(a.items[i].ex).kind === 'sec' ? '秒数を入れてください' : '回数を入れてください'); return; }
        s.done = true;
        save();
        render();
        startRest();
      } else {
        s.done = false;
        save(); render();
      }
    };
  });
  v.querySelectorAll('[data-addset]').forEach((b) => {
    b.onclick = () => {
      const it = a.items[+b.dataset.addset];
      const last = it.sets[it.sets.length - 1];
      it.sets.push({ w: last?.w ?? null, r: last?.r ?? null, done: false });
      save(); render();
    };
  });
  v.querySelectorAll('[data-rmset]').forEach((b) => {
    b.onclick = () => { a.items[+b.dataset.rmset].sets.pop(); save(); render(); };
  });
  v.querySelectorAll('[data-rmex]').forEach((b) => {
    b.onclick = () => {
      const it = a.items[+b.dataset.rmex];
      if (it.sets.some((s) => s.done) && !confirm(`${it.ex}を外しますか？（入れたセットも消えます）`)) return;
      a.items.splice(+b.dataset.rmex, 1);
      save(); render();
    };
  });
  v.querySelectorAll('[data-copyprev]').forEach((b) => {
    b.onclick = () => {
      const it = a.items[+b.dataset.copyprev];
      const prev = exHistory(it.ex, a.date)[0];
      it.sets = prev.sets.map((s) => ({ w: s.w, r: s.r, done: false }));
      save(); render();
    };
  });
  v.querySelectorAll('[data-up]').forEach((b) => {
    b.onclick = () => {
      const it = a.items[+b.dataset.up];
      const sug = upSuggestion(it, exHistory(it.ex, a.date)[0]);
      if (sug) it.sets.forEach((s) => { if (!s.done) s.w = sug.to; });
      it.sug = 'up';
      save(); render();
    };
  });
  v.querySelectorAll('[data-keep]').forEach((b) => { b.onclick = () => { a.items[+b.dataset.keep].sug = 'keep'; save(); render(); }; });
  v.querySelectorAll('[data-hist]').forEach((b) => { b.onclick = () => openExHistory(b.dataset.hist); });
  $('#add-exercise').onclick = () => openStrengthPicker();
  $('#a-cancel').onclick = () => {
    if (!confirm('この筋トレを記録せずに破棄しますか？')) return;
    state.active = null;
    save(); render();
  };
  $('#a-finish').onclick = openFinishSheet;
}

/* ---------- 種目を選ぶ ---------- */
// ctx: {inUse, onPick(name), back()}。省略時は進行中の筋トレに追加する
function openStrengthPicker(ctx = null) {
  ctx = ctx || {
    inUse: new Set(state.active.items.map((i) => i.ex)),
    onPick: (name) => {
      state.active.items.push(newItem(name));
      save(); closeSheet(); render();
      setTimeout(() => document.querySelector('.ex-card:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    },
    back: null,
  };
  const pick = { q: '', part: 'よく使う' };
  const counts = {};
  for (const d of Object.values(state.days)) for (const w of d.workouts || []) if (w.type === 'strength') for (const it of w.items) counts[it.ex] = (counts[it.ex] || 0) + 1;
  const all = () => [...(state.customEx || []), ...STRENGTH_EXERCISES];
  const parts = ['よく使う', ...STRENGTH_PARTS, '自分で追加'];

  openSheet(`
    <div class="sheet-title">${ctx.back ? '<button class="linkbtn" id="pk-back">‹ 戻る</button>' : ''}<h3>種目を追加</h3><button class="linkbtn" id="custom">新しい種目</button></div>
    <input class="search" id="q" type="search" placeholder="種目名で検索" autocomplete="off">
    <div class="chips" id="chips"></div>
    <div class="results" id="results"></div>`);

  const draw = () => {
    $('#chips').innerHTML = parts.map((p) => `<button class="chip ${pick.part === p && !pick.q ? 'active' : ''}" data-p="${p}">${p}</button>`).join('');
    $('#chips').querySelectorAll('.chip').forEach((b) => { b.onclick = () => { pick.part = b.dataset.p; pick.q = ''; $('#q').value = ''; draw(); }; });
    let list;
    if (pick.q) list = all().filter((e) => norm(e.name).includes(norm(pick.q)));
    else if (pick.part === 'よく使う') list = all().filter((e) => counts[e.name]).sort((x, y) => counts[y.name] - counts[x.name]);
    else if (pick.part === '自分で追加') list = state.customEx || [];
    else list = all().filter((e) => e.part === pick.part);
    const inUse = ctx.inUse;
    $('#results').innerHTML = list.length ? list.map((e) => `
      <div class="result" data-name="${esc(e.name)}"><div><div class="name">${esc(e.name)}${inUse.has(e.name) ? '<span class="tag">追加済み</span>' : ''}</div>
      <div class="sub">${e.part}・${e.kind === 'sec' ? '秒' : e.kind === 'bw' ? '自重' : '重さ×回数'}</div></div><div class="kcal">＋</div></div>`).join('')
      : `<div class="empty" style="padding:16px 4px">${pick.part === 'よく使う' ? 'まだ記録がありません。部位から選んでください。' : '見つかりません。「新しい種目」から追加できます。'}</div>`;
    $('#results').querySelectorAll('[data-name]').forEach((el) => {
      el.onclick = () => ctx.onPick(el.dataset.name);
    });
  };
  $('#q').oninput = (e) => { pick.q = e.target.value.trim(); draw(); };
  $('#custom').onclick = () => openCustomExercise(ctx);
  if (ctx.back) $('#pk-back').onclick = ctx.back;
  draw();
}

function openCustomExercise(ctx) {
  openSheet(`
    <div class="sheet-title"><h3>新しい種目</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="form">
      <div><label>種目名</label><input type="text" id="c-name" placeholder="例: スミスマシンスクワット"></div>
      <div class="row2">
        <div><label>部位</label><select id="c-part">${STRENGTH_PARTS.map((p) => `<option>${p}</option>`).join('')}</select></div>
        <div><label>記録のしかた</label><select id="c-kind"><option value="w">重さ×回数</option><option value="bw">自重（加重は任意）</option><option value="sec">秒</option></select></div>
      </div>
    </div>
    <div class="btnrow"><button class="btn ghost" id="back">戻る</button><button class="btn primary" id="ok">追加</button></div>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#back').onclick = () => openStrengthPicker(ctx);
  $('#ok').onclick = () => {
    const name = $('#c-name').value.trim();
    if (!name) { toast('種目名を入れてください'); return; }
    if (exInfo(name).part !== 'その他') { toast('同じ名前の種目があります'); return; }
    state.customEx = [{ name, part: $('#c-part').value, kind: $('#c-kind').value }, ...(state.customEx || [])];
    save();
    ctx.onPick(name);
  };
}

/* ---------- 終了 ---------- */
function openFinishSheet() {
  const a = state.active;
  const items = a.items.map((it) => ({ ex: it.ex, sets: it.sets.filter((s) => s.done || s.r > 0).map((s) => ({ w: s.w || 0, r: s.r })) })).filter((it) => it.sets.length);
  if (!items.length) { toast('記録したセットがありません'); return; }
  const f = { min: a.manual ? null : Math.max(1, Math.round(elapsedMin())), intensity: a.intensity || 'normal', hr: a.hr };

  openSheet(`
    <div class="sheet-title"><h3>筋トレを記録</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="form">
      <div class="row2">
        <div><label>時間（分）</label><input type="number" inputmode="numeric" id="f-min" value="${f.min ?? ''}" placeholder="例: 60"></div>
        <div><label>平均心拍数（任意）</label><input type="number" inputmode="numeric" id="f-hr" value="${f.hr ?? ''}" placeholder="ウォッチの値"></div>
      </div>
      <div><label>強さ（心拍数がないときに使う）</label>
        <div class="seg" id="f-int">${Object.entries(INTENSITY_LABEL).map(([k, l]) => `<button data-k="${k}">${l}</button>`).join('')}</div>
        <div class="hint">軽め＝休憩長め・軽い重さ／普通＝一般的なトレーニング／高強度＝休憩短め・追い込む</div>
      </div>
      <div class="nutri" style="grid-template-columns:1fr 2fr"><div><div class="l">消費</div><div class="v" id="f-kcal"></div></div><div><div class="l">計算方法</div><div class="v" style="font-size:12px;font-weight:600" id="f-method"></div></div></div>
      <div class="hint">${items.length}種目・${items.reduce((x, i) => x + i.sets.length, 0)}セット</div>
    </div>
    <div class="btnrow"><button class="btn ghost" id="back">戻る</button><button class="btn primary" id="ok">記録する</button></div>`, { short: true });

  const calc = () => {
    const r = strengthKcal(f, a.date);
    $('#f-kcal').textContent = f.min > 0 ? `${fmt(r.kcal)}kcal` : '—';
    $('#f-method').textContent = r.method || '時間を入れてください';
    $('#f-int').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.k === f.intensity));
  };
  $('#f-min').oninput = (e) => { f.min = num(e.target.value); calc(); };
  $('#f-hr').oninput = (e) => { f.hr = num(e.target.value); calc(); };
  $('#f-int').querySelectorAll('button').forEach((b) => { b.onclick = () => { f.intensity = b.dataset.k; calc(); }; });
  $('#close').onclick = closeSheet;
  $('#back').onclick = closeSheet;
  $('#ok').onclick = () => {
    if (!(f.min > 0)) { toast('時間を入れてください'); return; }
    const r = strengthKcal(f, a.date);
    const rec = { type: 'strength', id: a.id, title: a.title.trim(), min: f.min, intensity: f.intensity, hr: f.hr || null, items, kcal: r0(r.kcal), method: r.method };
    if (a.rid) { rec.rid = a.rid; rec.rday = a.rday; }
    const d = day(a.date, true);
    d.workouts = [...(d.workouts || []), rec];
    state.active = null;
    save(); closeSheet(); render();
    toast(`記録しました（−${fmt(rec.kcal)}kcal）`);
  };
  calc();
}

/* ---------- 記録済みの編集 ---------- */
function openWorkoutEdit(id) {
  const d = day(ui.date, true);
  const w = (d.workouts || []).find((x) => x.id === id);
  if (!w) return;
  if (w.type === 'cardio') { openCardioForm(w.act, w); return; }
  const f = { min: w.min, intensity: w.intensity, hr: w.hr };
  openSheet(`
    <div class="sheet-title"><h3>${esc(w.title || '筋トレ')}</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="done-list">${w.items.map((it) => `<div><b>${esc(it.ex)}</b><span>${it.sets.map((s) => setLabel(s, exInfo(it.ex).kind)).join(', ')}</span></div>`).join('')}</div>
    <div class="form" style="margin-top:12px">
      <div class="row2">
        <div><label>時間（分）</label><input type="number" inputmode="numeric" id="f-min" value="${f.min}"></div>
        <div><label>平均心拍数（任意）</label><input type="number" inputmode="numeric" id="f-hr" value="${f.hr ?? ''}"></div>
      </div>
      <div class="seg" id="f-int">${Object.entries(INTENSITY_LABEL).map(([k, l]) => `<button data-k="${k}">${l}</button>`).join('')}</div>
      <div class="hint" id="f-res"></div>
    </div>
    <div class="btnrow"><button class="btn danger" id="del">削除</button><button class="btn primary" id="ok">保存</button></div>`, { short: true });
  const calc = () => {
    const r = strengthKcal(f, ui.date);
    $('#f-res').textContent = f.min > 0 ? `消費 ${fmt(r.kcal)}kcal・${r.method}` : '時間を入れてください';
    $('#f-int').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.k === f.intensity));
  };
  $('#f-min').oninput = (e) => { f.min = num(e.target.value); calc(); };
  $('#f-hr').oninput = (e) => { f.hr = num(e.target.value); calc(); };
  $('#f-int').querySelectorAll('button').forEach((b) => { b.onclick = () => { f.intensity = b.dataset.k; calc(); }; });
  $('#close').onclick = closeSheet;
  $('#del').onclick = () => {
    if (!confirm('この筋トレの記録を削除しますか？')) return;
    d.workouts = d.workouts.filter((x) => x.id !== id);
    cleanupDay(ui.date); save(); closeSheet(); render(); toast('削除しました');
  };
  $('#ok').onclick = () => {
    if (!(f.min > 0)) { toast('時間を入れてください'); return; }
    const r = strengthKcal(f, ui.date);
    Object.assign(w, { min: f.min, intensity: f.intensity, hr: f.hr || null, kcal: r0(r.kcal), method: r.method });
    save(); closeSheet(); render(); toast('保存しました');
  };
  calc();
}

/* ---------- 種目の推移 ---------- */
function openExHistory(name) {
  const info = exInfo(name);
  const hist = exHistory(name).reverse(); // 古い順
  const pts = hist.map((h) => {
    const best = info.kind === 'w'
      ? Math.max(0, ...h.sets.map((s) => est1RM(s) || 0))
      : Math.max(0, ...h.sets.map((s) => s.r || 0));
    return { date: h.date, v: best };
  }).filter((p) => p.v > 0);
  const label = info.kind === 'w' ? '推定最大挙上重量(kg)' : info.kind === 'sec' ? '最長(秒)' : '最多回数';
  let chart = '';
  if (pts.length >= 2) {
    const W = 340, H = 150, L = 34, R = 8, T = 10, B = 20;
    const lo = Math.min(...pts.map((p) => p.v)) * 0.95, hi = Math.max(...pts.map((p) => p.v)) * 1.05;
    const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
    chart = `<svg class="chart" viewBox="0 0 ${W} ${H}">
      ${[lo, (lo + hi) / 2, hi].map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 4}" y="${y(t) + 3}" text-anchor="end">${r0(t)}</text>`).join('')}
      <path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.v)}`).join('')}" fill="none" stroke="var(--accent)" stroke-width="2"/>
      ${pts.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="3" fill="var(--accent)"/>`).join('')}
      <text x="${L}" y="${H - 4}">${pts[0].date.slice(5).replace('-', '/')}</text>
      <text x="${W - R}" y="${H - 4}" text-anchor="end">${pts[pts.length - 1].date.slice(5).replace('-', '/')}</text>
    </svg>`;
  }
  const best = pts.length ? Math.max(...pts.map((p) => p.v)) : null;
  openSheet(`
    <div class="sheet-title"><h3>${esc(name)}</h3><button class="iconbtn" id="close">✕</button></div>
    ${best ? `<div class="hint">${label}の自己ベスト: <b>${r1(best)}</b></div>` : ''}
    ${chart || `<div class="empty">${hist.length ? '2回以上記録するとグラフが出ます' : 'まだ記録がありません'}</div>`}
    <div class="done-list" style="margin-top:10px">${hist.slice().reverse().slice(0, 30).map((h) => `<div><b>${h.date.slice(5).replace('-', '/')}</b><span>${h.sets.map((s) => setLabel(s, info.kind)).join(', ')}</span></div>`).join('')}</div>
    ${info.kind === 'w' ? '<div class="hint" style="margin-top:8px">推定最大挙上重量 = 重さ × (1 + 回数 ÷ 30)。12回以下のセットで計算</div>' : ''}`, { short: true });
  $('#close').onclick = closeSheet;
}

/* ---------- 有酸素 ---------- */
function openCardioPicker() {
  const counts = {};
  for (const d of Object.values(state.days)) for (const w of d.workouts || []) if (w.type === 'cardio') counts[w.act] = (counts[w.act] || 0) + 1;
  const list = [...CARDIO].sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0));
  openSheet(`
    <div class="sheet-title"><h3>有酸素運動</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="results">${list.map((a) => `
      <div class="result" data-act="${a.key}"><div><div class="name">${esc(a.name)}</div>
      <div class="sub">${a.mode === 'walk' || a.mode === 'run' ? '距離から計算できます' : a.mode ? 'ワット数から計算できます' : `${a.mets}METs`}${counts[a.key] ? `・${counts[a.key]}回` : ''}</div></div><div class="kcal">›</div></div>`).join('')}</div>`);
  $('#close').onclick = closeSheet;
  document.querySelectorAll('[data-act]').forEach((el) => { el.onclick = () => openCardioForm(el.dataset.act); });
}

function openCardioForm(actKey, entry) {
  const act = CARDIO.find((a) => a.key === actKey);
  const date = ui.date;
  const e = entry ? { ...entry } : { act: actKey, min: null, km: null, incline: null, watts: null, hr: null };
  const dist = act.mode === 'walk' || act.mode === 'run';
  const power = act.mode === 'bike' || act.mode === 'row';
  openSheet(`
    <div class="sheet-title"><h3>${esc(act.name)}</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="form">
      <div class="row2">
        <div><label>時間（分）</label><input type="number" inputmode="numeric" id="c-min" value="${e.min ?? ''}"></div>
        <div><label>平均心拍数（任意）</label><input type="number" inputmode="numeric" id="c-hr" value="${e.hr ?? ''}" placeholder="ウォッチの値"></div>
      </div>
      ${dist ? `<div class="row2">
        <div><label>距離（km・任意）</label><input type="number" inputmode="decimal" step="0.01" id="c-km" value="${e.km ?? ''}"></div>
        ${act.incline ? `<div><label>傾斜（%・任意）</label><input type="number" inputmode="decimal" step="0.5" id="c-inc" value="${e.incline ?? ''}"></div>` : '<div></div>'}
      </div>` : ''}
      ${power ? `<div><label>平均ワット数（任意・マシンの表示）</label><input type="number" inputmode="numeric" id="c-w" value="${e.watts ?? ''}"></div>` : ''}
      <div class="nutri" style="grid-template-columns:1fr 2fr"><div><div class="l">消費</div><div class="v" id="c-kcal"></div></div><div><div class="l">計算方法</div><div class="v" style="font-size:12px;font-weight:600" id="c-method"></div></div></div>
      <div class="hint">入れた項目が多いほど精しく計算します（心拍数 → ${power ? 'ワット数' : dist ? '距離' : ''} → 時間の順に使います）</div>
    </div>
    <div class="btnrow">
      ${entry ? '<button class="btn danger" id="del">削除</button>' : '<button class="btn ghost" id="back">戻る</button>'}
      <button class="btn primary" id="ok">${entry ? '保存' : '記録する'}</button>
    </div>`, { short: true });

  const bindNum = (id, key) => { const el = document.getElementById(id); if (el) el.oninput = () => { e[key] = num(el.value); calc(); }; };
  const calc = () => {
    const r = cardioKcal(e, date);
    $('#c-kcal').textContent = e.min > 0 ? `${fmt(r.kcal)}kcal` : '—';
    $('#c-method').textContent = r.method || '時間を入れてください';
  };
  bindNum('c-min', 'min'); bindNum('c-hr', 'hr'); bindNum('c-km', 'km'); bindNum('c-inc', 'incline'); bindNum('c-w', 'watts');
  $('#close').onclick = closeSheet;
  const d = day(date, true);
  if (entry) {
    $('#del').onclick = () => {
      d.workouts = d.workouts.filter((x) => x.id !== entry.id);
      cleanupDay(date); save(); closeSheet(); render(); toast('削除しました');
    };
  } else $('#back').onclick = openCardioPicker;
  $('#ok').onclick = () => {
    if (!(e.min > 0)) { toast('時間を入れてください'); return; }
    const r = cardioKcal(e, date);
    const rec = { type: 'cardio', id: entry ? entry.id : uid(), act: actKey, min: e.min, km: e.km || null, incline: e.incline || null, watts: e.watts || null, hr: e.hr || null, kcal: r0(r.kcal), method: r.method };
    d.workouts = entry ? d.workouts.map((x) => (x.id === entry.id ? rec : x)) : [...(d.workouts || []), rec];
    save(); closeSheet(); render();
    toast(entry ? '保存しました' : `${act.name}を記録しました（−${fmt(rec.kcal)}kcal）`);
  };
  calc();
}
