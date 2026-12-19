// AI（Claude など）が使う道具。食品を探す／食事を記録する／筋トレを記録する／1日のまとめ／記録を消す
import { McpServer } from '@modelcontextprotocol/server';
import { getMcpAuthContext } from 'agents/mcp/server';
import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { EXERCISES, FOODS } from './foods.gen.js';
import { addOp, addRequest, currentDay, getMeta } from './store';
import { type Env, type FoodEntry, MEALS, type Plan, type Workout, isDate, r0, r1, todayJst, uid } from './util';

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

/* ---------- 筋トレの種目：アプリの種目名に合わせる（履歴やグラフがつながるように） ---------- */
type ExRow = [string, string, string, string];
const exKey = (s: string) => norm(s).replace(/[（）()・\-ー]/g, '');
function matchExercise(input: string, custom: string[]): { name: string; kind: string; known: boolean } {
  const all: ExRow[] = [...(EXERCISES as ExRow[]), ...custom.map((n) => ['自分で追加', n, 'w', 'その他'] as ExRow)];
  const k = exKey(input);
  const hit = all.find((e) => e[1] === input) || all.find((e) => exKey(e[1]) === k)
    || all.filter((e) => exKey(e[1]).includes(k) || k.includes(exKey(e[1]))).sort((a, b) => Math.abs(a[1].length - input.length) - Math.abs(b[1].length - input.length))[0];
  return hit ? { name: hit[1], kind: hit[2], known: true } : { name: input.trim(), kind: 'w', known: false };
}
function setText(s: { w: number; r: number }, kind: string) {
  if (kind === 'sec') return `${s.r}秒${s.w ? `（${s.w}kg）` : ''}`;
  if (kind === 'bw') return s.w ? `+${s.w}kg×${s.r}` : `${s.r}回`;
  return `${s.w}kg×${s.r}`;
}
const repsText = (it: { rmin: number | null; rmax: number | null }) =>
  it.rmin && it.rmax && it.rmin !== it.rmax ? `${it.rmin}〜${it.rmax}回` : `${it.rmax || it.rmin || '—'}回`;
const INTENSITY: Record<string, string> = { light: '軽め', normal: '普通', hard: '高強度' };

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
        '食事をたべトレに記録する。記録する前に、何を・どの食事に・どれだけ入れるかを利用者に見せて確認を取ること。search_foods の key を渡すのが基本。見つからない食品だけ name と kcal（分かれば protein/fat/carb）を渡す（自由記述。名前は「店名 品名」のように具体的に）。自由記述で入れた食品は、自動で「追加のお願い」にも残る。アプリを開くと記録に入る。',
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
      // 一覧に無い食品（自由記述）は、あとでオーナーがアプリのデータに足せるよう「追加のお願い」にも残す
      if (!a.key) await addRequest(E, uidv, { kind: 'food', name: entry.name, detail: a.unit || null, kcal: a.kcal, p: a.protein, f: a.fat, c: a.carb, source: 'log_food' });
      return text(
        `記録しました：${date} ${MEALS[a.meal]}「${entry.name}」${qty !== 1 ? `×${qty} ` : ''}${entry.kcal}kcal（P${entry.p} F${entry.f} C${entry.c}）。id=${entry.id}。たべトレを開くと記録に入ります。`,
      );
    },
  );

  server.registerTool(
    'get_day',
    {
      title: '1日のまとめ',
      description: 'その日に食べたもの（食事ごと）、筋トレ（種目とセット）、摂取カロリーとPFC、目標、運動の消費、体重、歩数を返す。各記録の id は delete_food / delete_workout に使う。',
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
      const plan = day.plan as Plan | null | undefined;
      if (plan?.items?.length) {
        lines.push(`■筋トレメニュー（まだ始めていない${plan.edited ? "・本人が編集済み" : ""}）「${plan.title}」：${plan.items.map((it) => `${it.ex} ${it.sets}セット×${repsText(it)}${it.w ? ` ${it.w}kg` : ''}`).join('／')}`);
      }
      for (const w of day.workouts || []) {
        const kcal = w.kcal != null ? `${r0(w.kcal)}kcal` : '消費はアプリで計算';
        const items = (w.items || []).map((it) => {
          const kind = (EXERCISES as ExRow[]).find((e) => e[1] === it.ex)?.[2] || 'w';
          return `${it.ex} ${it.sets.map((x) => setText(x, kind)).join('・')}`;
        }).join('／');
        lines.push(`■${w.type === 'strength' ? '筋トレ' : '運動'}「${w.title || ''}」${w.min ? `${w.min}分 ` : ''}${kcal}${items ? `：${items}` : ''} [id=${w.id}]`);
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

  server.registerTool(
    'list_exercises',
    {
      title: '筋トレの種目一覧',
      description: 'たべトレの筋トレ種目の一覧（部位ごと）。log_strength の種目名はこの名前に合わせる（近い名前でも自動で合わせるが、一覧の名前が確実）。',
      inputSchema: { part: z.string().optional().describe('部位で絞る（胸・背中・脚・肩・腕・腹・全身）') },
      annotations: { readOnlyHint: true },
    },
    async ({ part }) => {
      const custom: string[] = (await getMeta(E, userId())).customEx || [];
      const rows = (EXERCISES as ExRow[]).filter((e) => !part || e[0] === part);
      const parts = [...new Set(rows.map((e) => e[0]))];
      const kindLabel: Record<string, string> = { w: '', bw: '（自重・回数）', sec: '（秒）' };
      const lines = parts.map((p) => `${p}：${rows.filter((e) => e[0] === p).map((e) => e[1] + kindLabel[e[2]]).join('、')}`);
      if (custom.length && !part) lines.push(`自分で追加：${custom.join('、')}`);
      return text(lines.join('\n'));
    },
  );

  server.registerTool(
    'set_workout_menu',
    {
      title: '筋トレメニューを用意する',
      description:
        'その日にやる筋トレメニュー（種目・セット数・目標の回数・重さ）をたべトレに用意する。アプリのフィットネス画面に「今日のメニュー」として出て、利用者はそこから始めてセットごとに記録する。やり終えた記録を入れるときは log_strength を使う。用意する前に、内容を利用者に見せて確認を取ること。種目名は list_exercises の名前に合わせる。同じ日にもう一度用意すると置き換わる。重さは、前回の記録（get_day で過去の日を見られる）や利用者の話から決め、分からなければ省く（アプリが前回の記録や目安を出す）。',
      inputSchema: {
        date: dateSchema,
        title: z.string().max(40).optional().describe('例：胸と腕の日。省くと部位から付ける'),
        exercises: z.array(z.object({
          name: z.string().min(1).max(60).describe('種目名（例：ベンチプレス）'),
          sets: z.number().int().min(1).max(10).describe('セット数'),
          reps: z.number().int().min(1).max(600).describe('目標の回数（秒の種目は秒数）。幅があるときは少ないほう'),
          reps_max: z.number().int().min(1).max(600).optional().describe('目標の回数に幅があるときの多いほう（例：8〜12回なら reps=8, reps_max=12）'),
          weight: z.number().min(0).max(500).optional().describe('使う重さ kg。自重や分からないときは省く'),
        })).min(1).max(15),
        note: z.string().max(200).optional().describe('ひとこと（例：今日は軽めに）'),
      },
    },
    async (a) => {
      const uidv = userId();
      const date = a.date && isDate(a.date) ? a.date : todayJst();
      const custom: string[] = (await getMeta(E, uidv)).customEx || [];
      const notes: string[] = [];
      const unknown: string[] = [];
      const items = a.exercises.map((e) => {
        const m = matchExercise(e.name, custom);
        if (!m.known) { notes.push(`「${e.name}」は一覧に無いので、その名前のまま入れます（追加のお願いにも残しました）`); unknown.push(m.name); }
        else if (m.name !== e.name) notes.push(`「${e.name}」→「${m.name}」として入れます`);
        const hi = e.reps_max && e.reps_max > e.reps ? e.reps_max : e.reps;
        return { ex: m.name, sets: e.sets, rmin: e.reps, rmax: hi, w: e.weight ?? null };
      });
      const parts = [...new Set(items.map((it) => (EXERCISES as ExRow[]).find((e) => e[1] === it.ex)?.[0]).filter(Boolean))];
      const plan: Plan = {
        id: uid(), title: a.title?.trim() || (parts.length ? `${parts.join('・')}の日` : '筋トレ'),
        items, ...(a.note ? { note: a.note } : {}), by: 'ai',
      };
      await addOp(E, uidv, date, 'set_plan', plan, plan.id);
      for (const n of unknown) await addRequest(E, uidv, { kind: 'exercise', name: n, source: 'set_workout_menu' });
      const body = items.map((it) => `${it.ex} ${it.sets}セット×${repsText(it)}${it.w ? ` ${it.w}kg` : ''}`).join('\n');
      return text(`用意しました：${date}「${plan.title}」\n${body}${notes.length ? '\n（' + notes.join('。') + '）' : ''}\nたべトレのフィットネス画面に「今日のメニュー」として出ます（アプリを開くと届きます）。`);
    },
  );

  server.registerTool(
    'log_strength',
    {
      title: '筋トレを記録する',
      description:
        '筋トレ1回分（いくつかの種目とセット）をたべトレに記録する。記録する前に、種目・重さ・回数を利用者に見せて確認を取ること。種目名は list_exercises の名前に合わせる。自重の種目は weight を省くか0、プランクなど秒の種目は reps に秒数を入れる。時間（分）が分からなければ聞くか、省くとセット数から目安を出す。消費カロリーは体重などを使ってアプリが計算する。',
      inputSchema: {
        date: dateSchema,
        title: z.string().max(40).optional().describe('例：胸の日。省くと部位から付ける'),
        exercises: z.array(z.object({
          name: z.string().min(1).max(60).describe('種目名（例：ベンチプレス）'),
          sets: z.array(z.object({
            weight: z.number().min(0).max(500).optional().describe('kg。自重なら省く'),
            reps: z.number().int().min(1).max(600).describe('回数（秒の種目は秒数）'),
          })).min(1).max(30),
        })).min(1).max(20),
        minutes: z.number().int().min(1).max(300).optional().describe('トレーニング全体の時間（分）'),
        intensity: z.enum(['light', 'normal', 'hard']).optional().describe('light=軽め（休憩長め）, normal=普通, hard=高強度（休憩短め）。省くと普通'),
        avg_heart_rate: z.number().int().min(40).max(220).optional().describe('平均心拍数（ウォッチの値があれば）'),
      },
    },
    async (a) => {
      const uidv = userId();
      const date = a.date && isDate(a.date) ? a.date : todayJst();
      const custom: string[] = (await getMeta(E, uidv)).customEx || [];
      const notes: string[] = [];
      const unknown: string[] = [];
      const items = a.exercises.map((e) => {
        const m = matchExercise(e.name, custom);
        if (!m.known) { notes.push(`「${e.name}」は一覧に無いので、その名前のまま入れます（追加のお願いにも残しました）`); unknown.push(m.name); }
        else if (m.name !== e.name) notes.push(`「${e.name}」→「${m.name}」として入れます`);
        return { ex: m.name, kind: m.kind, sets: e.sets.map((x) => ({ w: x.weight ?? 0, r: x.reps })) };
      });
      const nSets = items.reduce((t, it) => t + it.sets.length, 0);
      // 時間が無いときは、1セット3分（休憩込み）の目安
      const min = a.minutes ?? Math.max(10, nSets * 3);
      if (!a.minutes) notes.push(`時間はセット数から${min}分としました`);
      const parts = [...new Set(items.map((it) => (EXERCISES as ExRow[]).find((e) => e[1] === it.ex)?.[0]).filter(Boolean))];
      const w: Workout = {
        type: 'strength', id: uid(), title: a.title?.trim() || (parts.length ? `${parts.join('・')}の筋トレ` : '筋トレ'),
        min, intensity: a.intensity || 'normal', hr: a.avg_heart_rate ?? null,
        items: items.map(({ ex, sets }) => ({ ex, sets })), by: 'ai',
      };
      await addOp(E, uidv, date, 'add_workout', w, w.id!);
      for (const n of unknown) await addRequest(E, uidv, { kind: 'exercise', name: n, source: 'log_strength' });
      const body = items.map((it) => `${it.ex} ${it.sets.map((x) => setText(x, it.kind)).join('・')}`).join('\n');
      return text(`記録しました：${date}「${w.title}」${min}分・${INTENSITY[w.intensity!]}・${items.length}種目${nSets}セット。id=${w.id}\n${body}${notes.length ? '\n（' + notes.join('。') + '）' : ''}\n消費カロリーは、たべトレを開くと計算されて入ります。`);
    },
  );

  server.registerTool(
    'request_addition',
    {
      title: '食品・種目の追加をお願いする',
      description:
        'たべトレの一覧に無い食品（お店のメニューなど）や筋トレの種目を、アプリに正式に足してもらうようオーナーにお願いする。search_foods や list_exercises で見つからず、利用者がよく使いそうなときに使う。自由記述で記録した食品・種目は自動でお願いに残るので、重ねて呼ばなくてよい。分かれば店名・量・カロリーとPFC（公式の栄養成分表の値なら detail にそう書く）も入れる。',
      inputSchema: {
        kind: z.enum(['food', 'exercise']).describe('food=食品・メニュー, exercise=筋トレの種目'),
        name: z.string().min(1).max(80).describe('名前（例：ローソン 悪魔のおにぎり）'),
        shop: z.string().max(40).optional().describe('お店・メーカー（食品のとき）'),
        detail: z.string().max(300).optional().describe('量・サイズ・数値の出どころなどのメモ'),
        kcal: z.number().min(0).max(5000).optional(),
        protein: z.number().min(0).max(500).optional(),
        fat: z.number().min(0).max(500).optional(),
        carb: z.number().min(0).max(1000).optional(),
      },
    },
    async (a) => {
      const added = await addRequest(E, userId(), { kind: a.kind, name: a.name, shop: a.shop, detail: a.detail, kcal: a.kcal, p: a.protein, f: a.fat, c: a.carb, source: 'request' });
      return text(added ? `「${a.name}」の追加をお願いしました。オーナーが確かめてから、アプリの一覧に入ります。` : `「${a.name}」は、もうお願い済みです。`);
    },
  );

  server.registerTool(
    'delete_workout',
    {
      title: '筋トレの記録を消す',
      description: '筋トレ・運動の記録を1つ消す。id は get_day で確かめる。消す前に利用者に確認を取ること。',
      inputSchema: { id: z.string().min(1), date: dateSchema },
      annotations: { destructiveHint: true },
    },
    async ({ id, date: d }) => {
      const uidv = userId();
      const date = d && isDate(d) ? d : todayJst();
      const { day } = await currentDay(E, uidv, date);
      const w = (day.workouts || []).find((x) => x.id === id);
      if (!w) return text(`${date} に id=${id} の筋トレ・運動の記録はありません。get_day で確かめてください。`);
      await addOp(E, uidv, date, 'delete', { id }, uid());
      return text(`消しました：${date}「${w.title || '運動'}」。たべトレを開くと反映されます。`);
    },
  );

  return server;
}
