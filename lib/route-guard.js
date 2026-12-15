/**
 * DSH webServer 前缀路由的准入守卫 —— 唯一源。
 *
 * DSH 0.3 起 `webServer.register` 的 `auth` 默认 `'required'`：Host / Origin /
 * 凭据准入由宿主完成，并把准入后的 Peer 作为 handler 的第三个参数传入。
 * 显式写 `auth: 'required'`，并在业务 handler 入口用 `applyPeerGuard(peer, res)`
 * 要求 owner Peer（失败关闭）。旧版的 `connection.requestRejection` 已在
 * 0.3 移除，仅保留给尚未迁移的旧宿主插件。
 *
 * 新用法：
 *   const handler = createYourRouter(engine); // handler(req, res, peer)
 *   ctx.webServer.register({ kind: 'prefix', path, auth: 'required', handler });
 *
 * 旧用法（DSH < 0.3）：
 *   export const inject = ['webServer', 'connection'];
 *   const trust = createRouteGuard(ctx.connection);          // 即时值
 *   const trust = createRouteGuard(() => service('connection')); // 延迟获取
 *   const handler = createYourRouter(engine, { trust });
 *
 * 各插件 lib/route-guard.js 是本文件的副本，由 `node sync-shared.mjs` 同步，
 * `node verify-all.mjs` 会拒绝任何漂移。
 */
export function createRouteGuard(source) {
  const resolve = typeof source === 'function' ? source : () => source;
  return function guard(req) {
    const connection = resolve();
    if (!connection || typeof connection.requestRejection !== 'function') return 403;
    return connection.requestRejection({ headers: req?.headers ?? {} });
  };
}

/**
 * 在路由 handler 里套用守卫：被拒（含「没配守卫」）时直接写响应并返回 true。
 *
 * 没配守卫也按 403 拒绝，是刻意的失败关闭：漏接守卫应当立刻表现为功能不可用，
 * 而不是安静地留下一个裸路由。
 *
 * @param {(req: object) => number} trust createRouteGuard 的产物
 * @param {{ writeHead: Function, end: Function }} res
 */
export function applyGuard(trust, req, res) {
  let rejection;
  if (typeof trust !== 'function') {
    rejection = 403;
  } else {
    try {
      rejection = trust(req);
    } catch {
      rejection = 403;
    }
  }
  if (rejection === null || rejection === undefined || rejection === 0) return false;
  const status = Number.isInteger(rejection) && rejection >= 400 && rejection <= 599 ? rejection : 403;
  const body = JSON.stringify({ ok: false, error: 'forbidden' });
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
  return true;
}

/**
 * DSH >= 0.3 的 owner-Peer 守卫：不是经宿主准入的 owner 时写 403 并返回 true。
 *
 * `auth: 'required'` 只保证请求带着有效凭据；对能读取本机会话数据的路由，
 * 还要确认 Peer 是 owner，避免其它认证主体越权。
 *
 * @param {{ principal?: { kind?: string } } | undefined} peer webServer 传入的准入 Peer
 * @param {{ writeHead: Function, end: Function }} res
 */
export function applyPeerGuard(peer, res) {
  if (peer && peer.principal && peer.principal.kind === 'owner') return false;
  const body = JSON.stringify({ ok: false, error: 'forbidden' });
  res.writeHead(403, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
  return true;
}
