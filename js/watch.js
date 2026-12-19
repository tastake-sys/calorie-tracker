/* ---------- Apple Watch とのやりとり ----------
   iPhone → ウォッチ：次にやるメニュー（AI のメニュー、なければルーティンの次の日）。前回の重さ・回数を入れて送る
   ウォッチ → iPhone：終わった筋トレの記録。アプリを開いたとき・届いたときに記録へ入れる
   ネイティブ側は ios/App/App/WatchBridge.swift（TabetoreWatch） */
var WATCH = window.Capacitor?.isNativePlatform?.() ? (window.Capacitor.Plugins?.TabetoreWatch || null) : null;
let watchTimer = null;
let watchSent = '';

function watchPlanPayload() {
  const date = todayStr();
  const d = state.days[date];
  let src = null;
  if (d?.plan?.items?.length) {
    src = { source: 'plan', id: d.plan.id, title: d.plan.title || '筋トレ', items: d.plan.items };
  } else {
    const r = curRoutine();
    const rd = r && nextRoutineDay(r, date);
    if (rd && rd.exs.length) src = { source: 'routine', id: rd.id, title: rd.name, rid: r.id, rday: rd.id, items: rd.exs };
  }
  if (!src) return { v: 1, date, none: true };
  const items = src.items.map((it) => {
    const info = exInfo(it.ex);
    const prev = exHistory(it.ex, '9999')[0];
    const ps = prev?.sets || [];
    const n = Math.max(1, it.sets || ps.length || 3);
    const target = it.rmax || it.rmin || null;
    return {
      ex: it.ex, kind: info.kind, eq: info.eq || 'その他', rmin: it.rmin || null, rmax: it.rmax || null,
      step: info.kind === 'w' ? weightStep(it.ex) : 2.5,
      sets: Array.from({ length: n }, (_, j) => {
        const p = ps[j] || ps[ps.length - 1];
        const w = info.kind === 'w' ? (it.w ?? p?.w ?? startWeight(it.ex) ?? 0) : (p?.w ?? 0);
        const r = p?.r || target || (info.kind === 'sec' ? 30 : 10);
        return { w: Number(w) || 0, r: Math.round(r) };
      }),
    };
  });
  return { v: 1, date, rest: restSec(), ...src, items };
}

// 保存のたびに呼ばれる。中身が変わったときだけ送る
function scheduleWatch() {
  if (!WATCH) return;
  clearTimeout(watchTimer);
  watchTimer = setTimeout(pushWatchPlan, 1500);
}
async function pushWatchPlan() {
  if (!WATCH) return;
  const json = JSON.stringify(watchPlanPayload());
  if (json === watchSent) return;
  try { await WATCH.setPlan({ json }); watchSent = json; } catch (e) { console.warn('watch setPlan', e); }
}

// ウォッチから届いた記録を入れる
async function pullWatch() {
  if (!WATCH) return;
  let items;
  try { items = (await WATCH.inbox()).items || []; } catch (e) { console.warn('watch inbox', e); return; }
  if (!items.length) return;
  const done = [];
  let added = 0;
  for (const raw of items) {
    let w;
    try { w = JSON.parse(raw.json); } catch (e) { done.push(raw.id); continue; }
    done.push(raw.id);
    if (Object.values(state.days).some((d) => (d.workouts || []).some((x) => x.id === w.id))) continue; // もう入っている
    const exs = (w.items || []).map((it) => ({ ex: it.ex, sets: (it.sets || []).filter((s) => s.r > 0).map((s) => ({ w: s.w || 0, r: s.r })) })).filter((it) => it.sets.length);
    if (!exs.length) continue;
    const date = w.date || todayStr();
    const min = Math.max(1, Math.round(w.min || 1));
    const hr = w.hr >= 40 ? Math.round(w.hr) : null;
    const calc = strengthKcal({ min, intensity: 'normal', hr }, date);
    const kcal = w.kcal > 0 ? w.kcal : calc.kcal;
    const rec = {
      type: 'strength', id: w.id, title: (w.title || '').trim(), min, intensity: 'normal', hr, items: exs,
      kcal: r0(kcal), method: w.kcal > 0 ? 'Apple Watch の計測（アクティブカロリー）' : calc.method, by: 'watch',
    };
    if (w.rid) { rec.rid = w.rid; rec.rday = w.rday; }
    const d = day(date, true);
    d.workouts = [...(d.workouts || []), rec];
    // AI のメニューでやったなら、メニューのカードは消す
    if (w.source === 'plan' && d.plan && d.plan.id === w.planId) delete d.plan;
    added++;
  }
  if (added) { save(); render(); haptic('success'); toast(`ウォッチの筋トレを${added > 1 ? ` ${added}件` : ''}記録しました`); }
  try { await WATCH.ack({ ids: done }); } catch (e) { console.warn('watch ack', e); }
}

if (WATCH) {
  WATCH.addListener('received', () => pullWatch());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { pullWatch(); scheduleWatch(); } });
  setTimeout(() => { pullWatch(); scheduleWatch(); }, 1200);
}
