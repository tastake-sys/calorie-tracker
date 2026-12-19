// 追加のお願い（AI が一覧に見つけられなかった食品・種目）を見る・印を付ける
//   npm run requests                 … 未対応のお願いの一覧
//   npm run requests -- all          … 済み・見送りも含めて全部
//   npm run requests -- done <id>... … 足し終わった印を付ける
//   npm run requests -- skip <id>... … 足さないことにした印を付ける
//   末尾に --local を付けると、Mac の中の試しのサーバーを見る
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const where = args.includes('--local') ? '--local' : '--remote';
const rest = args.filter((a) => a !== '--local');
const [cmd = 'open', ...ids] = rest;

function sql(command) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'tabetore', where, '--json', '--command', command], {
    encoding: 'utf8',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

if (cmd === 'done' || cmd === 'skip') {
  if (!ids.length) { console.error('印を付けるお願いの id を書いてください'); process.exit(1); }
  sql(`UPDATE requests SET status = ${q(cmd)} WHERE id IN (${ids.map(q).join(',')})`);
  console.log(`${ids.length} 件に「${cmd === 'done' ? '済み' : '見送り'}」の印を付けました`);
  process.exit(0);
}

const rows = sql(`SELECT id, kind, name, shop, detail, kcal, p, f, c, source, status, datetime(created/1000,'unixepoch','+9 hours') AS t,
  (SELECT COUNT(*) FROM requests r2 WHERE r2.kind = requests.kind AND r2.name = requests.name) AS n
  FROM requests ${cmd === 'all' ? '' : "WHERE status = 'open'"} ORDER BY kind, created`);
if (!rows.length) { console.log('未対応のお願いはありません'); process.exit(0); }
const SRC = { log_food: '自由記述で記録', log_strength: '筋トレの記録', set_workout_menu: 'メニュー', request: '追加の依頼' };
const ST = { open: '', done: '［済み］', skip: '［見送り］' };
for (const kind of ['food', 'exercise']) {
  const list = rows.filter((r) => r.kind === kind);
  if (!list.length) continue;
  console.log(`\n■ ${kind === 'food' ? '食品・メニュー' : '筋トレの種目'}（${list.length}件）`);
  for (const r of list) {
    const nut = r.kcal != null ? ` ${r.kcal}kcal${r.p != null ? ` P${r.p} F${r.f ?? '-'} C${r.c ?? '-'}` : ''}` : '';
    console.log(`- ${ST[r.status]}${r.shop && !r.name.startsWith(r.shop) ? `${r.shop} ` : ''}${r.name}${nut}${r.detail ? `（${r.detail}）` : ''}`);
    console.log(`    ${r.t}・${SRC[r.source] || r.source}${r.n > 1 ? `・同じお願い${r.n}件` : ''}・id=${r.id}`);
  }
}
