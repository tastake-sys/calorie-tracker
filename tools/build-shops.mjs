// data/shops/*.json（確認済みのチェーンデータ）を js/shops.js にまとめる
// 使い方: node tools/build-shops.mjs
// raw/ は Gemini が出した未確認データなので含めない。_ で始まるファイルも含めない。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'data', 'shops');
const SKIP_SNACK = /ガム|ACUO|のど飴|キャンディ|キャンデー|タブレット|小梅|ドロップ|ミンティア|フリスク/;
const GENRES = ['牛丼・定食', 'ハンバーガー', 'カフェ', 'うどん・そば', 'ラーメン・中華', 'カレー', 'ファミレス', '焼肉', '寿司', '弁当', 'ピザ', 'ドーナツ・スイーツ', 'コンビニ', 'お菓子'];

const shops = [];
const problems = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_')).sort()) {
  const d = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  if (d.error) { problems.push(`${file}: error ${d.error}`); continue; }
  if (!GENRES.includes(d.genre)) problems.push(`${file}: 不明なジャンル ${d.genre}`);
  const seen = new Set();
  const items = [];
  for (const it of d.items || []) {
    const name = String(it.name || '').trim();
    // お菓子のうち、ガム・飴・タブレットは記録する人が少ないので入れない（2026-12-10 ユーザー判断）
    if (d.genre === 'お菓子' && SKIP_SNACK.test(name)) continue;
    const kcal = Number(it.kcal);
    if (!name || !Number.isFinite(kcal) || kcal < 0 || kcal > 4000) { problems.push(`${file}: 不正な行 ${JSON.stringify(it)}`); continue; }
    if (seen.has(name)) { problems.push(`${file}: 重複 ${name}`); continue; }
    seen.add(name);
    const n = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10);
    const p = n(it.p), f = n(it.f), c = n(it.c);
    // PFCから計算したkcalと大きくずれる行は警告（アルコール・端数は許容）
    if (p != null && f != null && c != null && kcal > 50) {
      const est = p * 4 + f * 9 + c * 4;
      if (Math.abs(est - kcal) / kcal > 0.25) problems.push(`${file}: PFCとkcalが合わない ${name} kcal=${kcal} 計算=${Math.round(est)}`);
    }
    items.push([name, Math.round(kcal), p, f, c]);
  }
  shops.push({ id: file.replace(/\.json$/, ''), chain: d.chain, yomi: d.yomi || '', genre: d.genre, source: d.source, asOf: d.asOf || null, carbNote: d.carbNote || 'carb', verified: d.verified !== false, ...(d.pfcEstimated === true ? { pfcEst: true } : {}), items });
}

shops.sort((a, b) => GENRES.indexOf(a.genre) - GENRES.indexOf(b.genre) || a.chain.localeCompare(b.chain, 'ja'));
const out = `// 自動生成（tools/build-shops.mjs）。直接編集しない。元データは data/shops/*.json\n` +
  `const SHOP_GENRES = ${JSON.stringify(GENRES)};\n` +
  `// items: [名前, kcal, P, F, C]\n` +
  `const SHOPS = [\n${shops.map((s) => '  ' + JSON.stringify(s)).join(',\n')}\n];\n`;
writeFileSync(join(root, 'js', 'shops.js'), out);

const total = shops.reduce((a, s) => a + s.items.length, 0);
console.log(`${shops.length}チェーン / ${total}品 → js/shops.js (${Math.round(out.length / 1024)}KB)`);
for (const s of shops) console.log(`  ${s.genre}\t${s.chain}\t${s.items.length}品`);
if (problems.length) { console.log(`\n確認が必要: ${problems.length}件`); problems.forEach((p) => console.log('  ' + p)); }
