// Mac の中で動かしたサーバー（npm run dev）を、最初から最後まで通して試す
//   アプリ役：登録 → 記録を送る → 連携コードを出す
//   AI 役：つなぐ（許可ページで連携コードを入れる）→ 食品を探す → 記録する → まとめを見る → 消す
//   アプリ役：同期して AI の書き込みを受け取る → 受け取ったと返す
// 使い方：node test/e2e.mjs [http://localhost:8787]
import { createHash, randomBytes } from 'node:crypto';

const BASE = process.argv[2] || 'http://localhost:8787';
const ok = (cond, msg) => { if (!cond) { console.error('✗ ' + msg); process.exit(1); } console.log('✓ ' + msg); };
const post = (path, body, token) =>
  fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body ?? {}) })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());

// ---- アプリ役 ----
const reg = await post('/api/register');
ok(reg.status === 200 && reg.body.token, 'アプリの登録（鍵をもらう）');
const token = reg.body.token;
ok((await post('/api/sync', {}, 'wrong')).status === 401, '間違った鍵は断られる');
const myDay = { weight: 75, steps: 8000, foods: [{ id: 'app1', meal: 'breakfast', name: 'ご飯', kcal: 234, p: 3.8, f: 0.5, c: 55.7 }], exercises: [], workouts: [], u: Date.now() };
const s1 = await post('/api/sync', { since: 0, days: { [today]: myDay }, meta: { goals: { date: today, intake: 1934, protein: 120, fat: 54, carb: 243 } } }, token);
ok(s1.status === 200 && Array.isArray(s1.body.ops), 'アプリの記録を送る');
const lc = await post('/api/link-code', {}, token);
ok(/^\d{4}-\d{4}$/.test(lc.body.code), `連携コードを出す（${lc.body.code}）`);

// ---- AI 役：つなぐ ----
const redirect = 'http://localhost:9999/callback';
const cr = await fetch(BASE + '/oauth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'テストAI', redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) }).then((r) => r.json());
ok(cr.client_id, 'AI がつなぐ相手として名乗る');
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const resource = BASE + '/mcp';
const q = new URLSearchParams({ response_type: 'code', client_id: cr.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', scope: 'mcp:read mcp:write', resource });
const g = await fetch(BASE + '/authorize?' + q);
const html = await g.text();
ok(g.status === 200 && html.includes('テストAI') && html.includes('連携コード'), '許可ページが出る（AI の名前と連携コードの欄）');
const handle = html.match(/name="handle" value="([^"]+)"/)[1];
const cookie = (g.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
const form = (code) => fetch(BASE + '/authorize?' + q, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie }, body: new URLSearchParams({ handle, code, decision: 'approve' }) });
const bad = await form('0000-0000');
ok(bad.status === 400, '違う連携コードは断られる');
const good = await form(lc.body.code);
const loc = good.headers.get('location') || '';
ok(good.status === 302 && loc.startsWith(redirect) && loc.includes('code='), '正しい連携コードで許可される');
const authCode = new URL(loc).searchParams.get('code');
const tk = await fetch(BASE + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: authCode, redirect_uri: redirect, client_id: cr.client_id, code_verifier: verifier, resource }) }).then((r) => r.json());
ok(tk.access_token, 'AI が鍵（アクセストークン）をもらう');
ok((await post('/api/link-code', {}, token)).body.code !== lc.body.code, '使った連携コードは二度と使えない（新しいコードが出る）');

// ---- AI 役：道具を使う ----
let rpcId = 0;
async function call(name, args) {
  const r = await fetch(BASE + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + tk.access_token, 'MCP-Protocol-Version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
  });
  const t = await r.text();
  const line = t.includes('data:') ? t.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop() : t;
  const j = JSON.parse(line);
  if (j.error) throw new Error(JSON.stringify(j.error));
  return j.result.content.map((c) => c.text).join('\n');
}
const noAuth = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
ok(noAuth.status === 401, '鍵なしで AI の入口に来たら断られる');
const found = await call('search_foods', { query: 'すき家 牛丼 並', limit: 3 });
console.log('   ' + found.split('\n')[0]);
const key = JSON.parse(found.match(/key=("[^"]*")/)?.[1] ?? 'null');
ok(key && key.startsWith('s:sukiya'), '食品を探す（すき家 牛丼）');
const logged = await call('log_food', { meal: 'lunch', key });
console.log('   ' + logged);
ok(logged.includes('記録しました'), '食事を記録する');
const manual = await call('log_food', { meal: 'snack', name: '手作りクッキー', kcal: 120, protein: 1, fat: 6, carb: 15 });
ok(manual.includes('手作りクッキー'), '見つからない食品を名前とカロリーで記録する');
const summary = await call('get_day', {});
console.log(summary.split('\n').map((l) => '   ' + l).join('\n'));
ok(summary.includes('ご飯') && summary.includes('すき家') && summary.includes('目標 1934'), 'まとめに、アプリの記録と AI の記録と目標が出る');
// 筋トレ
const exList = await call('list_exercises', { part: '胸' });
ok(exList.includes('ベンチプレス'), '筋トレの種目一覧（胸）');
const st = await call('log_strength', { exercises: [{ name: 'ベンチプレス', sets: [{ weight: 60, reps: 10 }, { weight: 60, reps: 8 }] }, { name: '腕立て', sets: [{ reps: 20 }] }] });
console.log(st.split('\n').map((l) => '   ' + l).join('\n'));
ok(st.includes('記録しました') && st.includes('腕立て伏せ') && st.includes('60kg×10'), '筋トレを記録する（「腕立て」→「腕立て伏せ」に合わせる）');
const sum2 = await call('get_day', {});
ok(sum2.includes('ベンチプレス 60kg×10・60kg×8') && sum2.includes('消費はアプリで計算'), 'まとめに筋トレが出る');
const menu = await call('set_workout_menu', { title: '胸の日', exercises: [{ name: 'ベンチプレス', sets: 3, reps: 8, reps_max: 10, weight: 60 }, { name: 'ダンベルフライ', sets: 3, reps: 12 }] });
console.log(menu.split('\n').map((l) => '   ' + l).join('\n'));
ok(menu.includes('用意しました') && menu.includes('3セット×8〜10回 60kg'), '筋トレメニューを用意する');
ok((await call('get_day', {})).includes('筋トレメニュー（まだ始めていない）「胸の日」'), 'まとめにメニューが出る');
const rq1 = await call('request_addition', { kind: 'food', name: 'ローソン 悪魔のおにぎり', shop: 'ローソン', kcal: 230 });
const rq2 = await call('request_addition', { kind: 'food', name: 'ローソン 悪魔のおにぎり', shop: 'ローソン' });
ok(rq1.includes('お願いしました') && rq2.includes('お願い済み'), '追加のお願い（同じものは重ねない）');
const st2 = await call('log_strength', { exercises: [{ name: 'スレッドプッシュ', sets: [{ weight: 40, reps: 20 }] }] });
ok(st2.includes('追加のお願いにも残しました'), '一覧に無い種目はお願いに残る');
const cookieId = summary.match(/手作りクッキー[^\[]*\[id=([^\]]+)\]/)[1];
ok((await call('delete_food', { id: cookieId })).includes('消しました'), '記録を消す');

// ---- アプリ役：AI の書き込みを受け取る ----
const s2 = await post('/api/sync', { since: s1.body.now }, token);
const adds = s2.body.ops.filter((o) => o.op === 'add');
const wos = s2.body.ops.filter((o) => o.op === 'add_workout');
const plans = s2.body.ops.filter((o) => o.op === 'set_plan');
ok(plans.length === 1 && plans[0].data.items[0].rmax === 10, 'アプリがメニューを受け取る');
ok(wos.length === 2 && wos[0].data.items[1].ex === '腕立て伏せ', 'アプリが AI の筋トレを受け取る');
const dels = s2.body.ops.filter((o) => o.op === 'delete');
ok(adds.length === 2 && dels.length === 1, `アプリが AI の書き込みを受け取る（追加${adds.length}・削除${dels.length}）`);
const s3 = await post('/api/sync', { since: s2.body.now, ack: s2.body.ops.map((o) => o.id) }, token);
ok(s3.body.ops.length === 0, '受け取ったと返すと、サーバーから消える');
console.log('\nすべて通りました');
