/**
 * HTTP 路由：挂在 harness 自带 webServer 的同源前缀 `/session-dashboard-api` 下。
 * 只处理 GET；返回只读 JSON，不写任何状态。
 */

import { applyPeerGuard } from '../route-guard.js';

const BASE = '/session-dashboard-api';

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(text);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {import('./index.js').DashboardEngine} engine
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, peer?: object) => Promise<void>}
 */
export function createDashboardRouter(engine) {
  return async function handle(req, res, peer) {
    try {
      if (applyPeerGuard(peer, res)) return;
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: '只支持 GET' });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      let rest = url.pathname.startsWith(BASE) ? url.pathname.slice(BASE.length) : url.pathname;
      if (!rest.startsWith('/')) rest = `/${rest}`;

      if (rest === '/' || rest === '/health') {
        sendJson(res, 200, engine.status());
        return;
      }

      if (rest === '/overview') {
        const rangeParam = url.searchParams.get('range');
        let rangeDays = 30;
        if (rangeParam === 'all' || rangeParam === '0') {
          rangeDays = 0;
        } else if (rangeParam !== null && rangeParam !== '') {
          const parsed = Number(rangeParam);
          if (Number.isFinite(parsed) && parsed > 0) rangeDays = parsed;
        }
        const data = await engine.overview({ rangeDays });
        sendJson(res, 200, data);
        return;
      }

      if (rest.startsWith('/session/')) {
        let rawId = '';
        try {
          rawId = decodeURIComponent(rest.slice('/session/'.length)).trim();
        } catch {
          sendJson(res, 400, { ok: false, error: '无效的会话 id' });
          return;
        }
        if (!rawId || rawId.length > 200) {
          sendJson(res, 400, { ok: false, error: '无效的会话 id' });
          return;
        }
        const data = await engine.detail(rawId);
        sendJson(res, data.ok ? 200 : Number.isFinite(data.status) ? data.status : 500, data);
        return;
      }

      sendJson(res, 404, { ok: false, error: '未知路径' });
    } catch (error) {
      try {
        sendJson(res, 500, { ok: false, error: errorMessage(error) });
      } catch {
        /* 连接已关闭 */
      }
    }
  };
}
