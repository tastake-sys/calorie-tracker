/* =========================================================
   ルーティン（SPEC.md「ルーティン」）
   - 分割の仕方を選んで作る → 日と種目は自由に直せる
   - 回し方: 順番に回す（前回の次の日）／曜日で固定
   - 種目ごとに セット数・目標回数・重さを上げる幅
   - 重さの提案は吹き出しで出し、押したときだけ変える
   ========================================================= */
const SPLITS = {
  full: { label: '全身', desc: '毎回全身。週2〜3回の人向け', days: [
    ['全身A', ['スクワット', 'ベンチプレス', 'ベントオーバーロウ', 'ショルダープレス（ダンベル）', 'プランク']],
    ['全身B', ['デッドリフト', 'インクラインダンベルプレス', 'ラットプルダウン', 'ランジ', 'クランチ']],
  ] },
  ul: { label: '上半身・下半身', desc: '2分割。週4回くらいの人向け', days: [
    ['上半身', ['ベンチプレス', 'ベントオーバーロウ', 'ショルダープレス（ダンベル）', 'ラットプルダウン', 'ダンベルカール', 'トライセプスプレスダウン']],
    ['下半身', ['スクワット', 'ルーマニアンデッドリフト', 'レッグプレス', 'レッグカール', 'カーフレイズ', 'クランチ']],
  ] },
  ppl: { label: '押す・引く・脚', desc: '3分割。胸・肩・三頭／背中・二頭／脚', days: [
    ['押す（胸・肩・三頭）', ['ベンチプレス', 'インクラインダンベルプレス', 'ショルダープレス（ダンベル）', 'サイドレイズ', 'トライセプスプレスダウン']],
    ['引く（背中・二頭）', ['デッドリフト', 'ラットプルダウン', 'シーテッドロウ', 'フェイスプル', 'ダンベルカール']],
    ['脚', ['スクワット', 'レッグプレス', 'ルーマニアンデッドリフト', 'レッグカール', 'カーフレイズ']],
  ] },
  bro: { label: '部位別', desc: '胸／背中／脚／肩／腕の5分割', days: [
    ['胸', ['ベンチプレス', 'インクラインダンベルプレス', 'ダンベルフライ', 'ケーブルクロスオーバー']],
    ['背中', ['デッドリフト', '懸垂', 'ラットプルダウン', 'ベントオーバーロウ']],
    ['脚', ['スクワット', 'レッグプレス', 'レッグエクステンション', 'レッグカール', 'カーフレイズ']],
    ['肩', ['ショルダープレス（バーベル）', 'サイドレイズ', 'リアレイズ', 'シュラッグ']],
    ['腕', ['バーベルカール', 'ハンマーカール', 'フレンチプレス', 'トライセプスプレスダウン']],
  ] },
  custom: { label: '自分で作る', desc: '空の日から自分で組む', days: [['1日目', []]] },
};
const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const MODE_LABEL = { order: '順番に回す', week: '曜日で固定' };

function newRoutineEx(ex) {
  const k = exInfo(ex).kind;
  if (k === 'sec') return { ex, sets: 3, rmin: 30, rmax: 60, step: 0 };
  if (k === 'bw') return { ex, sets: 3, rmin: 10, rmax: 15, step: 2.5 };
  return { ex, sets: 3, rmin: 8, rmax: 10, step: 2.5 };
}
function makeRoutine(split, mode) {
  const s = SPLITS[split];
  return {
    id: uid(), name: split === 'custom' ? 'マイルーティン' : s.label, split, mode,
    days: s.days.map(([name, exs]) => ({ id: uid(), name, dows: [], exs: exs.map(newRoutineEx) })),
  };
}
function curRoutine() {
  const rs = state.routines || [];
  return rs.find((r) => r.id === state.routineId) || rs[0] || null;
}

// 前のテンプレートをルーティンに移す（1回だけ）
function migrateTemplates() {
  if (!state.routines) state.routines = [];
  if (!state.templates) return;
  if (state.templates.length) {
    const r = {
      id: uid(), name: 'これまでのテンプレート', split: 'custom', mode: 'order',
      days: state.templates.map((t) => ({ id: uid(), name: t.name, dows: [], exs: t.exs.map(newRoutineEx) })),
    };
    state.routines.push(r);
    if (!state.routineId) state.routineId = r.id;
  }
  delete state.templates;
  save();
}

// 次にやる日（曜日モードで今日が割り当てなしなら null）
function nextRoutineDay(r, date = todayStr()) {
  if (!r || !r.days.length) return null;
  if (r.mode === 'week') {
    const w = new Date(date + 'T00:00').getDay();
    return r.days.find((d) => (d.dows || []).includes(w)) || null;
  }
  let last = null;
  for (const [dt, d] of Object.entries(state.days)) {
    if (dt > date) continue;
    for (const wo of d.workouts || []) if (wo.rid === r.id && (!last || dt >= last.dt)) last = { dt, day: wo.rday };
  }
  const i = last ? r.days.findIndex((d) => d.id === last.day) : -1;
  return r.days[(i + 1) % r.days.length];
}

// 重さを上げる提案: 前回すべてのセットで目標回数の上限までできたとき
function upSuggestion(it, prev) {
  const info = exInfo(it.ex);
  if (!it.plan || !prev || it.sug || info.kind === 'sec' || !(it.plan.step > 0)) return null;
  if (!prev.sets.length || !prev.sets.every((s) => s.r >= it.plan.rmax)) return null;
  const w = Math.max(...prev.sets.map((s) => s.w || 0));
  if (!(w > 0)) return null; // 自重だけの種目は重さの提案をしない
  return { n: prev.sets.length, r: it.plan.rmax, to: Math.round((w + it.plan.step) * 100) / 100 };
}

/* ---------- フィットネス画面のルーティン欄 ---------- */
function routineCardHtml() {
  const r = curRoutine();
  if (!r) {
    return `<div class="card"><h2>ルーティン</h2>
      <div class="empty">分割の仕方を選ぶと、日ごとの種目が入った状態で作れます</div>
      <button class="btn primary block" id="rt-new" style="margin-top:10px">ルーティンを作る</button></div>`;
  }
  const nd = nextRoutineDay(r, ui.date);
  return `<div class="card">
    <h2>ルーティン <span class="meta">${esc(r.name)}・${MODE_LABEL[r.mode]}</span></h2>
    ${r.days.map((d) => `<div class="list-row">
      <div><div>${esc(d.name)}${nd && nd.id === d.id ? '<span class="tag">次</span>' : ''}${r.mode === 'week' ? `<span class="hint" style="margin-left:6px">${(d.dows || []).length ? d.dows.map((k) => DOW[k]).join('・') : '曜日なし'}</span>` : ''}</div>
      <div class="hint" style="margin:0">${d.exs.length ? d.exs.map((e) => esc(e.ex)).join('・') : '種目なし'}</div></div></div>`).join('')}
    <div class="btnrow"><button class="btn ghost" id="rt-list">切り替え・新規</button><button class="btn ghost" id="rt-edit">編集</button></div>
  </div>`;
}
function bindRoutineCard() {
  const r = curRoutine();
  if (!r) { $('#rt-new').onclick = openNewRoutine; return; }
  $('#rt-edit').onclick = () => openRoutineEditor(r.id);
  $('#rt-list').onclick = openRoutineList;
}

/* ---------- 切り替え ---------- */
function openRoutineList() {
  const rs = state.routines || [];
  const cur = curRoutine();
  openSheet(`
    <div class="sheet-title"><h3>ルーティン</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    ${rs.map((r) => `<div class="result" data-rid="${r.id}"><div><div class="name">${esc(r.name)}${cur && cur.id === r.id ? '<span class="tag">使用中</span>' : ''}</div>
      <div class="sub">${MODE_LABEL[r.mode]}・${r.days.map((d) => esc(d.name)).join('／')}</div></div><div class="kcal">›</div></div>`).join('')}
    <button class="btn primary block" id="rt-new" style="margin-top:14px">新しく作る</button>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#rt-new').onclick = openNewRoutine;
  document.querySelectorAll('[data-rid]').forEach((el) => {
    el.onclick = () => { state.routineId = el.dataset.rid; save(); closeSheet(); render(); toast('切り替えました'); };
  });
}

/* ---------- 新しく作る ----------
   分割と回し方を選ぶ → 中身を見て「この内容で作る」→ 編集画面で直して保存（保存するまでは作られない） */
const DEFAULT_DOWS = { 1: [[1, 3, 5]], 2: [[1], [4]], 3: [[1], [3], [5]], 4: [[1], [2], [4], [5]], 5: [[1], [2], [3], [4], [5]], 6: [[1], [2], [3], [4], [5], [6]] };
function openNewRoutine() {
  const f = { split: 'ppl', mode: 'order' };
  openSheet(`
    <div class="sheet-title"><h3>ルーティンを作る</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="steps"><span class="on">1 分割を選ぶ</span><span>2 種目を直す</span><span>3 保存</span></div>
    <div class="form">
      <div><label>分割の仕方</label><div id="nr-split"></div></div>
      <div><label>回し方</label><div class="seg" id="nr-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button data-m="${k}">${l}</button>`).join('')}</div>
        <div class="hint" id="nr-modehint"></div></div>
      <div><label>中身</label><div id="nr-preview" class="rt-preview"></div></div>
    </div>
    <button class="btn primary block" id="nr-ok" style="margin-top:14px">この内容で作る（このあと直せます）</button>`);
  const draw = () => {
    $('#nr-split').innerHTML = Object.entries(SPLITS).map(([k, s]) => `<div class="result opt ${f.split === k ? 'on' : ''}" data-split="${k}">
      <div><div class="name">${s.label}</div><div class="sub">${s.desc}</div></div><div class="kcal">${f.split === k ? '✓' : ''}</div></div>`).join('');
    $('#nr-split').querySelectorAll('[data-split]').forEach((el) => { el.onclick = () => { f.split = el.dataset.split; draw(); }; });
    $('#nr-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === f.mode));
    const days = SPLITS[f.split].days;
    const dows = DEFAULT_DOWS[days.length];
    $('#nr-modehint').textContent = f.mode === 'order'
      ? '前回やった日の次の日を「次」として出します。休んでもずれません。'
      : '日ごとに曜日を決めて、今日の曜日の日を出します。曜日は次の画面で変えられます。';
    $('#nr-preview').innerHTML = days.map(([name, exs], i) => `<div><b>${esc(name)}</b>${f.mode === 'week' && dows ? `<span class="hint" style="margin-left:6px">${dows[i].map((k) => DOW[k]).join('・')}</span>` : ''}
      <div class="hint" style="margin:0">${exs.length ? exs.map(esc).join('・') : '種目はこのあと選びます'}</div></div>`).join('');
  };
  $('#nr-mode').querySelectorAll('button').forEach((b) => { b.onclick = () => { f.mode = b.dataset.m; draw(); }; });
  $('#close').onclick = closeSheet;
  $('#nr-ok').onclick = () => {
    const r = makeRoutine(f.split, f.mode);
    const dows = DEFAULT_DOWS[r.days.length];
    if (f.mode === 'week' && dows) r.days.forEach((d, i) => { d.dows = [...dows[i]]; });
    openRoutineEditor(r, true);
  };
  draw();
}

/* ---------- 編集 ----------
   全部の日を縦に並べて、一目で見えるようにする。種目は1行にたたみ、押すと
   セット数・目標回数（＋−でも直接入力でも）・重さを上げる幅が開く */
let rtDraft = null;
const STEP_CHOICES = [0, 1, 2.5, 5];
function openRoutineEditor(idOrRoutine, isNew = false) {
  const r = typeof idOrRoutine === 'string' ? state.routines.find((x) => x.id === idOrRoutine) : idOrRoutine;
  rtDraft = { orig: isNew ? '' : JSON.stringify(r), r: JSON.parse(JSON.stringify(r)), isNew, open: '' };
  drawRoutineEditor();
}
function exSummary(e) {
  const k = exInfo(e.ex).kind;
  const u = k === 'sec' ? '秒' : '回';
  const reps = e.rmin && e.rmax && e.rmin !== e.rmax ? `${e.rmin}〜${e.rmax}` : (e.rmax || e.rmin || '—');
  return `${e.sets}セット × ${reps}${u}${k !== 'sec' && e.step > 0 ? `・+${e.step}kg` : ''}`;
}
// −［数字］＋。数字は押すと全部選ばれて、そのまま打ち直せる
function stepperHtml(key, val) {
  return `<span class="stp"><button class="mini" data-stp="${key}:-1" aria-label="減らす">−</button><input type="number" inputmode="numeric" data-val="${key}" value="${val ?? ''}"><button class="mini" data-stp="${key}:1" aria-label="増やす">＋</button></span>`;
}
const STP_LIMIT = { sets: [1, 10], rmin: [1, 300], rmax: [1, 300] };
function drawRoutineEditor(keepScroll = false) {
  const bodyTop = keepScroll ? $('#sheet-body')?.scrollTop || 0 : 0;
  const r = rtDraft.r;
  const week = r.mode === 'week';
  const exRow = (e, di, ei, nEx) => {
    const k = exInfo(e.ex).kind;
    const key = `${di}:${ei}`;
    const open = rtDraft.open === key;
    return `<div class="rt-ex ${open ? 'open' : ''}">
      <div class="rt-exname">
        ${nEx > 1 ? '<span class="drag" aria-label="ドラッグで並べ替え">≡</span>' : ''}
        <button class="rt-extoggle" data-open="${key}"><span>${esc(e.ex)}</span><small>${exSummary(e)}</small></button>
        <button class="swapbtn" data-exswap="${key}" aria-label="別の種目に入れ替え">${ic('swap')} 入替</button>
        <button class="iconbtn" data-exdel="${key}" aria-label="種目を外す">${ic('x')}</button>
      </div>
      ${open ? `<div class="rt-ctl">
        <div class="ctlrow"><span class="lbl">セット数</span>${stepperHtml(`${key}:sets`, e.sets)}</div>
        <div class="ctlrow wide"><span class="lbl">目標の${k === 'sec' ? '秒数' : '回数'}</span>${stepperHtml(`${key}:rmin`, e.rmin)}<span class="sep">〜</span>${stepperHtml(`${key}:rmax`, e.rmax)}</div>
        ${k === 'sec' ? '' : `<div class="ctlrow"><span class="lbl">重さを上げる幅</span><div class="seg stepseg">${STEP_CHOICES.map((v) => `<button data-step="${key}:${v}" class="${(e.step || 0) === v ? 'active' : ''}">${v ? `${v}kg` : 'なし'}</button>`).join('')}</div></div>
        <div class="hint" style="margin:2px 0 0">全セットで目標の上限までできたら、次回この幅だけ重さを上げる提案を出します。</div>`}
      </div>` : ''}
    </div>`;
  };
  const dayHtml = (d, di) => `<section class="rt-day" data-di="${di}">
      <div class="rt-dayhead">
        <input class="title-input" data-dname="${di}" value="${esc(d.name)}" placeholder="日の名前">
        ${r.days.length > 1 ? `<button class="iconbtn" data-dmove="${di}:-1" ${di === 0 ? 'disabled' : ''} aria-label="上へ">↑</button><button class="iconbtn" data-dmove="${di}:1" ${di === r.days.length - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>` : ''}
        <button class="iconbtn" data-ddel="${di}" aria-label="この日を削除">${ic('trash')}</button>
      </div>
      ${week ? `<div class="dow">${DOW.map((w, k) => `<button class="chip ${(d.dows || []).includes(k) ? 'active' : ''}" data-dow="${di}:${k}">${w}</button>`).join('')}</div>` : ''}
      <div class="rt-exlist" data-list="${di}">
        ${d.exs.map((e, ei) => exRow(e, di, ei, d.exs.length)).join('') || '<div class="empty" style="padding:10px 4px">種目がありません</div>'}
      </div>
      <button class="btn add-ex block" data-addex="${di}">＋ 種目を追加<small>いくつでもまとめて選べます</small></button>
    </section>`;
  openSheet(`
    <div class="sheet-title"><h3>${rtDraft.isNew ? 'ルーティンを作る' : 'ルーティンを編集'}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <div class="form">
      <div><label>名前</label><input type="text" id="re-name" value="${esc(r.name)}"></div>
      <div><label>回し方</label><div class="seg" id="re-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button data-m="${k}" class="${r.mode === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div class="hint">${week ? '日ごとに曜日を選ぶと、その曜日の日を「今日のメニュー」として出します。' : '前回やった日の次の日を「次」として出します。休んでもずれません。'}</div></div>
    </div>
    ${r.days.map(dayHtml).join('')}
    <button class="btn ghost block" id="re-addday" style="margin-top:14px">＋ 日を追加</button>
    <div class="hint">種目名を押すと、セット数・目標回数・重さを上げる幅を変えられます。≡ をつかむと並べ替えられます。</div>
    <div class="btnrow">
      ${rtDraft.isNew ? '<button class="btn ghost" id="re-cancel">やめる</button>' : '<button class="btn danger" id="re-del">削除</button>'}
      <button class="btn primary" id="re-save">${rtDraft.isNew ? '保存して完成' : '保存'}</button>
    </div>`);
  if (keepScroll) $('#sheet-body').scrollTop = bodyTop;

  const redraw = () => drawRoutineEditor(true);
  const body = $('#sheet-body');
  const at = (key) => { const [di, ei] = key.split(':').map(Number); return { d: r.days[di], e: r.days[di]?.exs[ei], di, ei }; };
  $('#re-name').oninput = (e) => { r.name = e.target.value; };
  $('#re-mode').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      r.mode = b.dataset.m;
      // 曜日にしたとき、どの日にも曜日がなければ目安を入れておく
      const dows = DEFAULT_DOWS[r.days.length];
      if (r.mode === 'week' && dows && r.days.every((x) => !(x.dows || []).length)) r.days.forEach((x, i) => { x.dows = [...dows[i]]; });
      redraw();
    };
  });
  $('#re-addday').onclick = () => {
    r.days.push({ id: uid(), name: `${r.days.length + 1}日目`, dows: [], exs: [] });
    rtDraft.open = ''; redraw();
    setTimeout(() => body.querySelector('.rt-day:last-of-type')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  body.querySelectorAll('[data-dname]').forEach((inp) => { inp.oninput = () => { r.days[+inp.dataset.dname].name = inp.value; }; });
  body.querySelectorAll('[data-dmove]').forEach((b) => {
    b.onclick = () => {
      const [di, dlt] = b.dataset.dmove.split(':').map(Number);
      const to = di + dlt;
      if (to < 0 || to >= r.days.length) return;
      [r.days[di], r.days[to]] = [r.days[to], r.days[di]];
      rtDraft.open = ''; redraw();
    };
  });
  body.querySelectorAll('[data-ddel]').forEach((b) => {
    b.onclick = () => {
      const di = +b.dataset.ddel, d = r.days[di];
      if (d.exs.length && !confirm(`「${d.name || 'この日'}」を削除しますか？`)) return;
      r.days.splice(di, 1); rtDraft.open = ''; redraw();
    };
  });
  body.querySelectorAll('[data-dow]').forEach((b) => {
    b.onclick = () => {
      const [di, k] = b.dataset.dow.split(':').map(Number);
      const d = r.days[di];
      d.dows = (d.dows || []).includes(k) ? d.dows.filter((x) => x !== k) : [...(d.dows || []), k].sort();
      // 同じ曜日は1つの日にだけ割り当てる
      if (d.dows.includes(k)) r.days.forEach((o, oi) => { if (oi !== di) o.dows = (o.dows || []).filter((x) => x !== k); });
      redraw();
    };
  });
  body.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { rtDraft.open = rtDraft.open === b.dataset.open ? '' : b.dataset.open; redraw(); }; });
  body.querySelectorAll('[data-exdel]').forEach((b) => {
    b.onclick = () => { const { d, ei } = at(b.dataset.exdel); d.exs.splice(ei, 1); rtDraft.open = ''; redraw(); };
  });
  body.querySelectorAll('[data-exswap]').forEach((b) => {
    b.onclick = () => {
      const { d, e } = at(b.dataset.exswap);
      openStrengthPicker({
        title: `${e.ex} を入れ替え`,
        part: exInfo(e.ex).part,
        inUse: new Set(d.exs.map((x) => x.ex)),
        onPick: (name) => {
          const fresh = newRoutineEx(name);
          // 記録のしかたが同じなら、セット数と目標はそのまま
          const keep = exInfo(name).kind === exInfo(e.ex).kind;
          Object.assign(e, keep ? { ex: name } : { ...fresh, sets: e.sets });
          drawRoutineEditor(true);
        },
        back: () => drawRoutineEditor(true),
      });
    };
  });
  // −／＋
  body.querySelectorAll('[data-stp]').forEach((b) => {
    b.onclick = () => {
      const parts = b.dataset.stp.split(':');
      const { e } = at(`${parts[0]}:${parts[1]}`);
      const field = parts[2], dlt = +parts[3];
      const unit = field !== 'sets' && exInfo(e.ex).kind === 'sec' ? 5 : 1;
      const [lo, hi] = STP_LIMIT[field];
      e[field] = Math.min(hi, Math.max(lo, (e[field] || (field === 'sets' ? 3 : 0)) + dlt * unit));
      // 下限と上限が逆にならないように
      if (field === 'rmin' && e.rmax && e.rmin > e.rmax) e.rmax = e.rmin;
      if (field === 'rmax' && e.rmin && e.rmax < e.rmin) e.rmin = e.rmax;
      redraw();
    };
  });
  // 数字を直接打つ
  body.querySelectorAll('[data-val]').forEach((inp) => {
    inp.onfocus = () => inp.select();
    inp.oninput = () => {
      const parts = inp.dataset.val.split(':');
      const { e } = at(`${parts[0]}:${parts[1]}`);
      const v = num(inp.value);
      const [lo, hi] = STP_LIMIT[parts[2]];
      e[parts[2]] = v > 0 ? Math.min(hi, Math.max(lo, Math.round(v))) : (parts[2] === 'sets' ? 1 : null);
      inp.closest('.rt-ex').querySelector('.rt-extoggle small').textContent = exSummary(e);
    };
  });
  body.querySelectorAll('[data-step]').forEach((b) => {
    b.onclick = () => { const parts = b.dataset.step.split(':'); at(`${parts[0]}:${parts[1]}`).e.step = +parts[2]; redraw(); };
  });
  body.querySelectorAll('[data-list]').forEach((list) => {
    const d = r.days[+list.dataset.list];
    makeSortable(list, '.rt-ex', (from, to) => {
      d.exs.splice(to, 0, d.exs.splice(from, 1)[0]);
      rtDraft.open = ''; redraw();
    });
  });
  body.querySelectorAll('[data-addex]').forEach((b) => {
    b.onclick = () => {
      const d = r.days[+b.dataset.addex];
      openStrengthPicker({
        inUse: new Set(d.exs.map((e) => e.ex)),
        part: d.exs.length ? exInfo(d.exs[d.exs.length - 1].ex).part : null,
        multi: true,
        onPickMany: (names) => { d.exs.push(...names.map(newRoutineEx)); rtDraft.open = ''; drawRoutineEditor(true); },
        back: () => drawRoutineEditor(true),
      });
    };
  });
  const discard = () => {
    const changed = rtDraft.isNew || JSON.stringify(r) !== rtDraft.orig;
    if (changed && !confirm(rtDraft.isNew ? '作るのをやめますか？（保存されません）' : '変更を保存せずに閉じますか？')) return;
    rtDraft = null; closeSheet(); render();
  };
  $('#close').onclick = discard;
  if ($('#re-cancel')) $('#re-cancel').onclick = discard;
  if ($('#re-del')) {
    $('#re-del').onclick = () => {
      if (!confirm(`ルーティン「${r.name}」を削除しますか？（これまでの記録は残ります）`)) return;
      state.routines = state.routines.filter((x) => x.id !== r.id);
      if (state.routineId === r.id) state.routineId = state.routines[0]?.id || null;
      rtDraft = null; save(); closeSheet(); render();
    };
  }
  $('#re-save').onclick = () => {
    if (!r.name.trim()) { toast('名前を入れてください'); return; }
    if (!r.days.length) { toast('日を1つ以上作ってください'); return; }
    for (const x of r.days) {
      if (!x.name.trim()) x.name = '名前なし';
      for (const e of x.exs) {
        if (e.rmin > 0 && e.rmax > 0 && e.rmin > e.rmax) [e.rmin, e.rmax] = [e.rmax, e.rmin];
        if (!(e.rmax > 0)) e.rmax = e.rmin > 0 ? e.rmin : null;
      }
    }
    const exists = (state.routines || []).some((x) => x.id === r.id);
    state.routines = exists ? state.routines.map((x) => (x.id === r.id ? r : x)) : [...(state.routines || []), r];
    if (rtDraft.isNew) state.routineId = r.id;
    const wasNew = rtDraft.isNew;
    rtDraft = null; save(); closeSheet(); render(); toast(wasNew ? 'ルーティンができました' : '保存しました');
  };
}

/* ---------- 筋トレのあと：今日の内容でルーティンを直すか ----------
   種目の追加・外した・入れ替え・順番・セット数の違いを見る（重さと回数は記録から次回に出るので見ない） */
function routineChanges(a) {
  const r = (state.routines || []).find((x) => x.id === a.rid);
  const d = r && r.days.find((x) => x.id === a.rday);
  if (!d) return null;
  const today = a.items.map((it) => ({ ex: it.ex, sets: it.sets.length }));
  const was = d.exs.map((e) => e.ex), now = today.map((t) => t.ex);
  const lines = [];
  const added = now.filter((n) => !was.includes(n)), removed = was.filter((n) => !now.includes(n));
  if (added.length) lines.push(`足した種目：${added.join('・')}`);
  if (removed.length) lines.push(`外した種目：${removed.join('・')}`);
  for (const t of today) {
    const o = d.exs.find((e) => e.ex === t.ex);
    if (o && o.sets !== t.sets) lines.push(`${t.ex}：${o.sets}→${t.sets}セット`);
  }
  // 両方にある種目どうしで、並びが変わったか
  if (now.filter((n) => was.includes(n)).join('|') !== was.filter((n) => now.includes(n)).join('|')) lines.push('種目の順番');
  if (!lines.length) return null;
  return { r, d, today, lines };
}
function openRoutineUpdate(ch) {
  openSheet(`
    <div class="sheet-title"><h3>ルーティンも直しますか？</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    <p class="hint" style="margin-top:0">今日の内容が「${esc(ch.r.name)}」の「${esc(ch.d.name)}」と違います。</p>
    <ul class="rt-changes">${ch.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <div class="hint">直すと、次から今日の種目・順番・セット数で始まります。目標回数などの設定は、残っている種目はそのままです。</div>
    <div class="btnrow"><button class="btn ghost" id="ru-keep">このまま</button><button class="btn primary" id="ru-ok">ルーティンを直す</button></div>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#ru-keep').onclick = closeSheet;
  $('#ru-ok').onclick = () => {
    ch.d.exs = ch.today.map((t) => {
      const o = ch.d.exs.find((e) => e.ex === t.ex);
      return o ? { ...o, sets: t.sets } : { ...newRoutineEx(t.ex), sets: t.sets };
    });
    save(); closeSheet(); render(); toast('ルーティンを直しました');
  };
}
