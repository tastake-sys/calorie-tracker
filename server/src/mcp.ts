// AI（Claude など）が使う道具。食品を探す／食事を記録する／1日のまとめ／記録を消す
import { McpServer } from '@modelcontextprotocol/server';
import { getMcpAuthContext } from 'agents/mcp/server';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { FOODS } from './foods.gen.js';
import { addOp, currentDay, getMeta } from './store';
import { type Env, type FoodEntry, MEALS, isDate, r0, r1, todayJst, uid } from './util';

const E = env as unknown as Env;

/* ---------- 食品の検索（アプリの検索と同じ考え方：カタカナ→ひらがな、よく使う漢字は読みに直す） ---------- */
type Row = [string, string, string, number | null, number, number, number, number, string];
const KANA_OF: [string, string][] = [['唐揚げ', 'からあげ'], ['唐揚', 'からあげ'], ['生姜焼', 'しょうがやき'], ['天ぷら', 'てんぷら'], ['親子', 'おやこ'], ['定食', 'ていしょく'], ['餃子', 'ぎょうざ'], ['炒飯', 'ちゃーはん'], ['釜玉', 'かまたま'], ['海老', 'えび'], ['鮭', 'さけ'], ['鮪', 'まぐろ'], ['焼き', 'やき'], ['焼', 'やき'], ['揚げ', 'あげ'], ['玉子', 'たまご'], ['丼', 'どん'], ['鶏', 'とり'], ['鳥', 'とり'], ['肉', 'にく'], ['豚', 'ぶた'], ['牛', 'ぎゅう'], ['卵', 'たまご']];
function norm(s: string): string {
  let t = String(s)
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[\s　]/g, '');
  for (const [k, v] of KANA_OF) t = t.split(k).join(v);
  return t;
}
let index: [Row, string][] | null = null;
function search(q: string, limit: number): Row[] {
  index ??= (FOODS as Row[]).map((r) => [r, norm(r[1] + ' ' + r[8])]);
  const toks = q.split(/[\s　]+/).map(norm).filter(Boolean);
  if (!toks.length) return [];
  const hits = index.filter(([, h]) => toks.every((t) => h.includes(t))).map(([r]) => r);
  // 名前が短いほど・名前の先頭で当たるほど上に（「牛丼」で「牛丼 並盛」が先に出るように）
  const q0 = toks[0];
  hits.sort((a, b) => {
    const sa = (norm(a[1]).startsWith(q0) ? 0 : 1) * 1000 + a[1].length;
    const sb = (norm(b[1]).startsWith(q0) ? 0 : 1) * 1000 + b[1].length;
    return sa - sb;
  });
  return hits.slice(0, limit);
}
const byKey = (key: string) => (FOODS as Row[]).find((r) => r[0] === key);

/* ---------- 小さな道具 ---------- */
function userId(): string {
  const id = getMcpAuthContext()?.props?.userId;
  if (!id) throw new Error('たべトレとの連携が確かめられません。つなぎ直してください。');
  return String(id);
}
const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const mealSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']).describe('breakfast=朝食, lunch=昼食, dinner=夕食, snack=間食');
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD（日本時間）。省略すると今日');

export function createServer() {
  const server = new McpServer({ name: 'tabetore', version: '0.1.0' });

  server.registerTool(
    'search_foods',
    {
      title: '食品を探す',
      description:
        'たべトレの食品データ（一般の料理・食品成分表・チェーン店のメニュー約8千品）から探す。記録する前に必ずこれで探し、見つかった key を log_food に渡す。お店のものは「すき家 牛丼」のように店名を入れると当たりやすい。数値はすべて目安（推定）。',
      inputSchema: { query: z.string().min(1).describe('食品名。スペースで区切ると全部を含むものを探す'), limit: z.number().int().min(1).max(30).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit }) => {
      const rows = search(query, limit ?? 10);
      if (!rows.length) return text(`「${query}」は見つかりませんでした。言い方を変えるか、見つからなければ log_food に名前とカロリーを直接渡して記録できます。`);
      return text(
        rows.map((r) => `key=${JSON.stringify(r[0])} | ${r[1]}（${r[2]}${r[3] ? `・${r[3]}g` : ''}）${r[4]}kcal P${r[5]} F${r[6]} C${r[7]}`).join('\n'),
      );
    },
  );

  server.registerTool(
    'log_food',
    {
      title: '食事を記録する',
      description:
        '食事をたべトレに記録する。記録する前に、何を・どの食事に・どれだけ入れるかを利用者に見せて確認を取ること。search_foods の key を渡すのが基本。見つからない食品だけ name と kcal（分かれば protein/fat/carb）を渡す。アプリを開くと記録に入る。',
      inputSchema: {
        meal: mealSchema,
        date: dateSchema,
        key: z.string().optional().describe('search_foods で得た key'),
        qty: z.number().positive().max(20).optional().describe('量（単位の何倍か）。省略すると1'),
        name: z.string().max(80).optional().describe('key が無いときの食品名'),
        kcal: z.number().min(0).max(5000).optional().describe('key が無いときの1単位あたりのカロリー'),
        protein: z.number().min(0).max(500).optional(),
        fat: z.number().min(0).max(500).optional(),
        carb: z.number().min(0).max(1000).optional(),
        unit: z.string().max(30).optional().describe('key が無いときの単位（例：1食、1個）'),
      },
    },
    async (a) => {
      const uidv = userId();
      const date = a.date && isDate(a.date) ? a.date : todayJst();
      const qty = a.qty ?? 1;
      let entry: FoodEntry;
      if (a.key) {
        const r = byKey(a.key);
        if (!r) return text(`key「${a.key}」の食品がありません。search_foods で探し直してください。`);
        const base = { kcal: r[4], p: r[5], f: r[6], c: r[7] };
        entry = {
          id: uid(), meal: a.meal, name: r[1], unit: r[2], g: r[3], base, mode: 'qty', qty, grams: r[3] ? r[3] * qty : 100,
          kcal: r0(base.kcal * qty), p: r1(base.p * qty), f: r1(base.f * qty), c: r1(base.c * qty), key: r[0], by: 'ai',
        };
      } else {
        if (!a.name || a.kcal == null) return text('key が無いときは name と kcal が必要です。');
        const base = { kcal: a.kcal, p: a.protein ?? 0, f: a.fat ?? 0, c: a.carb ?? 0 };
        entry = {
          id: uid(), meal: a.meal, name: a.name, unit: a.unit || '1食', g: null, base, mode: 'qty', qty, grams: 100,
          kcal: r0(base.kcal * qty), p: r1(base.p * qty), f: r1(base.f * qty), c: r1(base.c * qty), by: 'ai',
        };
      }
      await addOp(E, uidv, date, 'add', entry, entry.id);
      return text(
        `記録しました：${date} ${MEALS[a.meal]}「${entry.name}」${qty !== 1 ? `×${qty} ` : ''}${entry.kcal}kcal（P${entry.p} F${entry.f} C${entry.c}）。id=${entry.id}。たべトレを開くと記録に入ります。`,
      );
    },
  );

  server.registerTool(
    'get_day',
    {
      title: '1日のまとめ',
      description: 'その日に食べたもの（食事ごと）、摂取カロリーとPFC、目標、運動の消費、体重、歩数を返す。食べた物の id は delete_food に使う。',
      inputSchema: { date: dateSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ date: d }) => {
      const uidv = userId();
      const date = d && isDate(d) ? d : todayJst();
      const { day, pending } = await currentDay(E, uidv, date);
      const meta = await getMeta(E, uidv);
      const sum = (k: 'kcal' | 'p' | 'f' | 'c') => day.foods.reduce((t, f) => t + (Number(f[k]) || 0), 0);
      const lines = [`${date} のまとめ`];
      lines.push(`摂取 ${r0(sum('kcal'))}kcal（P${r1(sum('p'))} F${r1(sum('f'))} C${r1(sum('c'))}）`);
      const g = meta.goals;
      if (g && g.date === date) lines.push(`目標 ${g.intake}kcal（P${g.protein} F${g.fat} C${g.carb}）`);
      else if (g) lines.push(`目標（${g.date} 時点）${g.intake}kcal`);
      for (const [k, label] of Object.entries(MEALS)) {
        const fs = day.foods.filter((f) => f.meal === k);
        lines.push(`■${label}：${fs.length ? fs.map((f) => `${f.name}${f.qty && f.qty !== 1 ? `×${f.qty}` : ''} ${f.kcal}kcal [id=${f.id}]`).join('、') : 'なし'}`);
      }
      const ex = [...(day.exercises || []), ...(day.workouts || [])].reduce((t, w) => t + (Number(w.kcal) || 0), 0);
      lines.push(`運動の消費 ${r0(ex)}kcal・歩数 ${day.steps ?? '記録なし'}・体重 ${day.weight ?? '記録なし'}`);
      if (pending) lines.push(`（AI から入れた ${pending} 件は、まだアプリに届いていません。アプリを開くと入ります）`);
      return text(lines.join('\n'));
    },
  );

  server.registerTool(
    'delete_food',
    {
      title: '食事の記録を消す',
      description: '食べた物の記録を1つ消す。id は get_day で確かめる。消す前に利用者に確認を取ること。',
      inputSchema: { id: z.string().min(1), date: dateSchema },
      annotations: { destructiveHint: true },
    },
    async ({ id, date: d }) => {
      const uidv = userId();
      const date = d && isDate(d) ? d : todayJst();
      const { day } = await currentDay(E, uidv, date);
      const f = day.foods.find((x) => x.id === id);
      if (!f) return text(`${date} に id=${id} の記録はありません。get_day で確かめてください。`);
      await addOp(E, uidv, date, 'delete', { id }, uid());
      return text(`消しました：${date} ${MEALS[f.meal] || ''}「${f.name}」${f.kcal}kcal。たべトレを開くと反映されます。`);
    },
  );

  return server;
}
