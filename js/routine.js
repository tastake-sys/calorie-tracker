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
   日はタブで1日ずつ見せる。種目は1行にたたみ、押すとセット数・目標回数・上げ幅が開く */
let rtDraft = null;
function openRoutineEditor(idOrRoutine, isNew = false) {
  const r = typeof idOrRoutine === 'string' ? state.routines.find((x) => x.id === idOrRoutine) : idOrRoutine;
  rtDraft = { orig: isNew ? '' : JSON.stringify(r), r: JSON.parse(JSON.stringify(r)), isNew, day: 0, open: -1 };
  drawRoutineEditor();
}
function exSummary(e) {
  const k = exInfo(e.ex).kind;
  const u = k === 'sec' ? '秒' : '回';
  const reps = e.rmin && e.rmax && e.rmin !== e.rmax ? `${e.rmin}〜${e.rmax}` : (e.rmax || e.rmin || '—');
  return `${e.sets}セット × ${reps}${u}${k !== 'sec' && e.step > 0 ? `・+${e.step}kg` : ''}`;
}
function drawRoutineEditor(keepScroll = false) {
  const bodyTop = keepScroll ? $('#sheet-body')?.scrollTop || 0 : 0;
  const r = rtDraft.r;
  const week = r.mode === 'week';
  rtDraft.day = Math.min(rtDraft.day, Math.max(0, r.days.length - 1));
  const di = rtDraft.day;
  const d = r.days[di];
  openSheet(`
    <div class="sheet-title"><h3>${rtDraft.isNew ? 'ルーティンを作る' : 'ルーティンを編集'}</h3><button class="iconbtn" id="close">${ic('x')}</button></div>
    ${rtDraft.isNew ? '<div class="steps"><span>1 分割を選ぶ</span><span class="on">2 種目を直す</span><span>3 保存</span></div>' : ''}
    <div class="form">
      <div class="row2">
        <div><label>名前</label><input type="text" id="re-name" value="${esc(r.name)}"></div>
        <div><label>回し方</label><div class="seg" id="re-mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button data-m="${k}" class="${r.mode === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
      </div>
    </div>
    <div class="chips daytabs" id="re-days">
      ${r.days.map((x, i) => `<button class="chip ${i === di ? 'active' : ''}" data-day="${i}">${esc(x.name || '名前なし')}<small>${x.exs.length}</small></button>`).join('')}
      <button class="chip add" id="re-addday">＋ 日</button>
    </div>
    ${d ? `
    <div class="rt-day">
      <div class="rt-dayhead">
        <input class="title-input" id="re-dname" value="${esc(d.name)}" placeholder="日の名前">
        ${r.days.length > 1 ? `<button class="iconbtn" id="re-dleft" ${di === 0 ? 'disabled' : ''} aria-label="前へ">←</button><button class="iconbtn" id="re-dright" ${di === r.days.length - 1 ? 'disabled' : ''} aria-label="後ろへ">→</button>` : ''}
        <button class="iconbtn" id="re-ddel" aria-label="この日を削除">${ic('trash')}</button>
      </div>
      ${week ? `<div class="dow">${DOW.map((w, k) => `<button class="chip ${(d.dows || []).includes(k) ? 'active' : ''}" data-dow="${k}">${w}</button>`).join('')}</div>` : ''}
      <div class="rt-exlist">
      ${d.exs.map((e, ei) => {
        const k = exInfo(e.ex).kind;
        const open = rtDraft.open === ei;
        return `<div class="rt-ex ${open ? 'open' : ''}">
          <div class="rt-exname">
            ${d.exs.length > 1 ? '<span class="drag" aria-label="ドラッグで並べ替え">≡</span>' : ''}
            <button class="rt-extoggle" data-open="${ei}"><span>${esc(e.ex)}</span><small>${exSummary(e)}</small></button>
            <button class="swapbtn" data-exswap="${ei}" aria-label="別の種目に入れ替え">${ic('swap')} 入替</button>
            <button class="iconbtn" data-exdel="${ei}" aria-label="種目を外す">${ic('x')}</button>
          </div>
          ${open ? `<div class="rt-exctl">
            <span class="lbl">セット</span>
            <button class="mini" data-sets="${ei}:-1">−</button><b class="setn">${e.sets}</b><button class="mini" data-sets="${ei}:1">＋</button>
            <span class="lbl">目標${k === 'sec' ? '秒' : '回'}</span>
            <input type="number" inputmode="numeric" data-rmin="${ei}" value="${e.rmin ?? ''}">〜<input type="number" inputmode="numeric" data-rmax="${ei}" value="${e.rmax ?? ''}">
            ${k === 'sec' ? '' : `<span class="lbl">上げ幅</span><input type="number" inputmode="decimal" step="0.5" data-step="${ei}" value="${e.step ?? ''}"><span class="lbl" style="margin-left:0">kg</span>`}
          </div>` : ''}
        </div>`;
      }).join('') || '<div class="empty" style="padding:12px 4px">種目がありません</div>'}
      </div>
      <button class="btn add-ex block" id="re-addex">＋ 種目を追加<small>部位・器具から選べます</small></button>
    </div>` : '<div class="empty">「＋ 日」で日を作ってください</div>'}
    <div class="hint">種目名を押すと、セット数・目標回数・重さの上げ幅を変えられます。≡ をつかむと並べ替え、「入替」で別の種目に入れ替えられます。</div>
    <div class="btnrow">
      ${rtDraft.isNew ? '<button class="btn ghost" id="re-cancel">やめる</button>' : '<button class="btn danger" id="re-del">削除</button>'}
      <button class="btn primary" id="re-save">${rtDraft.isNew ? '保存して完成' : '保存'}</button>
    </div>`);
  if (keepScroll) $('#sheet-body').scrollTop = bodyTop;

  const redraw = () => drawRoutineEditor(true);
  const body = $('#sheet-body');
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
  body.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { rtDraft.day = +b.dataset.day; rtDraft.open = -1; redraw(); }; });
  $('#re-addday').onclick = () => {
    r.days.push({ id: uid(), name: `${r.days.length + 1}日目`, dows: [], exs: [] });
    rtDraft.day = r.days.length - 1; rtDraft.open = -1; redraw();
  };
  if (d) {
    $('#re-dname').oninput = (e) => { d.name = e.target.value; const tab = body.querySelector(`[data-day="${di}"]`); if (tab) tab.firstChild.textContent = e.target.value || '名前なし'; };
    const moveDay = (to) => { [r.days[di], r.days[to]] = [r.days[to], r.days[di]]; rtDraft.day = to; redraw(); };
    if ($('#re-dleft')) { $('#re-dleft').onclick = () => di > 0 && moveDay(di - 1); $('#re-dright').onclick = () => di < r.days.length - 1 && moveDay(di + 1); }
    $('#re-ddel').onclick = () => {
      if (d.exs.length && !confirm(`「${d.name || 'この日'}」を削除しますか？`)) return;
      r.days.splice(di, 1); rtDraft.open = -1; redraw();
    };
    body.querySelectorAll('[data-dow]').forEach((b) => {
      b.onclick = () => {
        const k = +b.dataset.dow;
        d.dows = (d.dows || []).includes(k) ? d.dows.filter((x) => x !== k) : [...(d.dows || []), k].sort();
        // 同じ曜日は1つの日にだけ割り当てる
        if (d.dows.includes(k)) r.days.forEach((o, oi) => { if (oi !== di) o.dows = (o.dows || []).filter((x) => x !== k); });
        redraw();
      };
    });
    body.querySelectorAll('[data-open]').forEach((b) => { b.onclick = () => { const i = +b.dataset.open; rtDraft.open = rtDraft.open === i ? -1 : i; redraw(); }; });
    body.querySelectorAll('[data-exdel]').forEach((b) => { b.onclick = () => { d.exs.splice(+b.dataset.exdel, 1); rtDraft.open = -1; redraw(); }; });
    body.querySelectorAll('[data-exswap]').forEach((b) => {
      b.onclick = () => {
        const e = d.exs[+b.dataset.exswap];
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
    body.querySelectorAll('[data-sets]').forEach((b) => {
      b.onclick = () => { const [ei, dlt] = b.dataset.sets.split(':').map(Number); const e = d.exs[ei]; e.sets = Math.min(10, Math.max(1, e.sets + dlt)); redraw(); };
    });
    for (const key of ['rmin', 'rmax', 'step']) {
      body.querySelectorAll(`[data-${key}]`).forEach((inp) => {
        inp.oninput = () => {
          const e = d.exs[+inp.dataset[key]];
          e[key] = num(inp.value);
          inp.closest('.rt-ex').querySelector('.rt-extoggle small').textContent = exSummary(e);
        };
      });
    }
    makeSortable(body, '.rt-ex', (from, to) => {
      d.exs.splice(to, 0, d.exs.splice(from, 1)[0]);
      rtDraft.open = -1; redraw();
    });
    $('#re-addex').onclick = () => {
      openStrengthPicker({
        inUse: new Set(d.exs.map((e) => e.ex)),
        part: d.exs.length ? exInfo(d.exs[d.exs.length - 1].ex).part : null,
        onPick: (name) => { d.exs.push(newRoutineEx(name)); drawRoutineEditor(true); },
        back: () => drawRoutineEditor(true),
      });
    };
  }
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
