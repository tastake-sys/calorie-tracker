// 記録の置き場所（D1）の読み書き
import { type Day, type Env, type FoodEntry, type Plan, type Workout, emptyDay, uid } from './util';

export type OpKind = 'add' | 'add_workout' | 'set_plan' | 'delete';
export interface Op {
  id: string;
  date: string;
  op: OpKind;
  json: string;
  created: number;
}

export async function userByToken(env: Env, tokenHash: string): Promise<string | null> {
  const r = await env.DB.prepare('SELECT id FROM users WHERE token_hash = ?').bind(tokenHash).first<{ id: string }>();
  return r?.id ?? null;
}

export async function getDay(env: Env, userId: string, date: string): Promise<Day | null> {
  const r = await env.DB.prepare('SELECT json FROM days WHERE user_id = ? AND date = ?').bind(userId, date).first<{ json: string }>();
  return r ? (JSON.parse(r.json) as Day) : null;
}

export async function getOps(env: Env, userId: string, date?: string): Promise<Op[]> {
  const q = date
    ? env.DB.prepare('SELECT id, date, op, json, created FROM ops WHERE user_id = ? AND date = ? ORDER BY created').bind(userId, date)
    : env.DB.prepare('SELECT id, date, op, json, created FROM ops WHERE user_id = ? ORDER BY created').bind(userId);
  return (await q.all<Op>()).results;
}

export async function addOp(env: Env, userId: string, date: string, op: OpKind, data: unknown, id: string) {
  await env.DB.prepare('INSERT INTO ops (id, user_id, date, op, json, created) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, userId, date, op, JSON.stringify(data), Date.now())
    .run();
}

// アプリから届いた記録に、まだアプリが受け取っていない AI の書き込みを重ねた「今の姿」
export async function currentDay(env: Env, userId: string, date: string): Promise<{ day: Day; pending: number }> {
  const base = (await getDay(env, userId, date)) ?? emptyDay();
  const day: Day = { ...base, foods: [...(base.foods || [])], workouts: [...(base.workouts || [])] };
  const ops = await getOps(env, userId, date);
  for (const o of ops) {
    if (o.op === 'add') {
      const f = JSON.parse(o.json) as FoodEntry;
      if (!day.foods.some((x) => x.id === f.id)) day.foods.push(f);
    } else if (o.op === 'set_plan') {
      day.plan = JSON.parse(o.json) as Plan | null; // 同じ日は新しいメニューで置き換え（null は取り消し）
    } else if (o.op === 'add_workout') {
      const w = JSON.parse(o.json) as Workout;
      if (!day.workouts!.some((x) => x.id === w.id)) day.workouts!.push(w);
    } else {
      // 削除は食事・筋トレのどちらにも効く（id が重ならないので）
      const { id } = JSON.parse(o.json) as { id: string };
      day.foods = day.foods.filter((x) => x.id !== id);
      day.workouts = day.workouts!.filter((x) => x.id !== id);
    }
  }
  return { day, pending: ops.length };
}

export async function getMeta(env: Env, userId: string): Promise<Record<string, any>> {
  const r = await env.DB.prepare('SELECT json FROM meta WHERE user_id = ?').bind(userId).first<{ json: string }>();
  return r ? JSON.parse(r.json) : {};
}

// 追加のお願い。同じ人の同じ名前の未対応のお願いがあれば、重ねて入れない
export interface RequestIn {
  kind: 'food' | 'exercise';
  name: string;
  shop?: string | null;
  detail?: string | null;
  kcal?: number | null;
  p?: number | null;
  f?: number | null;
  c?: number | null;
  source: string;
}
export async function addRequest(env: Env, userId: string, r: RequestIn): Promise<boolean> {
  const name = r.name.trim().slice(0, 80);
  if (!name) return false;
  const dup = await env.DB.prepare("SELECT id FROM requests WHERE user_id = ? AND kind = ? AND name = ? AND IFNULL(shop,'') = ? AND status = 'open'")
    .bind(userId, r.kind, name, r.shop || '').first();
  if (dup) return false;
  await env.DB.prepare('INSERT INTO requests (id, user_id, kind, name, shop, detail, kcal, p, f, c, source, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(uid(), userId, r.kind, name, r.shop?.slice(0, 40) || null, r.detail?.slice(0, 300) || null, r.kcal ?? null, r.p ?? null, r.f ?? null, r.c ?? null, r.source, Date.now())
    .run();
  return true;
}
