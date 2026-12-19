// 種目の解説データ js/guides.js を作る。手で直さない（data/guides/guides.json を直して、これを実行）
//   node tools/build-guides.mjs
// MoveKit Open Exercise Database（CC BY 4.0）の固定版から、日本語名・別名・説明・筋肉・MET を取り込む。
// 透かし入りのプレビュー動画・画像（previews.movekit.com）は本番に使えないので取り込まない。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = JSON.parse(fs.readFileSync(path.join(root, 'data/guides/guides.json'), 'utf8'));
const base = `https://raw.githubusercontent.com/movekit-dev/exercise-database/${src.movekitVersion}/data`;
const get = async (p) => { const r = await fetch(`${base}/${p}`); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
const [en, ja] = await Promise.all([get('exercises.json'), get('i18n/ja.json')]);
const bySlug = Object.fromEntries(en.exercises.map((e) => [e.slug, e]));

// アプリの種目名（js/data.js の STRENGTH_EXERCISES）
const dataJs = fs.readFileSync(path.join(root, 'js/data.js'), 'utf8');
const appNames = new Set([...dataJs.matchAll(/\['[^']+', '([^']+)', '(?:w|bw|sec)'/g)].map((m) => m[1]));

const out = {};
const errors = [];
for (const [name, g] of Object.entries(src.items)) {
  if (!appNames.has(name)) errors.push(`アプリに無い種目名: ${name}`);
  const e = bySlug[g.slug], j = ja.exercises[g.slug];
  if (!e || !j) { errors.push(`MoveKit に無い: ${name} → ${g.slug}`); continue; }
  const mus = (xs) => (xs || []).map((m) => ja.muscles[m] || m);
  // 別名：たべトレで書いたもの → MoveKit の日本語の別名（英字だけのもの・同じ名前は除く）
  const seen = new Set([name, j.name]);
  const aliases = [...(g.aliases || []), ...(j.aliases || [])].filter((a) => !/^[\x00-\x7F]+$/.test(a) && !seen.has(a) && seen.add(a));
  out[name] = {
    slug: g.slug,
    mk: j.name,
    aliases: aliases.slice(0, 8),
    desc: j.description || '',
    pm: mus(e.primaryMuscles),
    sm: mus(e.secondaryMuscles),
    met: e.met ?? null,
    ...(g.look ? { look: g.look } : {}),
    ...(g.setup ? { setup: g.setup } : {}),
    photo: g.photo || null, // 差し替え用（自前の写真）
    video: g.video || null, // 差し替え用（自前の動画、または購入したパック）
  };
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
const missing = [...appNames].filter((n) => !out[n]);
const body = `// 種目の解説。tools/build-guides.mjs で data/guides/guides.json から生成、手で直さない
// 名前・別名・説明・筋肉・MET の一部は MoveKit Open Exercise Database（${src.movekitVersion}）による。CC BY 4.0
const GUIDE_CREDIT = 'Exercise data by MoveKit (https://movekit.com), licensed under CC BY 4.0.';
const EX_GUIDES = ${JSON.stringify(out)};
`;
fs.writeFileSync(path.join(root, 'js/guides.js'), body);
console.log(`js/guides.js を作りました：${Object.keys(out).length}種目（マシン解説つき ${Object.values(out).filter((x) => x.look).length}）${missing.length ? `／解説なし: ${missing.join('、')}` : ''}`);
