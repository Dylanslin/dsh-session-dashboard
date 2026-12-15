/**
 * 路由测试：用 mock req/res 直接调用 Host 路由处理器，验证状态码与 JSON 形状。
 */

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { DashboardEngine } from '../lib/engine/index.js';
import { createDashboardRouter } from '../lib/engine/routes.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dataRoot = process.env.DSH_HOME || path.join(process.env.HOME || '', '.dsh');

const engine = new DashboardEngine({ dataRoot, cacheDir: path.join(ROOT, 'data'), version: 'verify' });
const handler = createDashboardRouter(engine);
const OWNER_PEER = { id: 'verify-owner', principal: { kind: 'owner' } };

function mockReq(method, url) {
  return { method, url };
}

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers || {};
    },
    end(text) {
      this.body = text || '';
    },
  };
}

async function call(method, url, peer = OWNER_PEER) {
  const req = mockReq(method, url);
  const res = mockRes();
  await handler(req, res, peer);
  let json = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json };
}

const health = await call('GET', '/session-dashboard-api/health');
assert.equal(health.status, 200);
assert.equal(health.json.ok, true);
assert.match(health.headers['content-type'], /application\/json/);

const overview = await call('GET', '/session-dashboard-api/overview?range=7');
assert.equal(overview.status, 200);
assert.equal(overview.json.ok, true);
assert.equal(overview.json.range.days, 7);
assert.ok(overview.json.sessions.length > 0);

const session = overview.json.sessions.find((s) => s.hasLog) || overview.json.sessions[0];
const detail = await call('GET', `/session-dashboard-api/session/${encodeURIComponent(session.id)}`);
assert.equal(detail.status, 200);
assert.equal(detail.json.ok, true);
assert.equal(detail.json.session.id, session.id);

const missing = await call('GET', '/session-dashboard-api/session/session-does-not-exist');
assert.equal(missing.status, 404);
assert.equal(missing.json.ok, false);

const unknown = await call('GET', '/session-dashboard-api/nope');
assert.equal(unknown.status, 404);

const post = await call('POST', '/session-dashboard-api/overview');
assert.equal(post.status, 405);

const empty = await call('GET', '/session-dashboard-api/session/');
assert.equal(empty.status, 400);

// 准入守卫：DSH 0.3 由 webServer auth:'required' 准入并传入 Peer，handler 只接受 owner
async function callWith(h, method, url, peer = OWNER_PEER) {
  const req = mockReq(method, url);
  const res = mockRes();
  await h(req, res, peer);
  let json = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

const routing = createDashboardRouter(engine);
for (const [label, peer] of [
  ['缺失 Peer', null],
  ['非 owner Peer', { id: 'guest', principal: { kind: 'guest' } }],
  ['畸形 Peer', { id: 'bad' }],
]) {
  const res = await callWith(routing, 'GET', '/session-dashboard-api/overview', peer);
  assert.equal(res.status, 403, `${label}必须失败关闭为 403`);
  assert.equal(res.json.ok, false);
}
const owner = await callWith(routing, 'GET', '/session-dashboard-api/health', OWNER_PEER);
assert.equal(owner.status, 200, 'owner Peer 必须放行');

// Lean-verified 回归：/overview 未传 range、空串或负数时回退默认 30 天（不再因 Number(null)===0 误查全量）
const seenRanges = [];
const spyRouter = createDashboardRouter(
  {
    status: () => ({ ok: true }),
    overview: async ({ rangeDays }) => {
      seenRanges.push(rangeDays);
      return { ok: true, rangeDays };
    },
    detail: async () => ({ ok: false, status: 404 }),
  },
);
for (const path of [
  '/session-dashboard-api/overview',
  '/session-dashboard-api/overview?range=',
  '/session-dashboard-api/overview?range=-7',
  '/session-dashboard-api/overview?range=all',
  '/session-dashboard-api/overview?range=0',
  '/session-dashboard-api/overview?range=14',
]) {
  const r = await callWith(spyRouter, 'GET', path);
  assert.equal(r.status, 200);
}
assert.deepEqual(seenRanges, [30, 30, 30, 0, 0, 14], 'range 解析必须符合默认 30 天与非负契约');

// Lean-verified 回归：/session/:id 遇到畸形 percent-encoding 返回 400 而非 500
const malformed = await callWith(spyRouter, 'GET', '/session-dashboard-api/session/%E0%A4%A');
assert.equal(malformed.status, 400, '畸形 URI 编码应返回 400');

// Lean-verified 回归：pricing.callCost 对负 token 截断为 0，成本恒非负
const { callCost } = await import('../lib/engine/pricing.js');
const negCost = callCost({ inputTokens: -1000, cacheReadTokens: -50, cacheWriteTokens: -20, outputTokens: -10 }, 'deepseek-flash', Date.now());
assert.equal(negCost.cost, 0, '负 token 必须截断为 0，不能算出负成本');

engine.dispose();
console.log('[routes.test] PASS');
