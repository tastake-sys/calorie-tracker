// たべトレのサーバーの入口
//   /mcp           … AI（Claude など）がつなぐところ（ログイン必須）
//   /authorize     … AI をつなぐときの許可ページ（連携コードを入れる）
//   /oauth/...     … AI 用ログインの裏方（部品がやる）
//   /api/...       … アプリのクラウド同期と連携コード
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { createMcpHandler } from 'agents/mcp/server';
import { env as workerEnv } from 'cloudflare:workers';
import { handleApi } from './api';
import { handleAuthorize } from './authorize';
import { createServer } from './mcp';
import type { Env } from './util';

const mcpHandler = createMcpHandler(createServer);

const defaultHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return handleApi(request, env);
    if (path === '/authorize') return handleAuthorize(request, env);
    if (path === '/') return new Response('たべトレのサーバーです', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    return new Response('ありません', { status: 404 });
  },
};

export default new OAuthProvider<Env>({
  apiRoute: '/mcp',
  apiHandler: {
    fetch(request: Request, env: Env, ctx: ExecutionContext) {
      return mcpHandler(request, env, ctx);
    },
  },
  defaultHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/oauth/token',
  clientRegistrationEndpoint: '/oauth/register',
  scopesSupported: ['mcp:read', 'mcp:write'],
  requiredScopes: ['mcp:read', 'mcp:write'],
  clientIdMetadataDocumentEnabled: true,
  resourceMetadata: { resource: (workerEnv as unknown as Env).MCP_RESOURCE },
});
