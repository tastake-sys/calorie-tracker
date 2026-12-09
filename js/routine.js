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
    <div class="sheet-title"><h3>ルーティン</h3><button class="iconbtn" id="close">✕</button></div>
    ${rs.map((r) => `<div class="result" data-rid="${r.id}"><div><div class="name">${esc(r.name)}${cur && cur.id === r.id ? '<span class="tag">使用中</span>' : ''}</div>
      <div class="sub">${MODE_LABEL[r.mode]}・${r.days.map((d) => esc(d.name)).join('／')}</div></div><div class="kcal">›</div></div>`).join('')}
    <button class="btn primary block" id="rt-new" style="margin-top:14px">新しく作る</button>`, { short: true });
  $('#close').onclick = closeSheet;
  $('#rt-new').onclick = openNewRoutine;
  document.querySelectorAll('[data-rid]').forEach((el) => {
    el.onclick = () => { state.routineId = el.dataset.rid; save(); closeSheet(); render(); toast('切り替えました'); };
  });
}

/* ---------- 新しく作る ---------- */
function openNewRoutine() {
  const f = { split: 'ppl', mode: 'order' };
  openSheet(`
    <div class="sheet-title"><h3>ルーティンを作る</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="form">
      <div><label>分割の仕方</label><div id="nr-split"></div></div>
      <div><label>回し方</label><div class="seg" id="nr-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button data-m="${k}">${l}</button>`).join('')}</div>
        <div class="hint" id="nr-modehint"></div></div>
    </div>
    <button class="btn primary block" id="nr-ok" style="margin-top:14px">作る</button>`);
  const draw = () => {
    $('#nr-split').innerHTML = Object.entries(SPLITS).map(([k, s]) => `<div class="result opt ${f.split === k ? 'on' : ''}" data-split="${k}">
      <div><div class="name">${s.label}</div><div class="sub">${s.desc}</div></div><div class="kcal">${f.split === k ? '✓' : ''}</div></div>`).join('');
    $('#nr-split').querySelectorAll('[data-split]').forEach((el) => { el.onclick = () => { f.split = el.dataset.split; draw(); }; });
    $('#nr-mode').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.m === f.mode));
    $('#nr-modehint').textContent = f.mode === 'order'
      ? '前回やった日の次の日を「次」として出します。休んでもずれません。'
      : '日ごとに曜日を決めて、今日の曜日の日を出します。曜日は次の画面で決めます。';
  };
  $('#nr-mode').querySelectorAll('button').forEach((b) => { b.onclick = () => { f.mode = b.dataset.m; draw(); }; });
  $('#close').onclick = closeSheet;
  $('#nr-ok').onclick = () => {
    const r = makeRoutine(f.split, f.mode);
    state.routines = [...(state.routines || []), r];
    state.routineId = r.id;
    save();
    openRoutineEditor(r.id, true);
  };
  draw();
}

/* ---------- 編集 ---------- */
let rtDraft = null;
function openRoutineEditor(id, isNew = false) {
  const r = state.routines.find((x) => x.id === id);
  rtDraft = { orig: JSON.stringify(r), r: JSON.parse(JSON.stringify(r)), isNew };
  drawRoutineEditor();
}
function drawRoutineEditor(keepScroll = false) {
  const scroller = $('#sheet');
  const top = keepScroll ? scroller.scrollTop : 0;
  const bodyTop = keepScroll ? $('#sheet-body').scrollTop : 0;
  const r = rtDraft.r;
  const week = r.mode === 'week';
  openSheet(`
    <div class="sheet-title"><h3>${rtDraft.isNew ? 'ルーティンを作る' : 'ルーティンを編集'}</h3><button class="iconbtn" id="close">✕</button></div>
    <div class="form">
      <div><label>名前</label><input type="text" id="re-name" value="${esc(r.name)}"></div>
      <div><label>回し方</label><div class="seg" id="re-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button data-m="${k}" class="${r.mode === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
    </div>
    ${r.days.map((d, di) => `
      <div class="rt-day">
        <div class="rt-dayhead">
          <input class="title-input" data-dname="${di}" value="${esc(d.name)}" placeholder="日の名前">
          ${di > 0 ? `<button class="iconbtn" data-dup="${di}" aria-label="上へ">↑</button>` : ''}
          <button class="iconbtn" data-ddel="${di}" aria-label="この日を削除">✕</button>
        </div>
        ${week ? `<div class="dow">${DOW.map((w, k) => `<button class="chip ${(d.dows || []).includes(k) ? 'active' : ''}" data-dow="${di}:${k}">${w}</button>`).join('')}</div>` : ''}
        ${d.exs.map((e, ei) => {
          const k = exInfo(e.ex).kind;
          return `<div class="rt-ex">
            <div class="rt-exname"><span>${esc(e.ex)}</span><span>
              ${ei > 0 ? `<button class="iconbtn" data-exup="${di}:${ei}" aria-label="上へ">↑</button>` : ''}
              <button class="iconbtn" data-exdel="${di}:${ei}" aria-label="種目を外す">✕</button></span></div>
            <div class="rt-exctl">
              <span class="lbl">セット</span>
              <button class="mini" data-sets="${di}:${ei}:-1">−</button><b class="setn">${e.sets}</b><button class="mini" data-sets="${di}:${ei}:1">＋</button>
              <span class="lbl">目標${k === 'sec' ? '秒' : '回'}</span>
              <input type="number" inputmode="numeric" data-rmin="${di}:${ei}" value="${e.rmin ?? ''}">〜<input type="number" inputmode="numeric" data-rmax="${di}:${ei}" value="${e.rmax ?? ''}">
              ${k === 'sec' ? '' : `<span class="lbl">上げ幅</span><input type="number" inputmode="decimal" step="0.5" data-step="${di}:${ei}" value="${e.step ?? ''}"><span class="lbl" style="margin-left:0">kg</span>`}
            </div>
          </div>`;
        }).join('')}
        <button class="linkbtn" data-addex="${di}">＋ 種目を追加</button>
      </div>`).join('')}
    <button class="btn ghost block" id="re-addday" style="margin-top:14px">＋ 日を追加</button>
    <div class="hint">セット数は始めたあとでも、その日だけ増やしたり減らしたりできます。重さの上げ幅は、前回すべてのセットで目標の上限までできたときの提案に使います。</div>
    <div class="btnrow">
      <button class="btn danger" id="re-del">削除</button>
      <button class="btn primary" id="re-save">保存</button>
    </div>`);
  if (keepScroll) { scroller.scrollTop = top; $('#sheet-body').scrollTop = bodyTop; }

  const p = (s) => s.split(':').map(Number);
  const redraw = () => drawRoutineEditor(true);
  const body = $('#sheet-body');
  $('#re-name').oninput = (e) => { r.name = e.target.value; };
  $('#re-mode').querySelectorAll('button').forEach((b) => { b.onclick = () => { r.mode = b.dataset.m; redraw(); }; });
  body.querySelectorAll('[data-dname]').forEach((inp) => { inp.oninput = () => { r.days[+inp.dataset.dname].name = inp.value; }; });
  body.querySelectorAll('[data-dup]').forEach((b) => { b.onclick = () => { const i = +b.dataset.dup; [r.days[i - 1], r.days[i]] = [r.days[i], r.days[i - 1]]; redraw(); }; });
  body.querySelectorAll('[data-ddel]').forEach((b) => {
    b.onclick = () => {
      const d = r.days[+b.dataset.ddel];
      if (d.exs.length && !confirm(`「${d.name || 'この日'}」を削除しますか？`)) return;
      r.days.splice(+b.dataset.ddel, 1); redraw();
    };
  });
  body.querySelectorAll('[data-dow]').forEach((b) => {
    b.onclick = () => {
      const [di, k] = p(b.dataset.dow);
      const d = r.days[di];
      d.dows = (d.dows || []).includes(k) ? d.dows.filter((x) => x !== k) : [...(d.dows || []), k].sort();
      // 同じ曜日は1つの日にだけ割り当てる
      if (d.dows.includes(k)) r.days.forEach((o, oi) => { if (oi !== di) o.dows = (o.dows || []).filter((x) => x !== k); });
      redraw();
    };
  });
  body.querySelectorAll('[data-exup]').forEach((b) => { b.onclick = () => { const [di, ei] = p(b.dataset.exup); const x = r.days[di].exs; [x[ei - 1], x[ei]] = [x[ei], x[ei - 1]]; redraw(); }; });
  body.querySelectorAll('[data-exdel]').forEach((b) => { b.onclick = () => { const [di, ei] = p(b.dataset.exdel); r.days[di].exs.splice(ei, 1); redraw(); }; });
  body.querySelectorAll('[data-sets]').forEach((b) => {
    b.onclick = () => { const [di, ei, dlt] = p(b.dataset.sets); const e = r.days[di].exs[ei]; e.sets = Math.min(10, Math.max(1, e.sets + dlt)); redraw(); };
  });
  for (const key of ['rmin', 'rmax', 'step']) {
    body.querySelectorAll(`[data-${key}]`).forEach((inp) => { inp.oninput = () => { const [di, ei] = p(inp.dataset[key]); r.days[di].exs[ei][key] = num(inp.value); }; });
  }
  body.querySelectorAll('[data-addex]').forEach((b) => {
    b.onclick = () => {
      const d = r.days[+b.dataset.addex];
      openStrengthPicker({
        inUse: new Set(d.exs.map((e) => e.ex)),
        onPick: (name) => { d.exs.push(newRoutineEx(name)); drawRoutineEditor(); },
        back: () => drawRoutineEditor(),
      });
    };
  });
  $('#re-addday').onclick = () => { r.days.push({ id: uid(), name: `${r.days.length + 1}日目`, dows: [], exs: [] }); redraw(); };
  $('#close').onclick = () => {
    if (JSON.stringify(r) !== rtDraft.orig && !confirm('変更を保存せずに閉じますか？')) return;
    rtDraft = null; closeSheet(); render();
  };
  $('#re-del').onclick = () => {
    if (!confirm(`ルーティン「${r.name}」を削除しますか？（これまでの記録は残ります）`)) return;
    state.routines = state.routines.filter((x) => x.id !== r.id);
    if (state.routineId === r.id) state.routineId = state.routines[0]?.id || null;
    rtDraft = null; save(); closeSheet(); render();
  };
  $('#re-save').onclick = () => {
    if (!r.name.trim()) { toast('名前を入れてください'); return; }
    if (!r.days.length) { toast('日を1つ以上作ってください'); return; }
    for (const d of r.days) {
      if (!d.name.trim()) d.name = '名前なし';
      for (const e of d.exs) {
        if (e.rmin > 0 && e.rmax > 0 && e.rmin > e.rmax) [e.rmin, e.rmax] = [e.rmax, e.rmin];
        if (!(e.rmax > 0)) e.rmax = e.rmin > 0 ? e.rmin : null;
      }
    }
    state.routines = state.routines.map((x) => (x.id === r.id ? r : x));
    rtDraft = null; save(); closeSheet(); render(); toast('保存しました');
  };
}
