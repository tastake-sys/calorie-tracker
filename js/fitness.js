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
  return STRENGTH_EXERCISES.find((e) => e.name === name) || (state.customEx || []).find((e) => e.name === name) || { name, part: 'その他', kind: 'w', eq: 'その他' };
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
  // 初めての種目は、性別に合わせた軽めの目安の重さを入れておく
  const start = !prev ? startWeight(ex) : null;
  return {
    ex, sets: Array.from({ length: Math.max(1, n) }, () => ({ w: start, r: null, done: false })),
    plan: plan ? { rmin: plan.rmin, rmax: plan.rmax, step: plan.step } : null,
    ...(start ? { startHint: true } : {}),
  };
}
function startWeight(ex) {
  const s = exInfo(ex).start;
  return s ? s[state.profile?.sex === 'female' ? 'female' : 'male'] : null;
}
// 種目を別の種目に入れ替える（セット数と目標は残し、重さと回数は空にする）
function swapItem(it, name) {
  const fresh = newItem(name, it.plan ? { sets: it.sets.length, ...it.plan } : { sets: it.sets.length });
  it.ex = name;
  it.sets = fresh.sets;
  delete it.sug;
  if (fresh.startHint) it.startHint = true; else delete it.startHint;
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

/* ---------- AI が用意したメニュー（day.plan） ---------- */
function planCardHtml() {
  const p = day(ui.date).plan;
  if (state.active || !p?.items?.length) return '';
  const reps = (it) => `${it.rmin && it.rmax && it.rmin !== it.rmax ? `${it.rmin}〜${it.rmax}` : (it.rmax || it.rmin || '—')}${exInfo(it.ex).kind === 'sec' ? '秒' : '回'}`;
  return `
    <div class="card">
      <h2>${ui.date === todayStr() ? '今日' : dateLabel(ui.date)}のメニュー</h2>
      <div style="font-weight:700;margin-bottom:4px">${esc(p.title || '筋トレ')}</div>
      ${p.note ? `<div class="hint" style="margin:0 0 6px">${esc(p.note)}</div>` : ''}
      <ul class="items">${p.items.map((it) => `<li class="item"><div><div class="name">${esc(it.ex)}</div>
        <div class="sub">${it.sets}セット × ${reps(it)}${it.w ? `・${it.w}kg` : ''}</div></div></li>`).join('')}</ul>
      <div class="btnrow">
        <button class="btn ghost" id="plan-clear">消す</button>
        <button class="btn ghost" id="plan-edit">編集</button>
        <button class="btn primary" id="plan-start">始める</button>
      </div>
    </div>`;
}
function bindPlanCard() {
  if (!$('#plan-start')) return;
  $('#plan-start').onclick = () => {
    const d = day(ui.date, true);
    const p = d.plan;
    startWorkout();
    const a = state.active;
    a.title = p.title || '';
    // ルーティンと同じく、セット数と目標回数が入った状態で始める（step 0：重さを上げる提案はしない）
    a.items = p.items.map((it) => {
      const item = newItem(it.ex, { sets: it.sets, rmin: it.rmin, rmax: it.rmax, step: 0 });
      if (it.w != null) { item.sets.forEach((s) => { s.w = it.w; }); delete item.startHint; }
      return item;
    });
    delete d.plan;
    save(); render();
  };
  $('#plan-edit').onclick = () => openPlanEditor(ui.date);
  $('#plan-clear').onclick = () => {
    if (!confirm('このメニューを消しますか？')) return;
    delete day(ui.date, true).plan;
    save(); render();
  };
}

// メニューの編集（ルーティンの編集と同じ部品）。下書きを直して、保存したら day.plan に戻す
let planDraft = null;
function openPlanEditor(date) {
  const p = day(date).plan;
  if (!p) return;
  planDraft = { date, orig: JSON.stringify(p), p: JSON.parse(JSON.stringify(p)), open: '' };
  drawPlanEditor();
}
function planExSummary(it) {
  const k = exInfo(it.ex).kind;
  const reps = it.rmin && it.rmax && it.rmin !== it.rmax ? `${it.rmin}〜${it.rmax}` : (it.rmax || it.rmin || '—');
  return `${it.sets}セット × ${reps}${k === 'sec' ? '秒' : '回'}${it.w ? `・${it.w}kg` : ''}`;
}
function drawPlanEditor(keepScroll = false) {
  const bodyTop = keepScroll ? $('#sheet-body')?.scrollTop || 0 : 0;
  const p = planDraft.p;
  const row = (it, i) => {
    const k = exInfo(it.ex).kind;
    const open = planDraft.open === String(i);
    return `<div class="rt-ex ${open ? 'open' : ''}">
      <div class="rt-exname">
        ${p.items.length > 1 ? '<span class="drag" aria-label="ドラッグで並べ替え">≡</span>' : ''}
        <button class="rt-extoggle" data-open="${i}"><span>${esc(it.ex)}</span><small>${planExSummary(it)}</small></button>
        <button class="swapbtn" data-exswap="${i}" aria-label="別の種目に入れ替え">${ic('swap')} 入替</button>
        <button class="iconbtn" data-exdel="${i}" aria-label="種目を外す">${ic('x')}</button>
      </div>
      ${open ? `<div class="rt-ctl">
        <div class="ctlrow"><span class="lbl">セット数</span>${stepperHtml(`${i}:sets`, it.sets)}</div>
        <div class="ctlrow wide"><span class="lbl">目標の${k === 'sec' ? '秒数' : '回数'}</span>${stepperHtml(`${i}:rmin`, it.rmin)}<span class="sep">〜</span>${stepperHtml(`${i}:rmax`, it.rmax)}</div>
        ${k === 'w' || k === 'bw' ? `<div class="ctlrow"><span class="lbl">${k === 'bw' ? '加重 kg' : '重さ kg'}</span>${stepperHtml(`${i}:w`, it.w)}</div>
        <div class="hint" style="margin:2px 0 0">空にすると、始めるときに前回の記録や目安の重さが入ります。</div>` : ''}
      </div>` : ''}
    </div>`;
  };
  openSheet(`
    <div class="sheet-title"><h3>メニューを編集</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form"><div><label>名前</label><input type="text" id="pe-name" value="${esc(p.title || '')}" placeholder="例：胸の日"></div></div>
    <div class="rt-exlist" id="pe-list" style="margin-top:12px">
      ${p.items.map(row).join('') || '<div class="empty" style="padding:10px 4px">種目がありません</div>'}
    </div>
    <button class="btn add-ex block" id="pe-add">＋ 種目を追加<small>いくつでもまとめて選べます</small></button>
    <div class="hint">種目名を押すと、セット数・目標回数・重さを変えられます。≡ をつかむと並べ替えられます。</div>
    <div class="btnrow">
      <button class="btn ghost" id="pe-cancel">やめる</button>
      <button class="btn primary" id="pe-save">保存</button>
    </div>`);
  if (keepScroll) $('#sheet-body').scrollTop = bodyTop;
  const redraw = () => drawPlanEditor(true);
  const body = $('#sheet-body');
  const LIMIT = { ...STP_LIMIT, w: [0, 500] };
  $('#pe-name').oninput = (e) => { p.title = e.target.value; };
  body.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { planDraft.open = planDraft.open === b.dataset.open ? '' : b.dataset.open; redraw(); }; });
  body.querySelectorAll('[data-exdel]').forEach((b) => { b.onclick = () => { p.items.splice(+b.dataset.exdel, 1); planDraft.open = ''; redraw(); }; });
  body.querySelectorAll('[data-exswap]').forEach((b) => {
    b.onclick = () => {
      const it = p.items[+b.dataset.exswap];
      openStrengthPicker({
        title: `${it.ex} を入れ替え`,
        part: exInfo(it.ex).part,
        inUse: new Set(p.items.map((x) => x.ex)),
        onPick: (name) => {
          // 記録のしかたが違う種目なら、目標と重さは空にする
          if (exInfo(name).kind !== exInfo(it.ex).kind) { it.rmin = null; it.rmax = null; }
          it.ex = name; it.w = null;
          drawPlanEditor(true);
        },
        back: () => drawPlanEditor(true),
      });
    };
  });
  body.querySelectorAll('[data-stp]').forEach((b) => {
    b.onclick = () => {
      const [i, field, dlt] = b.dataset.stp.split(':');
      const it = p.items[+i];
      const k = exInfo(it.ex).kind;
      const unit = field === 'w' ? weightStep(it.ex) : field !== 'sets' && k === 'sec' ? 5 : 1;
      const [lo, hi] = LIMIT[field];
      const base = it[field] ?? (field === 'sets' ? 3 : field === 'w' ? (startWeight(it.ex) || 0) : 0);
      it[field] = Math.min(hi, Math.max(lo, Math.round((base + +dlt * unit) * 100) / 100));
      if (field === 'w' && it.w === 0) it.w = null;
      if (field === 'rmin' && it.rmax && it.rmin > it.rmax) it.rmax = it.rmin;
      if (field === 'rmax' && it.rmin && it.rmax < it.rmin) it.rmin = it.rmax;
      redraw();
    };
  });
  body.querySelectorAll('[data-val]').forEach((inp) => {
    inp.onfocus = () => inp.select();
    inp.oninput = () => {
      const [i, field] = inp.dataset.val.split(':');
      const it = p.items[+i];
      const v = num(inp.value);
      const [lo, hi] = LIMIT[field];
      it[field] = v > 0 ? Math.min(hi, Math.max(lo, field === 'w' ? Math.round(v * 100) / 100 : Math.round(v))) : (field === 'sets' ? 1 : null);
      inp.closest('.rt-ex').querySelector('.rt-extoggle small').textContent = planExSummary(it);
    };
  });
  makeSortable($('#pe-list'), '.rt-ex', (from, to) => { p.items.splice(to, 0, p.items.splice(from, 1)[0]); planDraft.open = ''; redraw(); });
  $('#pe-add').onclick = () => {
    openStrengthPicker({
      inUse: new Set(p.items.map((x) => x.ex)),
      part: p.items.length ? exInfo(p.items[p.items.length - 1].ex).part : null,
      multi: true,
      onPickMany: (names) => {
        p.items.push(...names.map((ex) => { const e = newRoutineEx(ex); return { ex, sets: e.sets, rmin: e.rmin, rmax: e.rmax, w: null }; }));
        planDraft.open = ''; drawPlanEditor(true);
      },
      back: () => drawPlanEditor(true),
    });
  };
  const discard = () => {
    if (JSON.stringify(p) !== planDraft.orig && !confirm('変更を保存せずに閉じますか？')) return;
    planDraft = null; closeSheet(); render();
  };
  $('#close').onclick = discard;
  $('#pe-cancel').onclick = discard;
  $('#pe-save').onclick = () => {
    if (!p.items.length) { toast('種目を1つ以上入れてください'); return; }
    for (const it of p.items) {
      if (it.rmin > 0 && it.rmax > 0 && it.rmin > it.rmax) [it.rmin, it.rmax] = [it.rmax, it.rmin];
      if (!(it.rmax > 0)) it.rmax = it.rmin > 0 ? it.rmin : null;
    }
    p.title = (p.title || '').trim() || '筋トレ';
    p.edited = true;
    day(planDraft.date, true).plan = p;
    planDraft = null; save(); closeSheet(); render(); toast('保存しました');
  };
}

function openStartSheet() {
  if (state.active) { setTab('fitness'); return; }
  migrateTemplates();
  const r = curRoutine();
  const nd = nextRoutineDay(r, ui.date);
  const dayRow = (d) => `<div class="result" data-rday="${d.id}"><div><div class="name">${esc(d.name)}</div>
    <div class="sub">${d.exs.length ? d.exs.map((e) => esc(e.ex)).join('・') : '種目なし'}</div></div><div class="kcal">›</div></div>`;
  openSheet(`
    <div class="sheet-title"><h3>筋トレを開始</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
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
    haptic('warning');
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
        return `<li class="item" data-wo="${w.id}"><div><div class="name">${ic('dumbbell')} ${esc(w.title || '筋トレ')}</div>
          <div class="sub">${r0(w.min)}分・${w.items.length}種目 ${sets}セット・${esc(w.items.map((i) => i.ex).slice(0, 3).join('、'))}${w.items.length > 3 ? '…' : ''}</div></div><div class="kcal">−${fmt(w.kcal)}</div></li>`;
      }
      const act = CARDIO.find((a) => a.key === w.act);
      return `<li class="item" data-wo="${w.id}"><div><div class="name">${ic('run')} ${esc(act ? act.name : w.act)}</div>
        <div class="sub">${r0(w.min)}分${w.km ? `・${w.km}km` : ''}${w.watts ? `・${w.watts}W` : ''}${w.hr ? `・心拍${w.hr}` : ''}</div></div><div class="kcal">−${fmt(w.kcal)}</div></li>`;
    }),
    ...others.map((e) => `<li class="item" data-ex="${e.id}"><div><div class="name">${ic('ball')} ${esc(e.name)}</div><div class="sub">${e.min ? e.min + '分' : '直接入力'}</div></div><div class="kcal">−${fmt(e.kcal)}</div></li>`),
  ].join('');

  $('#view-fitness').innerHTML = `
    ${state.active ? activeHtml() : ''}
    ${planCardHtml()}
    <div class="card">
      <div class="stats" style="grid-template-columns:repeat(4,1fr)">
        <div class="stat"><div class="label">運動の消費 ${infoBtn('fitcalc')}</div><div class="value">${fmt(st + ca + ot)}<small>kcal</small></div></div>
        <div class="stat"><div class="label">筋トレ</div><div class="value" style="font-size:15px">${fmt(st)}</div></div>
        <div class="stat"><div class="label">有酸素</div><div class="value" style="font-size:15px">${fmt(ca)}</div></div>
        <div class="stat"><div class="label">その他</div><div class="value" style="font-size:15px">${fmt(ot)}</div></div>
      </div>
      <div class="fit-actions">
        <button class="btn primary" id="fit-strength">${ic('dumbbell')} ${state.active ? '筋トレ中' : '筋トレを開始'}</button>
        <button class="btn ghost" id="fit-cardio">${ic('run')} 有酸素</button>
        <button class="btn ghost" id="fit-other">${ic('ball')} その他</button>
      </div>
    </div>
    <div class="card">
      <h2>${dateLabel(date)}の記録</h2>
      <ul class="items">${recHtml || '<div class="empty">まだ記録がありません</div>'}</ul>
    </div>
    ${routineCardHtml()}
    ${fitWeekLineHtml()}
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
  bindPlanCard();
  $('#week-line').onclick = () => { setTab('graph'); };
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
      ${a.items.length ? '' : '<div class="hint" style="margin:10px 0 0">まだ種目がありません。下のボタンから、部位と器具をえらんで種目を入れてください。</div>'}
      ${a.items.map((it, i) => exCardHtml(it, i)).join('')}
      <button class="btn add-ex block" id="add-exercise">＋ 種目を追加<small>部位・器具から選べます</small></button>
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
        ${state.active.items.length > 1 ? '<span class="drag" aria-label="ドラッグで並べ替え">≡</span>' : ''}
        <button class="ex-name" data-hist="${esc(it.ex)}">${esc(it.ex)} <span>›</span></button>
        <button class="swapbtn" data-swap="${i}" aria-label="別の種目に入れ替え">${ic('swap')} 入替</button>
        <button class="iconbtn" data-rmex="${i}" aria-label="種目を削除">${ic('x')}</button>
      </div>
      ${it.startHint && !it.sets.some((s) => s.done) ? `<div class="hint" style="margin:0 0 6px">初めての種目なので、軽めの目安の重さを入れています。合わなければ直してください。</div>` : ''}
      ${pl && pl.rmax ? `<div class="target">目標 ${it.sets.length}セット × ${pl.rmin && pl.rmin !== pl.rmax ? `${pl.rmin}〜` : ''}${pl.rmax}${unit}</div>` : ''}
      ${sug ? `<div class="suggest">前回 ${sug.n}セットとも${sug.r}${unit}以上できました。<b>${sug.to}kg</b> に上げますか？
        <div class="acts"><button class="linkbtn" data-up="${i}">上げる</button><button class="linkbtn muted" data-keep="${i}">今回はそのまま</button></div></div>` : ''}
      ${prev ? `<div class="prev">前回 ${prev.date.slice(5).replace('-', '/')}: ${prev.sets.map((s) => setLabel(s, info.kind)).join(', ')}
        <button class="linkbtn" data-copyprev="${i}">前回と同じ</button></div>` : ''}
      ${(() => { const sd = sideInfo(it.ex); const note = sideNote(it.ex); return `${note ? `<div class="side-note">${esc(note)}</div>` : ''}
      <div class="set-head"><span>#</span><span>${info.kind === 'bw' ? '加重kg' : 'kg'}${sd.w ? `<small>（${sd.w}）</small>` : ''}</span><span>${unit}${sd.r ? `<small>（${sd.r}）</small>` : ''}</span><span></span></div>`; })()}
      ${it.sets.map((s, j) => {
        const ps = prev?.sets[j] || prev?.sets[prev.sets.length - 1];
        return `<div class="set-row ${s.done ? 'done' : ''}">
          <span class="no">${j + 1}</span>
          <input type="text" readonly class="wpick" data-w="${i}:${j}" value="${s.w ?? ''}" placeholder="${ps?.w ?? (info.kind === 'w' ? '' : '0')}">
          <input type="number" inputmode="numeric" data-r="${i}:${j}" value="${s.r ?? ''}" placeholder="${ps?.r ?? ''}">
          <button class="check" data-done="${i}:${j}" aria-label="セット完了">${ic('check')}</button>
        </div>`;
      }).join('')}
      <div class="ex-foot">
        <button class="linkbtn" data-addset="${i}">＋ セット</button>
        ${it.sets.length > 1 ? `<button class="linkbtn danger" data-rmset="${i}">− セット</button>` : ''}
      </div>
    </div>`;
}

/* ---------- ダイヤル（重さ・時間で使う） ---------- */
const WHEEL_ROW = 44;
function wheelHtml(id, vals, fmtV = (x) => x) {
  return `<div class="wp-wheel-wrap"><div class="wp-wheel" id="${id}">
      <div style="height:${WHEEL_ROW * 2}px"></div>
      ${vals.map((x) => `<div class="wp-item" data-v="${x}">${fmtV(x)}</div>`).join('')}
      <div style="height:${WHEEL_ROW * 2}px"></div>
    </div><div class="wp-band"></div></div>`;
}
// 戻り値の go(値) でダイヤルを動かす。回して止まったら onPick(値)
function bindWheel(wheel, vals, cur, onPick) {
  const idx = (x) => { let k = 0; vals.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(vals[k] - x)) k = i; }); return k; };
  const mark = (x) => wheel.querySelectorAll('.wp-item').forEach((el) => el.classList.toggle('on', +el.dataset.v === x));
  const go = (x, smooth = true) => { mark(x); wheel.scrollTo({ top: idx(x) * WHEEL_ROW, behavior: smooth ? 'smooth' : 'auto' }); };
  requestAnimationFrame(() => go(cur, false));
  let t;
  wheel.onscroll = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const v = vals[Math.max(0, Math.min(vals.length - 1, Math.round(wheel.scrollTop / WHEEL_ROW)))];
      mark(v); onPick(v);
    }, 80);
  };
  wheel.onclick = (e) => { const el = e.target.closest('.wp-item'); if (el) { go(+el.dataset.v); onPick(+el.dataset.v); } };
  return { go, mark };
}

/* ---------- 片手・片側の表記 ---------- */
const PER_SIDE_REPS = ['ワンハンドロウ', 'ブルガリアンスクワット', 'ランジ', '自重ランジ', 'キックバック', 'ケーブルキックバック', 'サイドプランク', 'ダンベルカール', 'ハンマーカール'];
const ONE_SIDE_RE = /ワンハンド|ワンアーム|片手|片腕|片脚|片足|シングル|アイソラテラル/;
// w: 重さの欄の補足, r: 回数（秒）の補足
function sideInfo(ex) {
  const info = exInfo(ex);
  const iso = /アイソラテラル/.test(ex);
  return {
    w: info.kind === 'bw' ? '' : info.eq === 'ダンベル' || /ケトルベル/.test(ex) ? '片手' : iso ? '片側' : '',
    r: PER_SIDE_REPS.includes(ex) || ONE_SIDE_RE.test(ex) ? '片側' : '',
  };
}
function sideNote(ex) {
  const sd = sideInfo(ex);
  const info = exInfo(ex);
  const parts = [];
  if (sd.w === '片手') parts.push('重さは片手に持つ1個の重さ');
  if (sd.w === '片側') parts.push('重さは片側のレバーに付けた重さ');
  if (info.kind === 'bw') parts.push('加重kgはベルトなどで足した重さだけ（体重は入れない）');
  if (sd.r) parts.push(`${info.kind === 'sec' ? '秒数' : '回数'}は片側ぶん`);
  return parts.join('・');
}

/* ---------- 重さを選ぶ（− ／ ＋ とダイヤル） ---------- */
function weightStep(ex) { return exInfo(ex).eq === 'ダンベル' ? 1 : 2.5; }
function openWeightPicker(i, j, ph) {
  const it = state.active.items[i];
  const s = it.sets[j];
  const info = exInfo(it.ex);
  const step = weightStep(it.ex);
  const sd = sideInfo(it.ex);
  let cur = s.w ?? num(ph) ?? 0;
  const max = Math.max(step === 1 ? 60 : 200, Math.ceil((cur + step * 20) / step) * step);
  const vals = [];
  for (let x = 0; x <= max + 1e-9; x += step) vals.push(Math.round(x * 10) / 10);
  const note = sideNote(it.ex);
  openSheet(`
    <div class="sheet-title"><h3>${esc(it.ex)}・${j + 1}セット目</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="wp-top">
      <button class="wp-pm" id="wp-minus" aria-label="${step}kg 下げる">−${step}</button>
      <label class="wp-val"><input id="wp-in" type="number" inputmode="decimal" step="${step}" value="${cur}"><span>${info.kind === 'bw' ? '加重kg' : 'kg'}${sd.w ? `<br>（${sd.w}）` : ''}</span></label>
      <button class="wp-pm" id="wp-plus" aria-label="${step}kg 上げる">＋${step}</button>
    </div>
    ${wheelHtml('wp-wheel', vals)}
    <div class="hint" style="text-align:center">${note ? esc(note) + '<br>' : ''}回すか − ／ ＋ で選べます</div>
    <button class="btn primary block" id="wp-ok" style="margin-top:12px">決定</button>`, { short: true });
  const inp = $('#wp-in');
  const wh = bindWheel($('#wp-wheel'), vals, cur, (v) => { cur = v; inp.value = v; });
  const setCur = (x) => { cur = Math.max(0, Math.round(x * 100) / 100); inp.value = cur; wh.go(cur); };
  $('#wp-minus').onclick = () => setCur(Math.ceil(cur / step - 1e-9) * step - step);
  $('#wp-plus').onclick = () => setCur(Math.floor(cur / step + 1e-9) * step + step);
  inp.oninput = () => { const n = num(inp.value); if (n != null && n >= 0) { cur = n; wh.go(n); } };
  $('#close').onclick = closeSheet;
  $('#wp-ok').onclick = () => { s.w = cur; save(); closeSheet(); render(); };
}

function bindActive() {
  const a = state.active;
  const v = $('#active-card');
  const ij = (s) => s.split(':').map(Number);
  $('#a-title').oninput = (e) => { a.title = e.target.value; save(); };
  v.querySelectorAll('[data-w]').forEach((inp) => {
    inp.onclick = () => { const [i, j] = ij(inp.dataset.w); openWeightPicker(i, j, inp.placeholder); };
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
        haptic('light');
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
  v.querySelectorAll('[data-swap]').forEach((b) => {
    b.onclick = () => {
      const it = a.items[+b.dataset.swap];
      openStrengthPicker({
        title: `${it.ex} を入れ替え`,
        part: exInfo(it.ex).part,
        inUse: new Set(a.items.map((x) => x.ex)),
        onPick: (name) => {
          if (it.sets.some((s) => s.done) && !confirm(`${it.ex}で入れたセットは消えます。入れ替えますか？`)) return;
          swapItem(it, name);
          save(); closeSheet(); render();
        },
      });
    };
  });
  makeSortable(v, '.ex-card', (from, to) => {
    a.items.splice(to, 0, a.items.splice(from, 1)[0]);
    save(); render();
  });
  $('#add-exercise').onclick = () => openStrengthPicker();
  $('#a-cancel').onclick = () => {
    if (!confirm('この筋トレを記録せずに破棄しますか？')) return;
    state.active = null;
    save(); render();
  };
  $('#a-finish').onclick = openFinishSheet;
}

/* ---------- ドラッグで並べ替え ----------
   itemSel の要素の中の .drag をつかんで上下に動かす。並べ替え中は .sorting で中身をたたむ */
function makeSortable(box, itemSel, onMove) {
  box.querySelectorAll(`${itemSel} .drag`).forEach((h) => {
    h.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      const el = h.closest(itemSel);
      const parent = el.parentNode;
      const sibs = () => [...parent.children].filter((c) => c.matches(itemSel));
      const from = sibs().indexOf(el);
      let lastY = ev.clientY;
      parent.classList.add('sorting');
      el.classList.add('dragging');
      const scroller = el.closest('#sheet-body') || document.scrollingElement;
      // たたんだあと、つかんだ所が指の下に来るようにする
      const r0 = el.getBoundingClientRect();
      scroller.scrollTop += r0.top + r0.height / 2 - lastY;
      const place = () => {
        const list = sibs();
        const others = list.filter((o) => o !== el);
        // 指より上にある（中心が指より上の）ものの数 = 新しい位置
        const to = others.filter((o) => { const r = o.getBoundingClientRect(); return r.top + r.height / 2 < lastY; }).length;
        if (to === list.indexOf(el)) return;
        parent.insertBefore(el, others[to] || others[others.length - 1].nextSibling);
      };
      const move = (e) => { lastY = e.clientY; place(); };
      const timer = setInterval(() => {
        const box2 = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
        if (lastY < box2.top + 60) scroller.scrollTop -= 10;
        else if (lastY > box2.bottom - 60) scroller.scrollTop += 10;
        else return;
        place();
      }, 16);
      const up = () => {
        clearInterval(timer);
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        removeEventListener('pointercancel', up);
        parent.classList.remove('sorting');
        el.classList.remove('dragging');
        const to = sibs().indexOf(el);
        if (to !== from) onMove(from, to);
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
      addEventListener('pointercancel', up);
    });
  });
}

/* ---------- 種目を選ぶ ---------- */
// ctx: {inUse, onPick(name), back()} … 1つ選ぶ（入れ替え）
//      {inUse, multi: true, onPickMany(names), back()} … いくつでも選んで、まとめて追加
// 省略時は進行中の筋トレに、まとめて追加する
function openStrengthPicker(ctx = null) {
  ctx = ctx || {
    inUse: new Set(state.active.items.map((i) => i.ex)),
    multi: true,
    onPickMany: (names) => {
      state.active.items.push(...names.map((n) => newItem(n)));
      save(); closeSheet(); render();
      setTimeout(() => document.querySelector('.ex-card:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    },
    back: null,
  };
  if (ctx.multi && !ctx.selected) ctx.selected = [];
  const counts = {};
  for (const d of Object.values(state.days)) for (const w of d.workouts || []) if (w.type === 'strength') for (const it of w.items) counts[it.ex] = (counts[it.ex] || 0) + 1;
  const all = () => [...(state.customEx || []), ...STRENGTH_EXERCISES].map((e) => ({ eq: 'その他', ...e }));
  const parts = ['よく使う', ...STRENGTH_PARTS, '自分で追加'];
  // 部位 → 器具 → 種目。入れ替えのときは元の種目の部位から
  const pick = ctx.pick || { q: '', part: ctx.part && STRENGTH_PARTS.includes(ctx.part) ? ctx.part : Object.keys(counts).length ? 'よく使う' : '胸', eq: 'すべて' };
  ctx.pick = pick;

  openSheet(`
    <div class="sheet-title">${ctx.back ? '<button class="linkbtn" id="pk-back">‹ 戻る</button>' : ''}<h3>${esc(ctx.title || '種目を追加')}</h3>${ctx.back ? '' : '<button class="iconbtn" id="pk-close">' + ic('x') + '</button>'}</div>
    <input class="search" id="q" type="search" placeholder="種目名で検索" autocomplete="off">
    <div class="chips" id="chips"></div>
    <div class="chips eqchips" id="eqchips"></div>
    <div class="results" id="results"></div>
    <button class="linkbtn" id="custom" style="margin-top:10px">＋ リストにない種目を作る</button>
    ${ctx.multi ? '<div class="btnrow"><button class="btn primary" id="pk-ok"></button></div>' : ''}`);

  const isSel = (n) => ctx.multi && ctx.selected.includes(n);
  const row = (e) => `<div class="result ${isSel(e.name) ? 'picked' : ''} ${ctx.multi && ctx.inUse.has(e.name) ? 'used' : ''}" data-name="${esc(e.name)}"><div><div class="name">${esc(e.name)}${ctx.inUse.has(e.name) ? '<span class="tag">追加済み</span>' : ''}</div>
    <div class="sub">${e.part}・${e.eq}${e.kind === 'sec' ? '・秒' : ''}</div></div>${EX_GUIDES[e.name] ? `<button class="guide-q" data-guide="${esc(e.name)}" aria-label="${esc(e.name)}の使い方">?</button>` : ''}<div class="kcal">${ctx.multi ? ctx.inUse.has(e.name) ? '' : `<span class="pick-box">${isSel(e.name) ? ctx.selected.indexOf(e.name) + 1 : ''}</span>` : '＋'}</div></div>`;
  const drawOk = () => {
    if (!ctx.multi) return;
    const n = ctx.selected.length;
    $('#pk-ok').disabled = !n;
    $('#pk-ok').textContent = n ? `${n}種目を追加` : '種目を選んでください';
  };
  const draw = () => {
    const sl = $('#chips').scrollLeft; // 押し直しても横スクロールの位置を保つ
    $('#chips').innerHTML = parts.map((p) => `<button class="chip ${pick.part === p && !pick.q ? 'active' : ''}" data-p="${p}">${p}</button>`).join('');
    $('#chips').scrollLeft = sl;
    if (!sl) { const on = $('#chips').querySelector('.active'); if (on) $('#chips').scrollLeft = on.getBoundingClientRect().left - $('#chips').getBoundingClientRect().left - 40; }
    $('#chips').querySelectorAll('.chip').forEach((b) => { b.onclick = () => { pick.part = b.dataset.p; pick.eq = 'すべて'; pick.q = ''; $('#q').value = ''; draw(); }; });
    let list;
    if (pick.q) list = all().filter((e) => guideMatch(e.name, pick.q));
    else if (pick.part === 'よく使う') list = all().filter((e) => counts[e.name]).sort((x, y) => counts[y.name] - counts[x.name]);
    else if (pick.part === '自分で追加') list = all().filter((e) => (state.customEx || []).some((c) => c.name === e.name));
    else list = all().filter((e) => e.part === pick.part);
    // 器具の絞り込み（部位を選んでいるときだけ。種目がある器具だけ出す）
    const byPart = !pick.q && STRENGTH_PARTS.includes(pick.part);
    const eqs = byPart ? STRENGTH_EQUIP.filter((q) => list.some((e) => e.eq === q)) : [];
    $('#eqchips').innerHTML = eqs.length > 1 ? ['すべて', ...eqs].map((q) => `<button class="chip ${pick.eq === q ? 'active' : ''}" data-q="${q}">${q}</button>`).join('') : '';
    $('#eqchips').querySelectorAll('.chip').forEach((b) => { b.onclick = () => { pick.eq = b.dataset.q; draw(); }; });
    let html;
    if (!list.length) {
      html = `<div class="empty" style="padding:16px 4px">${pick.part === 'よく使う' && !pick.q ? 'まだ記録がありません。部位から選んでください。' : '見つかりません。下の「リストにない種目を作る」から追加できます。'}</div>`;
    } else if (byPart && pick.eq === 'すべて' && eqs.length > 1) {
      // 器具ごとに見出しを付けて並べる
      html = eqs.map((q) => `<div class="shop-genre">${q}</div>${list.filter((e) => e.eq === q).map(row).join('')}`).join('');
    } else {
      html = (byPart && pick.eq !== 'すべて' ? list.filter((e) => e.eq === pick.eq) : list).map(row).join('');
    }
    $('#results').innerHTML = html;
    $('#results').querySelectorAll('[data-guide]').forEach((b) => {
      b.onclick = (ev) => { ev.stopPropagation(); const top = $('#sheet-body').scrollTop; openGuide(b.dataset.guide, () => { openStrengthPicker(ctx); $('#sheet-body').scrollTop = top; }); };
    });
    $('#results').querySelectorAll('[data-name]').forEach((el) => {
      el.onclick = () => {
        if (!ctx.multi) { ctx.onPick(el.dataset.name); return; }
        // 押した順に番号を付ける（その順で追加する）
        const n = el.dataset.name, i = ctx.selected.indexOf(n);
        if (ctx.inUse.has(n)) { toast('もう入っている種目です'); return; }
        if (i >= 0) ctx.selected.splice(i, 1); else ctx.selected.push(n);
        const top = $('#sheet-body').scrollTop;
        draw(); $('#sheet-body').scrollTop = top;
      };
    });
    drawOk();
  };
  $('#q').value = pick.q;
  $('#q').oninput = (e) => { pick.q = e.target.value.trim(); draw(); };
  $('#custom').onclick = () => openCustomExercise(ctx);
  if (ctx.multi) $('#pk-ok').onclick = () => { if (ctx.selected.length) ctx.onPickMany([...ctx.selected]); };
  if (ctx.back) $('#pk-back').onclick = ctx.back;
  else $('#pk-close').onclick = closeSheet;
  draw();
}

function openCustomExercise(ctx) {
  openSheet(`
    <div class="sheet-title"><h3>新しい種目</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form">
      <div><label>種目名</label><input type="text" id="c-name" placeholder="例: スミスマシンスクワット"></div>
      <div class="row2">
        <div><label>部位</label><select id="c-part">${STRENGTH_PARTS.map((p) => `<option>${p}</option>`).join('')}</select></div>
        <div><label>器具</label><select id="c-eq">${STRENGTH_EQUIP.map((q) => `<option>${q}</option>`).join('')}</select></div>
      </div>
      <div><label>記録のしかた</label><select id="c-kind"><option value="w">重さ×回数</option><option value="bw">自重（加重は任意）</option><option value="sec">秒</option></select></div>
    </div>
    <div class="btnrow"><button class="btn ghost" id="back">戻る</button><button class="btn primary" id="ok">追加</button></div>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#back').onclick = () => openStrengthPicker(ctx);
  $('#ok').onclick = () => {
    const name = $('#c-name').value.trim();
    if (!name) { toast('種目名を入れてください'); return; }
    if (exInfo(name).part !== 'その他') { toast('同じ名前の種目があります'); return; }
    state.customEx = [{ name, part: $('#c-part').value, eq: $('#c-eq').value, kind: $('#c-kind').value }, ...(state.customEx || [])];
    save();
    // まとめて選ぶときは、選んだ物に入れて一覧に戻る
    if (ctx.multi) { ctx.selected.push(name); openStrengthPicker(ctx); } else ctx.onPick(name);
  };
}

/* ---------- 終了 ---------- */
function openFinishSheet() {
  const a = state.active;
  const items = a.items.map((it) => ({ ex: it.ex, sets: it.sets.filter((s) => s.done || s.r > 0).map((s) => ({ w: s.w || 0, r: s.r })) })).filter((it) => it.sets.length);
  if (!items.length) { toast('記録したセットがありません'); return; }
  const f = { min: a.manual ? null : Math.max(1, Math.round(elapsedMin())), intensity: a.intensity || 'normal', hr: a.hr };

  openSheet(`
    <div class="sheet-title"><h3>筋トレを記録</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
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
    const ch = a.rid ? routineChanges(a) : null;
    state.active = null;
    save(); closeSheet(); render();
    haptic('success'); toast(`記録しました（−${fmt(rec.kcal)}kcal）`);
    // ルーティンと違うことをしていたら、ルーティンも直すか聞く
    if (ch) setTimeout(() => openRoutineUpdate(ch), 350);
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
    <div class="sheet-title"><h3>${esc(w.title || '筋トレ')}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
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

/* =========================================================
   これまでの記録（カレンダー／部位ごとのセット数／種目ごとの重さ）
   ========================================================= */
function strengthLog() {
  const out = [];
  for (const [date, d] of Object.entries(state.days)) for (const w of d.workouts || []) out.push({ date, w });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
function weekStart(date) { // 月曜はじまり
  const g = parseYmd(date).getDay();
  return addDays(date, -((g + 6) % 7));
}
// 部位の色（カレンダーの円グラフ・内訳で共通）
const PART_COLOR = { 胸: '#ef4444', 背中: '#3b82f6', 脚: '#eab308', 肩: '#f97316', 腕: '#a855f7', 腹: '#06b6d4', 全身: '#64748b', その他: '#9ca3af' };
// その日の部位ごとのセット数 [[部位, セット数], ...]（多い順）
function partSets(date) {
  const c = {};
  for (const w of state.days[date]?.workouts || []) {
    if (w.type !== 'strength') continue;
    for (const it of w.items) { const p = exInfo(it.ex).part; c[p] = (c[p] || 0) + it.sets.length; }
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
}
function pieSvg(ps, size, hole = 0.45) {
  const total = ps.reduce((a, x) => a + x[1], 0);
  if (!total) return '';
  const r = size / 2;
  if (ps.length === 1) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${r}" cy="${r}" r="${r}" fill="${PART_COLOR[ps[0][0]] || PART_COLOR.その他}"/>${hole ? `<circle cx="${r}" cy="${r}" r="${r * hole}" fill="var(--card)"/>` : ''}</svg>`;
  }
  let a0 = -Math.PI / 2;
  const segs = ps.map(([p, n]) => {
    const a1 = a0 + (n / total) * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = `M${r},${r} L${r + r * Math.cos(a0)},${r + r * Math.sin(a0)} A${r},${r} 0 ${large} 1 ${r + r * Math.cos(a1)},${r + r * Math.sin(a1)} Z`;
    a0 = a1;
    return `<path d="${d}" fill="${PART_COLOR[p] || PART_COLOR.その他}"/>`;
  }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${segs}${hole ? `<circle cx="${r}" cy="${r}" r="${r * hole}" fill="var(--card)"/>` : ''}</svg>`;
}
// 収支が目標どおりか（目標の差から±100kcalまでは目標どおり。維持なら±200kcal）
// 減量中は、食べた量が下限（intakeFloor）を100kcal以上下回った日は「減らしすぎ」として目標どおりに数えない
function balanceOk(s) {
  const goal = -s.t.deficit;
  if (s.t.deficit > 0) return s.balance <= goal + 100 && s.intake >= intakeFloor(s.t.bmr) - 100;
  if (s.t.deficit < 0) return s.balance >= goal - 100;
  return Math.abs(s.balance) <= 200;
}
const sgn = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v))}`;

/* ---------- カレンダー（記録タブ） ---------- */
function calendarCardHtml() {
  const m = ui.calMonth || todayStr().slice(0, 7);
  const days = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate();
  const pad = parseYmd(m + '-01').getDay();
  let nS = 0, tot = 0, nBal = 0, nOk = 0;
  const cells = Array.from({ length: days }, (_, i) => {
    const dt = `${m}-${String(i + 1).padStart(2, '0')}`;
    const future = dt > todayStr();
    let bal = '';
    if (!future && state.days[dt]?.foods.length) {
      const s = summary(dt);
      const ok = balanceOk(s);
      tot += s.balance; nBal++; if (ok) nOk++;
      bal = `<span class="cal-bal ${ok ? 'ok' : 'ng'}">${sgn(r0(s.balance))}</span>`;
    }
    const ps = future ? [] : partSets(dt);
    if (ps.length) nS += (state.days[dt].workouts || []).filter((w) => w.type === 'strength').length;
    return `<button class="cal-d ${dt === todayStr() ? 'today' : ''}" data-cal="${dt}" ${future ? 'disabled' : ''}>
      <span class="cal-n">${i + 1}</span>${bal}<span class="cal-pie">${pieSvg(ps, 16, 0)}</span></button>`;
  });
  const usedParts = new Set();
  for (let i = 1; i <= days; i++) partSets(`${m}-${String(i).padStart(2, '0')}`).forEach(([p]) => usedParts.add(p));
  return `<div class="card" id="cal-card">
    <div class="cal-head"><button class="iconbtn" id="cal-prev" aria-label="前の月">‹</button><b>${+m.slice(0, 4)}年${+m.slice(5)}月</b><button class="iconbtn" id="cal-next" aria-label="次の月" ${m >= todayStr().slice(0, 7) ? 'disabled' : ''}>›</button></div>
    <div class="cal">${DOW.map((w) => `<span class="cal-w">${w}</span>`).join('')}${'<span></span>'.repeat(pad)}${cells.join('')}</div>
    ${usedParts.size ? `<div class="legend">${[...STRENGTH_PARTS, 'その他'].filter((p) => usedParts.has(p)).map((p) => `<span><i style="background:${PART_COLOR[p]}"></i>${p}</span>`).join('')}</div>` : ''}
    <div class="cal-sum">
      <div><span>筋トレ</span><b>${nS}回</b></div>
      <div><span>収支の合計</span><b class="${tot > 0 ? 'pos' : 'neg'}">${nBal ? sgn(r0(tot)) : '—'}</b>${nBal ? `<small>脂肪にして約${r1(Math.abs(tot) / KCAL_PER_KG)}kg${tot > 0 ? '増' : '減'}</small>` : ''}</div>
      <div><span>目標どおり</span><b>${nBal ? `${nOk}／${nBal}日` : '—'}</b></div>
    </div>
    <div class="hint">数字はその日の収支（食べた量 − 使った量）。<span class="cal-bal ok">緑</span>は目標どおり、<span class="cal-bal ng">赤</span>は目標から外れた日（食べすぎ、または減量中に食べる量が少なすぎた日）。円は筋トレした部位のセット数の割合です。日付を押すと内訳が出ます。</div>
  </div>`;
}
function bindCalendarCard() {
  const m = ui.calMonth || todayStr().slice(0, 7);
  const shift = (n) => { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1); ui.calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; render(); };
  $('#cal-prev').onclick = () => shift(-1);
  $('#cal-next').onclick = () => shift(1);
  $('#cal-card').querySelectorAll('[data-cal]').forEach((b) => { b.onclick = () => openCalDay(b.dataset.cal); });
}
function openCalDay(date) {
  const d = state.days[date];
  const ps = partSets(date);
  const total = ps.reduce((a, x) => a + x[1], 0);
  const s = d?.foods.length ? summary(date) : null;
  const wos = d?.workouts || [];
  openSheet(`
    <div class="sheet-title"><h3>${dateLabel(date)}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    ${s ? `<div class="nutri" style="grid-template-columns:repeat(3,1fr)">
      <div><div class="l">食べた量</div><div class="v">${fmt(s.intake)}</div></div>
      <div><div class="l">使った量</div><div class="v">${fmt(s.burn)}</div></div>
      <div><div class="l">収支（目標 ${sgn(r0(-s.t.deficit))}）</div><div class="v cal-bal ${balanceOk(s) ? 'ok' : 'ng'}">${sgn(r0(s.balance))}</div></div></div>`
      : '<div class="hint">この日は食事の記録がありません</div>'}
    ${total ? `<div class="day-parts">${pieSvg(ps, 96, 0.55)}<div>${ps.map(([p, n]) => `<div class="dp-row"><i style="background:${PART_COLOR[p] || PART_COLOR.その他}"></i>${p}<b>${n}セット</b><small>${Math.round((n / total) * 100)}%</small></div>`).join('')}</div></div>` : ''}
    ${wos.length ? `<div class="done-list" style="margin-top:10px">${wos.map((w) => w.type === 'strength'
      ? `<div><b>${ic('dumbbell')} ${esc(w.title || '筋トレ')}</b><span>${w.items.map((it) => `${esc(it.ex)} ${it.sets.length}セット`).join('、')}</span></div>`
      : `<div><b>${ic('run')} ${esc(CARDIO.find((a) => a.key === w.act)?.name || w.act)}</b><span>${r0(w.min)}分</span></div>`).join('')}</div>` : ''}
    <div class="btnrow">
      <button class="btn ghost" id="cd-food">食事を見る</button>
      <button class="btn ghost" id="cd-fit">運動を見る</button>
    </div>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#cd-food').onclick = () => { ui.date = date; closeSheet(); setTab('today'); };
  $('#cd-fit').onclick = () => { ui.date = date; closeSheet(); setTab('fitness'); };
}

/* ---------- 筋トレの記録（記録タブ）: 部位ごとのセット数／種目ごとの伸び ---------- */
function trainingCardHtml() {
  const mode = ui.fitGraph === 'ex' ? 'ex' : 'part';
  const log = strengthLog();
  let body;
  if (mode === 'part') {
    const ws = weekStart(todayStr());
    const lw = addDays(ws, -7);
    const cnt = { now: {}, prev: {} };
    for (const { date, w } of log) {
      if (w.type !== 'strength' || date < lw) continue;
      const k = date >= ws ? 'now' : 'prev';
      for (const it of w.items) { const p = exInfo(it.ex).part; cnt[k][p] = (cnt[k][p] || 0) + it.sets.length; }
    }
    const parts = [...STRENGTH_PARTS, ...(cnt.now['その他'] || cnt.prev['その他'] ? ['その他'] : [])];
    const max = Math.max(20, ...parts.map((p) => Math.max(cnt.now[p] || 0, cnt.prev[p] || 0)));
    body = `<div class="pbars">${parts.map((p) => `<div class="pbar"><span class="pl"><i style="background:${PART_COLOR[p]}"></i>${p}</span><div class="pt">
        <div class="pb now" style="width:${((cnt.now[p] || 0) / max) * 100}%"></div><div class="pb prev" style="width:${((cnt.prev[p] || 0) / max) * 100}%"></div>
        <i style="left:${(10 / max) * 100}%"></i><i style="left:${(20 / max) * 100}%"></i></div>
        <span class="pv">${cnt.now[p] || 0}<small>／${cnt.prev[p] || 0}</small></span></div>`).join('')}</div>
      <div class="hint"><span class="cal-key s"></span>今週（月曜から）　<span class="cal-key p"></span>先週　数字は 今週／先週 のセット数。縦の線は10と20セット。筋肉を大きくする目安は、1部位あたり週10〜20セットと言われています。</div>`;
  } else {
    const counts = {};
    for (const { w } of log) if (w.type === 'strength') for (const it of w.items) counts[it.ex] = (counts[it.ex] || 0) + 1;
    const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    if (!names.length) body = '<div class="empty">筋トレを記録すると、種目ごとの伸びが見られます</div>';
    else {
      const name = names.includes(ui.graphEx) ? ui.graphEx : names[0];
      body = `<select id="g-ex" class="g-ex">${names.map((n) => `<option ${n === name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${exProgressChart(name)}`;
    }
  }
  return `<div class="card" id="training-card">
    <h2>筋トレ</h2>
    <div class="seg" id="g-mode"><button data-g="part" class="${mode === 'part' ? 'active' : ''}">部位ごとのセット数</button><button data-g="ex" class="${mode === 'ex' ? 'active' : ''}">種目ごとの伸び</button></div>
    <div style="margin-top:10px">${body}</div>
  </div>`;
}
function bindTrainingCard() {
  $('#training-card').querySelectorAll('[data-g]').forEach((b) => { b.onclick = () => { ui.fitGraph = b.dataset.g; render(); }; });
  if ($('#g-ex')) $('#g-ex').onchange = (e) => { ui.graphEx = e.target.value; render(); };
}
// フィットネス画面の1行（今週の回数と部位。押すと記録タブ）
function fitWeekLineHtml() {
  const ws = weekStart(todayStr());
  let n = 0;
  const c = {};
  for (let i = 0; i < 7; i++) {
    const dt = addDays(ws, i);
    n += (state.days[dt]?.workouts || []).filter((w) => w.type === 'strength').length;
    partSets(dt).forEach(([p, k]) => { c[p] = (c[p] || 0) + k; });
  }
  const ps = Object.entries(c).sort((a, b) => b[1] - a[1]);
  return `<button class="card week-line" id="week-line">
    <span>${pieSvg(ps, 28, 0.5) || ''}</span>
    <span class="wl-text"><b>今週 筋トレ${n}回</b><small>${ps.length ? ps.map(([p, k]) => `${p}${k}`).join('・') + 'セット' : 'まだ記録がありません'}</small></span>
    <span class="wl-go">記録を見る ›</span></button>`;
}

// 種目の伸び: 重さ×回数の種目は「最大重量」と「推定MAX」の2本、それ以外は最多回数／最長秒
function exProgressChart(name) {
  const info = exInfo(name);
  const hist = exHistory(name).reverse();
  const series = info.kind === 'w'
    ? [{ label: '最大重量', cls: 'a', v: (h) => Math.max(0, ...h.sets.map((s) => s.w || 0)) },
       { label: '推定MAX', cls: 'b', v: (h) => Math.max(0, ...h.sets.map((s) => est1RM(s) || 0)) }]
    : [{ label: info.kind === 'sec' ? '最長（秒）' : '最多回数', cls: 'a', v: (h) => Math.max(0, ...h.sets.map((s) => s.r || 0)) }];
  const rows = hist.map((h) => ({ date: h.date, vals: series.map((s) => s.v(h) || null) }));
  if (rows.length < 2) return `<div class="empty">${rows.length ? '2回以上記録するとグラフが出ます' : 'まだ記録がありません'}</div>`;
  const W = 340, H = 170, L = 34, R = 8, T = 10, B = 20;
  const all = rows.flatMap((r) => r.vals).filter((v) => v > 0);
  const lo = Math.min(...all) * 0.95, hi = Math.max(...all) * 1.05;
  const x = (i) => L + (i / (rows.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const lines = series.map((s, k) => {
    const pts = rows.map((r, i) => (r.vals[k] > 0 ? [x(i), y(r.vals[k])] : null)).filter(Boolean);
    return `<path class="gl ${s.cls}" d="${pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join('')}"/>${pts.map((p) => `<circle class="gd ${s.cls}" cx="${p[0]}" cy="${p[1]}" r="3"/>`).join('')}`;
  }).join('');
  const last = rows[rows.length - 1], first = rows[0];
  const diff = series.map((s, k) => `${s.label} <b>${r1(last.vals[k] || 0)}</b>${info.kind === 'w' ? 'kg' : ''}（最初から ${(last.vals[k] || 0) - (first.vals[k] || 0) >= 0 ? '+' : ''}${r1((last.vals[k] || 0) - (first.vals[k] || 0))}）`).join('　');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
      ${[lo, (lo + hi) / 2, hi].map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 4}" y="${y(t) + 3}" text-anchor="end">${r0(t)}</text>`).join('')}
      ${lines}
      <text x="${L}" y="${H - 4}">${first.date.slice(5).replace('-', '/')}</text>
      <text x="${W - R}" y="${H - 4}" text-anchor="end">${last.date.slice(5).replace('-', '/')}</text>
    </svg>
    <div class="hint">${series.length > 1 ? '<span class="cal-key s"></span>最大重量　<span class="cal-key b"></span>推定MAX（1回だけ挙げられる重さの目安＝重さ×(1＋回数÷30)、12回以下のセットで計算）<br>' : ''}最新：${diff}</div>`;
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
    <div class="sheet-title"><h3>${esc(name)}</h3>${EX_GUIDES[name] ? '<button class="linkbtn" id="to-guide">使い方</button>' : ''}<button class="iconbtn" id="close">${ic('x')}</button></div>
    ${best ? `<div class="hint">${label}の自己ベスト: <b>${r1(best)}</b></div>` : ''}
    ${chart || `<div class="empty">${hist.length ? '2回以上記録するとグラフが出ます' : 'まだ記録がありません'}</div>`}
    <div class="done-list" style="margin-top:10px">${hist.slice().reverse().slice(0, 30).map((h) => `<div><b>${h.date.slice(5).replace('-', '/')}</b><span>${h.sets.map((s) => setLabel(s, info.kind)).join(', ')}</span></div>`).join('')}</div>
    ${info.kind === 'w' ? '<div class="hint" style="margin-top:8px">推定最大挙上重量 = 重さ × (1 + 回数 ÷ 30)。12回以下のセットで計算</div>' : ''}`, { short: true });
  $('#close').onclick = closeSheet;
  if ($('#to-guide')) $('#to-guide').onclick = () => openGuide(name, () => openExHistory(name));
}

/* ---------- 種目の使い方（js/guides.js） ---------- */
// 名前・MoveKit の名前・別名のどれかに検索語が入っていれば当たり
function guideMatch(name, q) {
  const n = norm(q);
  if (norm(name).includes(n)) return true;
  const g = EX_GUIDES[name];
  return !!g && [g.mk, ...g.aliases].some((a) => norm(a).includes(n));
}
function openGuide(name, back = null) {
  const g = EX_GUIDES[name];
  if (!g) return;
  const media = g.video
    ? `<video class="guide-media" src="${esc(g.video)}" ${g.photo ? `poster="${esc(g.photo)}"` : ''} autoplay loop muted playsinline></video>`
    : g.photo ? `<img class="guide-media" src="${esc(g.photo)}" alt="${esc(name)}">`
      : '<div class="guide-media empty-media">写真・動画は準備中です</div>';
  const sec = (title, body) => `<div class="guide-sec"><h4>${title}</h4>${body}</div>`;
  openSheet(`
    <div class="sheet-title">${back ? '<button class="linkbtn" id="gd-back">‹ 戻る</button>' : ''}<h3>${esc(name)}</h3>${back ? '' : `<button class="iconbtn" id="gd-close">${ic('x')}</button>`}</div>
    ${media}
    ${g.look ? sec('どんなマシン？', `<p>${esc(g.look)}</p>`) : ''}
    ${g.aliases.length ? sec('ほかの呼び方', `<div class="guide-chips">${g.aliases.map((a) => `<span>${esc(a)}</span>`).join('')}</div>`) : ''}
    ${g.setup ? sec('最初に合わせるところ', `<ul class="guide-check">${g.setup.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`) : ''}
    ${g.desc ? sec('やり方', `<p>${esc(g.desc)}</p>`) : ''}
    ${g.pm.length ? sec('効く筋肉', `<p><b>${g.pm.map(esc).join('・')}</b>${g.sm.length ? `<span class="guide-sub">（補助：${g.sm.map(esc).join('・')}）</span>` : ''}</p>`) : ''}
    ${g.met ? sec('運動の強さ', `<p><b>${g.met} METs</b><span class="guide-sub">（安静にしているときの約${g.met}倍のエネルギーを使う目安）</span></p>`) : ''}
    <div class="guide-credit">種目の名前・説明・筋肉・METs の一部は MoveKit（CC BY 4.0）による</div>`);
  if (back) $('#gd-back').onclick = back; else $('#gd-close').onclick = closeSheet;
}

/* ---------- 有酸素 ---------- */
function openCardioPicker() {
  const counts = {};
  for (const d of Object.values(state.days)) for (const w of d.workouts || []) if (w.type === 'cardio') counts[w.act] = (counts[w.act] || 0) + 1;
  const list = [...CARDIO].sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0));
  openSheet(`
    <div class="sheet-title"><h3>有酸素運動</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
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
    <div class="sheet-title"><h3>${esc(act.name)}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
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
    haptic('success'); toast(entry ? '保存しました' : `${act.name}を記録しました（−${fmt(rec.kcal)}kcal）`);
  };
  calc();
}
