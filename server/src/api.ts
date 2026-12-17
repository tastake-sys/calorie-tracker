// アプリ用の口（/api/...）。アプリは「クラウドと同期」を始めるときに register で鍵（token）をもらい、
// 以後は Authorization: Bearer <token> で sync と link-code を呼ぶ。
import { getOps, userByToken } from './store';
import { type Env, isDate, randomHex, sha256, uid } from './util';

const CORS = {
  'Access-Control-Allow-Origin': '*', // 鍵はヘッダーで送り、Cookie は使わないので * でよい
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
const fail = (message: string, status = 400) => json({ error: message }, status);

const MAX_BODY = 5 * 1024 * 1024; // 1回に送れる大きさ（何年分かの記録でも収まる）
const LINK_CODE_MIN = 10;

export async function handleApi(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return fail('POST で呼んでください', 405);
  const path = new URL(request.url).pathname;

  if (path === '/api/register') {
    // 利用者を作って鍵を渡す。鍵そのものはサーバーに残さない（控えだけ）
    const userId = uid();
    const token = randomHex(32);
    await env.DB.prepare('INSERT INTO users (id, token_hash, created) VALUES (?, ?, ?)').bind(userId, await sha256(token), Date.now()).run();
    return json({ userId, token });
  }

  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const userId = token ? await userByToken(env, await sha256(token)) : null;
  if (!userId) return fail('鍵が正しくありません', 401);

  if (path === '/api/link-code') {
    // 8けたの連携コード。古いものと切れたものは消す
    const now = Date.now();
    await env.DB.prepare('DELETE FROM link_codes WHERE user_id = ? OR expires < ?').bind(userId, now).run();
    const n = new Uint32Array(1);
    crypto.getRandomValues(n);
    const code = String(n[0] % 100000000).padStart(8, '0');
    const expires = now + LINK_CODE_MIN * 60 * 1000;
    await env.DB.prepare('INSERT INTO link_codes (code, user_id, expires) VALUES (?, ?, ?)').bind(code, userId, expires).run();
    return json({ code: `${code.slice(0, 4)}-${code.slice(4)}`, expires });
  }

  if (path === '/api/sync') {
    if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return fail('送る量が多すぎます', 413);
    let body: { since?: number; days?: Record<string, any>; meta?: unknown; ack?: string[] };
    try {
      body = await request.json();
    } catch {
      return fail('送られた内容が読めません');
    }
    const now = Date.now();
    const stmts: D1PreparedStatement[] = [];

    // 1) アプリが受け取った AI の書き込みを消す
    for (const id of (body.ack || []).slice(0, 500)) {
      stmts.push(env.DB.prepare('DELETE FROM ops WHERE user_id = ? AND id = ?').bind(userId, String(id)));
    }
    // 2) アプリの記録を受け取る（同じ日なら、アプリで後から直したほうを残す）
    for (const [date, day] of Object.entries(body.days || {})) {
      if (!isDate(date) || !day || typeof day !== 'object') continue;
      const u = Number(day.u) || now;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO days (user_id, date, json, u, su) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, date) DO UPDATE SET json = excluded.json, u = excluded.u, su = excluded.su
           WHERE excluded.u >= days.u`,
        ).bind(userId, date, JSON.stringify(day), u, now),
      );
    }
    // 3) AI のまとめに使う設定（目標カロリーなど）
    if (body.meta && typeof body.meta === 'object') {
      stmts.push(
        env.DB.prepare('INSERT INTO meta (user_id, json, u) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET json = excluded.json, u = excluded.u')
          .bind(userId, JSON.stringify(body.meta), now),
      );
    }
    if (stmts.length) await env.DB.batch(stmts);

    // 4) 返すもの：ほかの端末から届いた日（since より後）と、まだ受け取っていない AI の書き込み
    const since = Number(body.since) || 0;
    const sent = new Set(Object.keys(body.days || {}));
    const rows = (await env.DB.prepare('SELECT date, json FROM days WHERE user_id = ? AND su > ?').bind(userId, since).all<{ date: string; json: string }>()).results;
    const days: Record<string, unknown> = {};
    for (const r of rows) if (!sent.has(r.date)) days[r.date] = JSON.parse(r.json);
    const ops = (await getOps(env, userId)).map((o) => ({ id: o.id, date: o.date, op: o.op, data: JSON.parse(o.json) }));
    return json({ now, days, ops });
  }

  return fail('ありません', 404);
}

// 連携コードを確かめて、1回使ったら消す。合っていれば利用者の id を返す
export async function useLinkCode(env: Env, input: string): Promise<string | null> {
  const code = input.replace(/\D/g, '');
  if (code.length !== 8) return null;
  const r = await env.DB.prepare('SELECT user_id, expires FROM link_codes WHERE code = ?').bind(code).first<{ user_id: string; expires: number }>();
  if (!r) return null;
  await env.DB.prepare('DELETE FROM link_codes WHERE code = ?').bind(code).run();
  return r.expires >= Date.now() ? r.user_id : null;
}
