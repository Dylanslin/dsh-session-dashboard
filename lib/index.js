/**
 * dsh-session-dashboard · Host 半边
 *
 * 职责只有三件：
 *   1. 创建仪表盘引擎（只读 ~/.dsh，缓存写插件自己的 data/）；
 *   2. 在 harness webServer 上注册同源只读 JSON 前缀路由 `/session-dashboard-api`，
 *      依赖宿主 `auth: 'required'` 准入 + handler 内的 owner-Peer 守卫；
 *   3. 写 data/status.json，便于无终端排查挂载状态。
 *
 * 浏览器半边（package.json `dsh.client`）负责侧栏入口、主面板与会话内「仪表盘」视图。
 */

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DashboardEngine } from './engine/index.js';
import { createDashboardRouter } from './engine/routes.js';

const PLUGIN_VERSION = '0.1.1';
const ROUTE_PREFIX = '/session-dashboard-api';

export const name = 'session-dashboard';

/** 需要 harness 的 HTTP 载体；没有它插件不激活。 */
export const inject = ['webServer'];

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dataDir = path.join(pluginRoot, 'data');
  // DSH_SESSION_DASHBOARD_DATA_ROOT 仅用于隔离测试；正常跟随 DSH_HOME。
  const dataRoot =
    process.env.DSH_SESSION_DASHBOARD_DATA_ROOT || process.env.DSH_HOME || path.join(os.homedir(), '.dsh');

  const engine = new DashboardEngine({
    dataRoot,
    cacheDir: dataDir,
    logger: ctx.logger,
    version: PLUGIN_VERSION,
  });
  const handler = createDashboardRouter(engine);
  const removeRoute = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    auth: 'required',
    handler,
  });

  const writeStatus = async (patch) => {
    try {
      await fsp.mkdir(dataDir, { recursive: true });
      const status = {
        ok: true,
        plugin: 'dsh-session-dashboard',
        version: PLUGIN_VERSION,
        pluginRoot,
        dataRoot,
        route: ROUTE_PREFIX,
        registeredAt: Date.now(),
        pid: process.pid,
        ...patch,
      };
      await fsp.writeFile(path.join(dataDir, 'status.json'), `${JSON.stringify(status, null, 2)}\n`, 'utf8');
    } catch {
      /* 只读安装目录时忽略 */
    }
  };

  ctx.effect(
    () => () => {
      removeRoute();
      engine.dispose();
    },
    'session-dashboard: route'
  );

  writeStatus({ phase: 'active', warm: 'scheduled' });

  engine
    .warm()
    .then(() => writeStatus({ phase: 'ready', warm: 'complete', status: engine.status() }))
    .catch((error) =>
      writeStatus({ phase: 'warm-error', ok: false, error: error instanceof Error ? error.message : String(error) })
    );

  ctx.logger?.info?.(`[session-dashboard] 路由已挂载：${ROUTE_PREFIX}（数据源 ${dataRoot}）`);
}
