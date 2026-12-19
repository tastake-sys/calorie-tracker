// サーバー（AI 連携）用に、アプリと同じ食品データを1つのファイルにまとめる。
// 元：js/data.js（一般の食品）、js/foods.js（食品成分表）、js/shops.js（お店）
// 出力：server/src/foods.gen.js（手で直さない）
// キーはアプリと同じ（'b'+番号、'g'+食品番号、's:店id:品名'）なので、AI が入れた記録もアプリで同じ食品として扱える。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const ctx = vm.createContext({});
for (const f of ['js/data.js', 'js/foods.js', 'js/shops.js']) {
  // const は vm の外から見えないので、最後に globalThis に出す
  vm.runInContext(readFileSync(root + f, 'utf8'), ctx, { filename: f });
}
vm.runInContext('globalThis.__out = { BUILTIN_FOODS, SHOPS, STRENGTH_EXERCISES };', ctx);
const { BUILTIN_FOODS, SHOPS, STRENGTH_EXERCISES } = ctx.__out;

const rows = BUILTIN_FOODS.map((x) => [x.key, x.name, x.unit, x.g ?? null, x.kcal, x.p, x.f, x.c, x.yomi || '']);

// お店：app.js の shopFoods() と同じ作り方（お菓子は名前の最後の「1袋(55g)」などを単位にする）
const UNIT_RE = /\s*(\d+(?:食分|小袋|個包装|袋|枚|箱|個|本|カップ|容器|包装|包|粒|パック|製品|切れ|杯|皿)(?:\s*[（(][^（()）]*[)）])?|\d+(?:\.\d+)?g)$/;
for (const s of SHOPS) {
  for (const [item, kcal, p, f, c] of s.items) {
    const um = s.genre === 'お菓子' && item.match(UNIT_RE);
    const label = um ? item.slice(0, um.index).trim() : item;
    const gm = um && um[1].match(/([\d.]+)\s*g/);
    rows.push([`s:${s.id}:${item}`, `${s.chain} ${label}`, um ? um[1].replace(/\s+/g, '') : '1食', gm ? Number(gm[1]) : null,
      kcal, p ?? 0, f ?? 0, c ?? 0, s.yomi || '']);
  }
}

const out = `// 自動生成（tools/build-server-foods.mjs）。手で直さない
// [キー, 名前, 単位, 1単位のg, kcal, P, F, C, 読み]
export const FOODS = ${JSON.stringify(rows)};
// 筋トレの種目 [部位, 名前, 記録の仕方(w=重さ×回数 / bw=自重の回数 / sec=秒), 器具]
export const EXERCISES = ${JSON.stringify(STRENGTH_EXERCISES.map((e) => [e.part, e.name, e.kind, e.eq]))};
`;
writeFileSync(root + 'server/src/foods.gen.js', out);
console.log(`食品 ${rows.length} 件・種目 ${STRENGTH_EXERCISES.length} 件 → server/src/foods.gen.js（${Math.round(out.length / 1024)}KB）`);
