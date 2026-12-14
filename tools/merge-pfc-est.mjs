// 公式がカロリーしか出していないチェーンに、推定したPFCを入れる
//   入力: data/shops/raw/est/<id>.out.tsv（メニュー名 P F C。Geminiの推定）
//   PFCが空の品だけに入れ、4P+9F+4C が公式カロリーになるよう比例で合わせる。カロリーは変えない
//   チェーンに "pfcEstimated": true を付ける（アプリに「PFCは推定」と出る）
//   使い方: node tools/merge-pfc-est.mjs kurasushi sushiro ...  → そのあと node tools/build-shops.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r1 = (x) => Math.round(x * 10) / 10;

for (const id of process.argv.slice(2)) {
  const jsonPath = path.join(root, 'data/shops', `${id}.json`);
  const outPath = path.join(root, 'data/shops/raw/est', `${id}.out.tsv`);
  const d = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const est = new Map();
  for (const line of fs.readFileSync(outPath, 'utf8').split(/\r?\n/)) {
    const [name, p, f, c] = line.split('\t');
    if (name && [p, f, c].every((v) => v !== undefined && !isNaN(parseFloat(v)))) est.set(name.trim(), [p, f, c].map(parseFloat));
  }
  let filled = 0, zero = 0;
  const missing = [];
  for (const it of d.items) {
    if (it.p != null) continue;
    const e = est.get(it.name);
    if (!e) { missing.push(it.name); continue; }
    const sum = 4 * e[0] + 9 * e[1] + 4 * e[2];
    if (sum <= 0 || it.kcal <= 0) { it.p = 0; it.f = 0; it.c = 0; zero++; filled++; continue; }
    const k = it.kcal / sum;
    [it.p, it.f, it.c] = e.map((v) => r1(v * k));
    filled++;
  }
  // 推定が無い品は入れない（P0と出るのを防ぐ）
  d.items = d.items.filter((it) => it.p != null);
  d.pfcEstimated = true;
  fs.writeFileSync(jsonPath, JSON.stringify(d, null, 2) + '\n');
  console.log(`${id}: ${filled}品にPFCを入れた（うち0kcal ${zero}）、推定なしで外した ${missing.length}品${missing.length ? '：' + missing.slice(0, 5).join(' / ') : ''}`);
}
