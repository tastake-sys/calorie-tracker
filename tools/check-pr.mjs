// 手伝ってくれる人のPRを確かめる（GitHub Actions からも手元からも動く）
// 使い方: node tools/check-pr.mjs [比べる元。既定 origin/main]
// 見ること:
//   - 変えてよいファイルだけを変えているか（data/shops/<id>.json、js/data.js の料理の追加、js/shops.js）
//   - 店データ: 形、ジャンル、重複、4P+9F+4C とkcalの合い、出どころ(URL)を入れていないか
//   - js/data.js: 既存の行を変えず、FOOD_ROWS の最後に足しているだけか（途中に足すと記録がずれる）
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const base = process.argv[2] || 'origin/main';
const sh = (cmd) => execSync(cmd, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const showBase = (path) => { try { return execSync(`git show ${base}:${path}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

const errors = [];
const warns = [];
const err = (m) => errors.push(m);

const GENRES = ['牛丼・定食', 'ハンバーガー', 'カフェ', 'うどん・そば', 'ラーメン・中華', 'カレー', 'ファミレス', '焼肉', '寿司', '弁当', 'ピザ', 'ドーナツ・スイーツ', 'コンビニ', 'お菓子'];
const ALLOWED = [/^data\/shops\/[a-z0-9-]+\.json$/, /^js\/data\.js$/, /^js\/shops\.js$/];

// PFCとkcalの合い。tol は許すずれ（割合）
const pfcOk = (kcal, p, f, c, tol) => kcal <= 50 || Math.abs(p * 4 + f * 9 + c * 4 - kcal) / kcal <= tol;
const num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const hasUrl = (s) => /https?:\/\/|www\.|\.com|\.jp/i.test(String(s));

const changed = sh(`git diff --name-only --diff-filter=ACMRD ${base}...HEAD`).split('\n').filter(Boolean);
if (!changed.length) { console.log('変更なし'); process.exit(0); }
for (const f of changed) {
  if (!ALLOWED.some((re) => re.test(f))) err(`変えてはいけないファイル: ${f}（データ以外はPRに入れないでください）`);
}

// ---- 店データ ----
for (const f of changed.filter((f) => /^data\/shops\/[a-z0-9-]+\.json$/.test(f))) {
  if (!existsSync(f)) { err(`${f}: 店データの削除はできません`); continue; }
  let d;
  try { d = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { err(`${f}: JSONとして読めない（${e.message}）`); continue; }
  const keys = ['chain', 'yomi', 'genre', 'source', 'asOf', 'carbNote', 'pfcEstimated', 'kcalEstimated', 'items'];
  for (const k of Object.keys(d)) if (!keys.includes(k)) err(`${f}: 知らない項目 "${k}"`);
  if (!d.chain) err(`${f}: chain（店名）がない`);
  if (!GENRES.includes(d.genre)) err(`${f}: genre は次のどれか: ${GENRES.join(' / ')}（今: ${d.genre}）`);
  if (!Array.isArray(d.items) || !d.items.length) { err(`${f}: items が空`); continue; }
  // 既存の店を直すときは、新しく足した行・変えた行だけを確かめる
  const old = showBase(f);
  let oldRows = new Set();
  try { oldRows = new Set(JSON.parse(old).items.map((it) => JSON.stringify(it))); } catch {}
  const seen = new Set();
  d.items.forEach((it, i) => {
    if (oldRows.has(JSON.stringify(it))) { seen.add(it.name); return; }
    const at = `${f} の ${i + 1}行目「${it.name}」`;
    for (const k of Object.keys(it)) if (!['name', 'kcal', 'p', 'f', 'c'].includes(k)) err(`${at}: 項目は name kcal p f c だけ（"${k}" は消す。出どころはPRの説明に書く）`);
    if (!it.name || typeof it.name !== 'string') { err(`${at}: name がない`); return; }
    if (hasUrl(it.name)) err(`${at}: 名前にURLが入っている`);
    if (seen.has(it.name)) err(`${at}: 名前が重複`);
    seen.add(it.name);
    if (!num(it.kcal) || it.kcal > 4000) { err(`${at}: kcal がおかしい（${it.kcal}）`); return; }
    if (![it.p, it.f, it.c].every(num)) { err(`${at}: p f c は0以上の数字で全部入れる`); return; }
    if (!pfcOk(it.kcal, it.p, it.f, it.c, 0.25)) err(`${at}: 4P+9F+4C=${Math.round(it.p * 4 + it.f * 9 + it.c * 4)} が kcal=${it.kcal} と合わない（お酒以外は25%以内）`);
  });
  console.log(`${f}: ${d.chain} ${d.items.length}品${old ? '（更新）' : '（新しい店）'}`);
}

// ---- 一般の食品（js/data.js の FOOD_ROWS） ----
if (changed.includes('js/data.js')) {
  const block = /const FOOD_ROWS = \[[\s\S]*?\n\];/;
  const load = (src) => vm.runInNewContext(src + '\n;({ FOOD_ROWS, FOOD_CATEGORIES })', {});
  const headSrc = readFileSync('js/data.js', 'utf8').replace(/\r\n/g, '\n');
  const baseSrc = (showBase('js/data.js') || '').replace(/\r\n/g, '\n');
  if (headSrc.replace(block, '') !== baseSrc.replace(block, '')) err('js/data.js: FOOD_ROWS 以外（運動や活動レベルなど）を変えている');
  let head, old;
  try { head = load(headSrc); old = load(baseSrc); } catch (e) { err(`js/data.js: 読めない（${e.message}）`); }
  if (head && old) {
    const same = old.FOOD_ROWS.every((r, i) => JSON.stringify(r) === JSON.stringify(head.FOOD_ROWS[i]));
    if (!same) err('js/data.js: 今ある食品の行を変えた・消した・途中に足した。新しい行は FOOD_ROWS の最後（ ]; の直前）に足すだけにする');
    const names = new Set(old.FOOD_ROWS.map((r) => r[1]));
    const added = head.FOOD_ROWS.slice(old.FOOD_ROWS.length);
    added.forEach((r) => {
      const at = `js/data.js「${r[1]}」`;
      if (r.length !== 9) { err(`${at}: 9項目 [カテゴリ, 名前, 単位, g, kcal, P, F, C, 読み] にする`); return; }
      const [cat, name, unit, g, kcal, p, f, c, yomi] = r;
      if (!head.FOOD_CATEGORIES.includes(cat)) err(`${at}: カテゴリは ${head.FOOD_CATEGORIES.join(' / ')} のどれか`);
      if (names.has(name)) err(`${at}: 同じ名前がもうある`);
      names.add(name);
      if (!unit) err(`${at}: 単位がない`);
      if (!(g === null || num(g))) err(`${at}: g は数字か null`);
      if (![kcal, p, f, c].every(num)) { err(`${at}: kcal P F C は0以上の数字`); return; }
      if (!pfcOk(kcal, p, f, c, 0.15)) err(`${at}: 4P+9F+4C=${Math.round(p * 4 + f * 9 + c * 4)} が kcal=${kcal} と合わない（15%以内）`);
      if (typeof yomi !== 'string' || /[一-龯]/.test(yomi.replace(/[ァ-ヶー]/g, ''))) warns.push(`${at}: 読みはひらがなにする`);
    });
    console.log(`js/data.js: ${added.length}品を追加`);
  }
}

// ---- js/shops.js は手で直さず、作り直した結果と同じであること ----
if (changed.includes('js/shops.js')) {
  const before = readFileSync('js/shops.js', 'utf8');
  sh('node tools/build-shops.mjs');
  if (readFileSync('js/shops.js', 'utf8') !== before) err('js/shops.js: 手で直さないでください（node tools/build-shops.mjs で作るか、PRから外す）');
}

warns.forEach((w) => console.log('注意: ' + w));
if (errors.length) {
  console.log(`\n直すところ: ${errors.length}件`);
  errors.forEach((e) => console.log('  ✗ ' + e));
  process.exit(1);
}
console.log('\nOK');
