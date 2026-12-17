// AI（Claude など）がたべトレにつなぐときに開くページ。
// どの AI が・どこへ・何をできるようになるかを見せ、アプリで出した連携コードを入れてもらう。
import { AuthorizationError, CimdFetchError, type ConsentDescription } from '@cloudflare/workers-oauth-provider';
import { useLinkCode } from './api';
import { type Env, esc } from './util';

const SCOPE_LABEL: Record<string, string> = {
  'mcp:read': '記録を見る（食事・運動・体重・歩数）',
  'mcp:write': '食事を記録する・消す',
};
// 画面の枠に埋め込まれないように（なりすまし対策）
const SAFE_HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" };

function page(d: ConsentDescription, handle: string, error = ''): string {
  const name = esc(d.clientName);
  const who = d.clientDomain ? `（提供元：<b>${esc(d.clientDomain)}</b>）` : '（名前は自己申告です）';
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>たべトレと連携</title>
<style>
body{font-family:-apple-system,"Hiragino Sans",sans-serif;background:#121212;color:#eee;margin:0;padding:24px;line-height:1.6}
.box{max-width:420px;margin:0 auto}h1{font-size:20px}ul{padding-left:20px}
.sub{color:#aaa;font-size:13px}.err{color:#ff8a80;font-weight:700}
input{font-size:28px;letter-spacing:4px;text-align:center;width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid #444;background:#1e1e1e;color:#fff}
.row{display:flex;gap:10px;margin-top:16px}button{flex:1;font-size:16px;font-weight:700;padding:12px;border-radius:10px;border:0}
.ok{background:#f2a93b;color:#111}.ng{background:#2a2a2a;color:#eee}.warn{background:#3a2a00;padding:8px 10px;border-radius:8px}
</style></head><body><div class="box">
<h1>「${name}」をたべトレにつなぎますか？</h1>
<p class="sub">${who}<br>許可すると、つなぐための鍵が <b>${esc(d.redirectHost)}</b> に送られます。</p>
${d.redirectIsLoopback ? '<p class="warn">この鍵は、このパソコンの中のアプリに送られます。いま自分でつなごうとしている場合だけ進めてください。</p>' : ''}
<p>できるようになること</p>
<ul>${d.scope.map((s) => `<li>${esc(SCOPE_LABEL[s] || s)}</li>`).join('')}</ul>
<form method="post">
<input type="hidden" name="handle" value="${esc(handle)}">
<p>たべトレの「設定 → AI と連携」で出た<b>連携コード</b>を入れてください（10分で使えなくなります）</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<input name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="1234-5678" maxlength="9">
<div class="row"><button class="ng" name="decision" value="deny">やめる</button><button class="ok" name="decision" value="approve">許可する</button></div>
</form></div></body></html>`;
}

function errorPage(message: string, status = 400): Response {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body style="font-family:sans-serif;padding:24px">${esc(message)}</body>`,
    { status, headers: SAFE_HEADERS },
  );
}

export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (request.method === 'GET') {
      const authReq = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authReq);
      const consent = await oauth.beginConsent(authReq);
      consent.headers.set('Content-Type', 'text/html; charset=utf-8');
      return new Response(page(details, consent.handle), { headers: consent.headers });
    }
    if (request.method === 'POST') {
      const form = await request.formData();
      const handle = String(form.get('handle') || '');
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      // 連携コードを先に確かめる（間違っていても、ブラウザの「戻る」で入れ直せるように handle は使わずに残す）
      const userId = await useLinkCode(env, String(form.get('code') || ''));
      if (!userId) {
        return errorPage('連携コードが違うか、時間が切れています。ブラウザの「戻る」で入れ直すか、たべトレで新しいコードを出してください。');
      }
      const approved = await oauth.approveConsent(request, handle, { scope: ['mcp:read', 'mcp:write'] });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId,
        metadata: { linkedAt: Date.now() },
        scope: approved.request.scope,
        props: { userId },
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }
    return errorPage('この方法では開けません', 405);
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    if (e instanceof AuthorizationError) return errorPage(`つなげませんでした：${e.description || 'ページの期限が切れたか、別のブラウザで開かれました'}。AI の画面からもう一度つないでください。`);
    if (e instanceof CimdFetchError) return errorPage('つなごうとしている AI を確かめられませんでした。');
    throw e;
  }
}
