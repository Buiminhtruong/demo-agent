import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import {
  REQUIRED_ENV,
  PREFIX,
  missingEnv,
  loadConfig,
  normalizeDomain,
  randomPassword,
  buildImportUsers,
  chunkByBytes,
  redact,
  Redactor,
  parseRetryDelay,
  summarizeResponse,
  maskIp,
  Auth0Client,
  ApiError,
  makePoint,
  runPoint,
  classifyP1,
  classifyP2,
  classifyP3,
  classifyP4,
  classifyP5,
  classifyP6,
  parseCliArgs,
  formatSummary,
  pickTrialResources,
  waitForOtpFile,
} from './lib.mjs';
import { runP1, runP2 } from './run.mjs';

const { Headers, Response } = globalThis;

const FULL_ENV = {
  AUTH0_DOMAIN: 'https://demo.jp.auth0.com/',
  AUTH0_MGMT_CLIENT_ID: 'cid',
  AUTH0_MGMT_CLIENT_SECRET: 'super-secret-value',
};

function json(status, body, headers = {}) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// Fake fetch: answers from a list of handlers and records every call.
function fakeFetch(handlers) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const call = { method: init.method ?? 'GET', path: u.pathname, query: u.searchParams, body, headers: init.headers ?? {} };
    calls.push(call);
    for (const h of handlers) {
      const res = h(call, calls);
      if (res) return res;
    }
    return json(404, { error: 'not_found', path: u.pathname });
  };
  fn.calls = calls;
  return fn;
}

const tokenHandler = (call) =>
  call.path === '/oauth/token' && call.body?.grant_type === 'client_credentials'
    ? json(200, { access_token: 'mgmt-token-abc', expires_in: 86400, token_type: 'Bearer' })
    : null;

function newClient(handlers, extra = {}) {
  const fetch = fakeFetch([tokenHandler, ...handlers]);
  const sleeps = [];
  const client = new Auth0Client({
    domain: 'demo.jp.auth0.com',
    clientId: 'cid',
    clientSecret: 'super-secret-value',
    fetch,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => 1_000_000,
    ...extra,
  });
  return { client, fetch, sleeps };
}

// ---- env ----

test('missingEnv lists every missing variable name', () => {
  assert.deepEqual(missingEnv({}), REQUIRED_ENV);
  assert.deepEqual(missingEnv({ AUTH0_DOMAIN: 'x', AUTH0_MGMT_CLIENT_ID: '' }), [
    'AUTH0_MGMT_CLIENT_ID',
    'AUTH0_MGMT_CLIENT_SECRET',
  ]);
  assert.deepEqual(missingEnv(FULL_ENV), []);
});

test('loadConfig throws with missing names and never the values', () => {
  const env = { AUTH0_DOMAIN: 'demo.auth0.com', AUTH0_MGMT_CLIENT_SECRET: 'leak-me' };
  assert.throws(
    () => loadConfig({ envFile: 'x/.env', env, exists: () => false, loadEnvFile: () => {} }),
    (e) => e.message.includes('AUTH0_MGMT_CLIENT_ID') && !e.message.includes('leak-me'),
  );
});

test('loadConfig calls the env loader only when the file exists', () => {
  let loaded = null;
  const cfg = loadConfig({
    envFile: 'backend/.env',
    env: FULL_ENV,
    exists: () => true,
    loadEnvFile: (f) => {
      loaded = f;
    },
  });
  assert.equal(loaded, 'backend/.env');
  assert.deepEqual(cfg, { domain: 'demo.jp.auth0.com', clientId: 'cid', clientSecret: 'super-secret-value' });
});

test('normalizeDomain strips scheme, path and trailing slash', () => {
  assert.equal(normalizeDomain('https://a.auth0.com/'), 'a.auth0.com');
  assert.equal(normalizeDomain(' a.auth0.com/api/v2 '), 'a.auth0.com');
  assert.equal(normalizeDomain('a.auth0.com'), 'a.auth0.com');
});

// ---- pure helpers ----

test('randomPassword has the length and all character classes', () => {
  const p = randomPassword(24);
  assert.equal(p.length, 24);
  assert.match(p, /[a-z]/);
  assert.match(p, /[A-Z]/);
  assert.match(p, /[0-9]/);
  assert.match(p, /[^a-zA-Z0-9]/);
});

test('randomPassword differs between calls and rejects short lengths', () => {
  assert.notEqual(randomPassword(), randomPassword());
  assert.throws(() => randomPassword(7), /length/);
});

test('buildImportUsers makes the exact count with unique prefixed usernames', () => {
  const users = buildImportUsers(4000, { runId: 'ab12cd' });
  assert.equal(users.length, 4000);
  assert.equal(new Set(users.map((u) => u.username)).size, 4000);
  assert.equal(users[0].username, 'trial-bulk-ab12cd-00001');
  assert.equal(users[3999].username, 'trial-bulk-ab12cd-04000');
  for (const u of users.slice(0, 5)) {
    assert.match(u.username, /^trial-bulk-ab12cd-\d{5}$/);
    assert.equal(u.email, `${u.username}@example.com`);
    assert.equal(u.password, undefined);
  }
});

test('buildImportUsers returns an empty list for zero and rejects bad counts', () => {
  assert.deepEqual(buildImportUsers(0, { runId: 'x1' }), []);
  assert.throws(() => buildImportUsers(-1, { runId: 'x1' }), /count/);
  assert.throws(() => buildImportUsers(1.5, { runId: 'x1' }), /count/);
  assert.throws(() => buildImportUsers(2, {}), /runId/);
});

test('chunkByBytes keeps every chunk under the byte limit and keeps all items', () => {
  const users = buildImportUsers(1000, { runId: 'r1' });
  const chunks = chunkByBytes(users, 20_000);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.flat().length, 1000);
  for (const c of chunks) assert.ok(Buffer.byteLength(JSON.stringify(c)) <= 20_000);
  assert.deepEqual(chunkByBytes([], 100), []);
});

test('chunkByBytes throws when one item is larger than the limit', () => {
  assert.throws(() => chunkByBytes([{ a: 'x'.repeat(200) }], 50), /too large/);
});

// ---- redaction ----

test('redact hides sensitive keys at any depth without mutating input', () => {
  const input = {
    access_token: 'a',
    nested: { client_secret: 'b', list: [{ password: 'c', mfa_token: 'd', oob_code: 'e', binding_code: 'f' }] },
    error: 'invalid_grant',
    errorCode: 'x',
  };
  const out = redact(input);
  assert.equal(out.access_token, '[redacted]');
  assert.equal(out.nested.client_secret, '[redacted]');
  assert.deepEqual(out.nested.list[0], {
    password: '[redacted]',
    mfa_token: '[redacted]',
    oob_code: '[redacted]',
    binding_code: '[redacted]',
  });
  assert.equal(out.error, 'invalid_grant');
  assert.equal(out.errorCode, 'x');
  assert.equal(input.access_token, 'a');
});

test('redact hides JWT-looking strings and registered secrets inside text', () => {
  const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl';
  const out = redact({ msg: `bad ${jwt} and pw Hunter2!xyz here` }, ['Hunter2!xyz']);
  assert.equal(out.msg, 'bad [redacted] and pw [redacted] here');
});

test('Redactor applies every added secret and ignores empty ones', () => {
  const r = new Redactor();
  r.add('s3cret-one');
  r.add('');
  r.add(undefined);
  assert.equal(r.apply('x s3cret-one y'), 'x [redacted] y');
  assert.deepEqual(r.apply(['s3cret-one']), ['[redacted]']);
});

test('summarizeResponse keeps status, error and key names but no values', () => {
  const s = summarizeResponse({ status: 200, ok: true, data: { access_token: 'tok', id_token: 'id', expires_in: 10 } });
  assert.deepEqual(s, { status: 200, keys: ['access_token', 'expires_in', 'id_token'] });
  const e = summarizeResponse({ status: 403, ok: false, data: { error: 'mfa_required', error_description: 'Multifactor', mfa_token: 'm' } });
  assert.deepEqual(e, { status: 403, error: 'mfa_required', description: 'Multifactor', keys: ['error', 'error_description', 'mfa_token'] });
  assert.ok(!JSON.stringify(e).includes('"m"'));
});

test('maskIp hides the last part of v4 and keeps only the first 2 groups of v6', () => {
  assert.equal(maskIp('203.0.113.45'), '203.0.113.x');
  assert.equal(maskIp('2001:db8::1'), '2001:db8:x');
  assert.equal(maskIp('2402:800:63a3:eb73:518f:9012:4ee:1'), '2402:800:x');
  assert.equal(maskIp(undefined), null);
});

// ---- retry delay ----

test('parseRetryDelay reads retry-after seconds', () => {
  assert.equal(parseRetryDelay(new Headers({ 'retry-after': '2' }), 0), 2000);
});

test('parseRetryDelay reads x-ratelimit-reset as epoch seconds', () => {
  assert.equal(parseRetryDelay(new Headers({ 'x-ratelimit-reset': '1003' }), 1_000_000), 3000);
});

test('parseRetryDelay falls back and caps the wait', () => {
  assert.equal(parseRetryDelay(new Headers(), 0), 1000);
  assert.equal(parseRetryDelay(new Headers({ 'retry-after': 'nonsense' }), 0), 1000);
  assert.equal(parseRetryDelay(new Headers({ 'retry-after': '999' }), 0), 60_000);
  assert.equal(parseRetryDelay(new Headers({ 'x-ratelimit-reset': '1' }), 1_000_000), 0);
});

// ---- API client ----

test('Auth0Client gets a management token once and reuses it', async () => {
  const { client, fetch } = newClient([
    (c) => (c.path === '/api/v2/clients' ? json(200, []) : null),
  ]);
  await client.mgmt('GET', '/api/v2/clients');
  await client.mgmt('GET', '/api/v2/clients');
  const tokenCalls = fetch.calls.filter((c) => c.path === '/oauth/token');
  assert.equal(tokenCalls.length, 1);
  assert.equal(tokenCalls[0].body.audience, 'https://demo.jp.auth0.com/api/v2/');
  assert.equal(tokenCalls[0].body.client_id, 'cid');
  const api = fetch.calls.filter((c) => c.path === '/api/v2/clients');
  assert.equal(api[0].headers.authorization, 'Bearer mgmt-token-abc');
});

test('Auth0Client retries on 429 using the server delay', async () => {
  let n = 0;
  const { client, sleeps } = newClient([
    (c) => {
      if (c.path !== '/api/v2/users') return null;
      n += 1;
      return n < 3 ? json(429, { error: 'too_many_requests' }, { 'retry-after': '1' }) : json(200, [{ user_id: 'u1' }]);
    },
  ]);
  const res = await client.mgmt('GET', '/api/v2/users');
  assert.deepEqual(res.data, [{ user_id: 'u1' }]);
  assert.deepEqual(sleeps, [1000, 1000]);
  assert.equal(client.stats.rateLimited, 2);
});

test('Auth0Client stops retrying after maxRetries and throws ApiError', async () => {
  const { client, sleeps } = newClient(
    [(c) => (c.path === '/api/v2/users' ? json(429, { error: 'too_many_requests' }) : null)],
    { maxRetries: 2 },
  );
  await assert.rejects(client.mgmt('GET', '/api/v2/users'), (e) => e instanceof ApiError && e.status === 429);
  assert.equal(sleeps.length, 2);
});

test('ApiError message never contains the token or client secret', async () => {
  const { client } = newClient([
    (c) =>
      c.path === '/api/v2/clients'
        ? json(400, { error: 'bad', message: 'echo mgmt-token-abc super-secret-value' })
        : null,
  ]);
  await assert.rejects(client.mgmt('GET', '/api/v2/clients'), (e) => {
    assert.ok(!e.message.includes('mgmt-token-abc'));
    assert.ok(!e.message.includes('super-secret-value'));
    assert.match(e.message, /GET \/api\/v2\/clients -> 400/);
    return true;
  });
});

test('Auth0Client mgmt returns allowed error statuses instead of throwing', async () => {
  const { client } = newClient([(c) => (c.path === '/api/v2/users' ? json(409, { message: 'exists' }) : null)]);
  const res = await client.mgmt('POST', '/api/v2/users', { body: {}, allow: [409] });
  assert.equal(res.status, 409);
});

test('passwordRealm sends the realm grant without a client secret', async () => {
  const { client, fetch } = newClient([
    (c) => (c.body?.grant_type?.endsWith('password-realm') ? json(200, { access_token: 'x', id_token: 'y' }) : null),
  ]);
  const res = await client.passwordRealm({ clientId: 'app1', username: 'u', password: 'p', realm: 'db' });
  assert.equal(res.status, 200);
  const call = fetch.calls.at(-1);
  assert.equal(call.body.grant_type, 'http://auth0.com/oauth/grant-type/password-realm');
  assert.equal(call.body.realm, 'db');
  assert.equal(call.body.client_secret, undefined);
});

// ---- point isolation ----

test('runPoint records an error and a redacted message when the step throws', async () => {
  const r = new Redactor();
  r.add('pw-123456');
  const p = await runPoint(makePoint('p2', 'Staff ID login'), async () => {
    throw new Error('failed with pw-123456');
  }, r);
  assert.equal(p.status, 'error');
  assert.equal(p.error, 'failed with [redacted]');
});

test('runPoint merges the classification and redacts evidence', async () => {
  const r = new Redactor();
  r.add('tok-1');
  const p = await runPoint(makePoint('p2', 'Staff ID login'), async (point) => {
    point.evidence.note = 'got tok-1';
    point.evidence.access_token = 'tok-1';
    return { status: 'ok', findings: ['works'] };
  }, r);
  assert.equal(p.status, 'ok');
  assert.deepEqual(p.findings, ['works']);
  assert.equal(p.evidence.note, 'got [redacted]');
  assert.equal(p.evidence.access_token, '[redacted]');
});

// ---- classification ----

const okTokens = { status: 200, ok: true, data: { access_token: 'a', id_token: 'b' } };
const invalidGrant = { status: 403, ok: false, data: { error: 'invalid_grant' } };
const mfaRequired = { status: 403, ok: false, data: { error: 'mfa_required', mfa_token: 'm' } };
const challengeOk = { status: 200, ok: true, data: { challenge_type: 'oob', oob_code: 'o' } };

test('classifyP1 is ok when the emailed code gives tokens', () => {
  const r = classifyP1({ plainLogin: okTokens, mfaLogin: mfaRequired, challenge: challengeOk, verify: okTokens });
  assert.equal(r.status, 'ok');
  assert.ok(r.findings.some((f) => /30 days/.test(f)));
});

test('classifyP1 is partial when the code was sent but not entered', () => {
  const r = classifyP1({ plainLogin: okTokens, mfaLogin: mfaRequired, challenge: challengeOk, verify: null });
  assert.equal(r.status, 'partial');
  assert.ok(r.findings.includes('code sent, not entered'));
});

test('classifyP1 is ng when login does not ask for the second step', () => {
  const r = classifyP1({ plainLogin: okTokens, mfaLogin: okTokens, challenge: null, verify: null });
  assert.equal(r.status, 'ng');
});

test('classifyP1 is ng when the challenge gives no oob_code or the code is rejected', () => {
  const noOob = { status: 400, ok: false, data: { error: 'unsupported_challenge_type' } };
  assert.equal(classifyP1({ plainLogin: okTokens, mfaLogin: mfaRequired, challenge: noOob, verify: null }).status, 'ng');
  assert.equal(
    classifyP1({ plainLogin: okTokens, mfaLogin: mfaRequired, challenge: challengeOk, verify: invalidGrant }).status,
    'ng',
  );
});

test('classifyP1 is partial when email delivery is skipped but MFA was asked', () => {
  const r = classifyP1({ plainLogin: okTokens, mfaLogin: mfaRequired, challenge: null, verify: null, emailSkipped: true });
  assert.equal(r.status, 'partial');
  assert.ok(r.findings.some((f) => /--mfa-email/.test(f)));
  const ng = classifyP1({ plainLogin: okTokens, mfaLogin: okTokens, challenge: null, verify: null, emailSkipped: true });
  assert.equal(ng.status, 'ng');
});

test('classifyP1 is partial when the user without MFA flag gets no tokens', () => {
  const r = classifyP1({ plainLogin: mfaRequired, mfaLogin: mfaRequired, challenge: challengeOk, verify: okTokens });
  assert.equal(r.status, 'partial');
});

test('classifyP2 is ok for tokens on good password and invalid_grant on bad', () => {
  assert.equal(classifyP2({ goodLogin: okTokens, badLogin: invalidGrant }).status, 'ok');
});

test('classifyP2 is ng when the good login fails and partial on odd bad-login error', () => {
  assert.equal(classifyP2({ goodLogin: invalidGrant, badLogin: invalidGrant }).status, 'ng');
  const odd = { status: 401, ok: false, data: { error: 'unauthorized' } };
  assert.equal(classifyP2({ goodLogin: okTokens, badLogin: odd }).status, 'partial');
});

test('classifyP3 covers created+login, created only and not possible', () => {
  const created = { status: 201, ok: true, data: { user_id: 'auth0|1' } };
  const rejected = { status: 400, ok: false, data: { message: 'Missing required property: email' } };
  const a = classifyP3({ mainCreate: rejected, flexCreate: created, flexLogin: okTokens });
  assert.equal(a.status, 'ok');
  assert.ok(a.findings.some((f) => /no email/i.test(f)));
  assert.equal(classifyP3({ mainCreate: created, mainLogin: invalidGrant }).status, 'partial');
  assert.equal(classifyP3({ mainCreate: rejected, flexCreate: rejected }).status, 'ng');
});

test('classifyP4 needs user, IP and time on each failed-login event', () => {
  const ev = { type: 'fp', date: '2026-12-17T01:00:00Z', ip: '203.0.113.x', user_name: 'trial-log-01' };
  assert.equal(classifyP4({ failedAttempts: 2, events: [ev, ev] }).status, 'ok');
  assert.equal(classifyP4({ failedAttempts: 2, events: [ev] }).status, 'partial');
  assert.equal(classifyP4({ failedAttempts: 2, events: [{ ...ev, ip: null }, ev] }).status, 'partial');
  assert.equal(classifyP4({ failedAttempts: 2, events: [] }).status, 'ng');
});

test('classifyP4 reports whether Log Streams are available', () => {
  const r = classifyP4({ failedAttempts: 1, events: [], logStreams: { status: 200, ok: true, data: [] } });
  assert.ok(r.findings.some((f) => /Log Streams API available/.test(f)));
  const r2 = classifyP4({ failedAttempts: 1, events: [], logStreams: { status: 403, ok: false, data: {} } });
  assert.ok(r2.findings.some((f) => /Log Streams API returned 403/.test(f)));
});

test('classifyP5 is ok when the limit applies, blocks, unblocks and is restored', () => {
  const r = classifyP5({
    before: { max_attempts: 10, mode: 'count_per_identifier_and_ip' },
    after: { max_attempts: 3 },
    blockedLogin: { status: 429, ok: false, data: { error: 'too_many_attempts' } },
    unblock: { status: 204, ok: true, data: null },
    loginAfterUnblock: okTokens,
    restored: true,
  });
  assert.equal(r.status, 'ok');
  assert.ok(r.findings.some((f) => /user \+ IP/.test(f)));
});

test('classifyP5 is partial when the block is not seen and ng when the limit does not change', () => {
  const base = { before: { max_attempts: 10 }, after: { max_attempts: 3 }, restored: true };
  assert.equal(classifyP5({ ...base, blockedLogin: okTokens }).status, 'partial');
  assert.equal(classifyP5({ ...base, after: { max_attempts: 10 } }).status, 'ng');
});

test('classifyP5 flags a failed restore', () => {
  const r = classifyP5({
    before: { max_attempts: 10 },
    after: { max_attempts: 3 },
    blockedLogin: { status: 401, ok: false, data: { error: 'unauthorized' } },
    unblock: { status: 204, ok: true },
    loginAfterUnblock: okTokens,
    restored: false,
  });
  assert.equal(r.status, 'partial');
  assert.ok(r.findings.some((f) => /restore/i.test(f)));
});

test('classifyP6 compares bulk import with single creates', () => {
  const single = { count: 20, created: 20, ms: 10_000, rateLimited: 0 };
  assert.equal(classifyP6({ bulk: { requested: 4000, inserted: 4000, failed: 0, ms: 60_000 }, single }).status, 'ok');
  assert.equal(classifyP6({ bulk: { requested: 4000, inserted: 3000, failed: 1000, ms: 1 }, single }).status, 'partial');
  assert.equal(classifyP6({ bulk: { requested: 4000, inserted: 0, failed: 4000, ms: 1 }, single }).status, 'ng');
  const r = classifyP6({ bulk: { requested: 10, inserted: 10, failed: 0, ms: 2000 }, single });
  assert.ok(r.findings.some((f) => /500 ms\/user/.test(f)));
});

// ---- CLI and summary ----

test('parseCliArgs reads --only and --bulk with defaults', () => {
  assert.deepEqual(parseCliArgs([]), {
    only: null,
    bulk: 4000,
    mfaEmail: null,
    otpFile: null,
    otpTimeoutSec: 300,
    logWaitSec: 60,
  });
  const a = parseCliArgs(['--only', 'P1, p3', '--bulk', '50', '--mfa-email', 'me@example.com', '--otp-file', 'tmp/otp.txt']);
  assert.deepEqual(a.only, ['p1', 'p3']);
  assert.equal(a.bulk, 50);
  assert.equal(a.mfaEmail, 'me@example.com');
  assert.equal(a.otpFile, 'tmp/otp.txt');
});

test('waitForOtpFile returns the 6-digit code once the file has one', async () => {
  const reads = [null, 'not yet', ' 123456\n'];
  let i = 0;
  let t = 0;
  const code = await waitForOtpFile('otp.txt', {
    readFile: () => {
      const v = reads[Math.min(i, reads.length - 1)];
      i += 1;
      if (v === null) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return v;
    },
    sleep: async (ms) => {
      t += ms;
    },
    now: () => t,
    intervalMs: 5000,
    timeoutMs: 480_000,
  });
  assert.equal(code, '123456');
  assert.equal(t, 10_000);
});

test('waitForOtpFile returns null after the timeout', async () => {
  let t = 0;
  const code = await waitForOtpFile('otp.txt', {
    readFile: () => '12345',
    sleep: async (ms) => {
      t += ms;
    },
    now: () => t,
    intervalMs: 5000,
    timeoutMs: 20_000,
  });
  assert.equal(code, null);
  assert.ok(t >= 20_000 && t <= 25_000);
});

test('parseCliArgs rejects unknown points and bad bulk sizes', () => {
  assert.throws(() => parseCliArgs(['--only', 'p7']), /p7/);
  assert.throws(() => parseCliArgs(['--bulk', '0']), /bulk/);
  assert.throws(() => parseCliArgs(['--bulk', 'abc']), /bulk/);
  assert.throws(() => parseCliArgs(['--bulk', '100001']), /bulk/);
});

test('formatSummary prints one line per point with status and first finding', () => {
  const lines = formatSummary([
    { id: 'p1', title: 'Email code', status: 'partial', findings: ['code sent, not entered'] },
    { id: 'p2', title: 'Staff ID login', status: 'error', findings: [], error: 'boom' },
  ]);
  assert.deepEqual(lines, ['P1 partial Email code - code sent, not entered', 'P2 error   Staff ID login - boom']);
});

test('pickTrialResources only selects resources with the trial prefix', () => {
  const picked = pickTrialResources({
    clients: [{ client_id: 'c1', name: `${PREFIX}app` }, { client_id: 'c2', name: 'Prod App' }],
    connections: [{ id: 'k1', name: `${PREFIX}db` }, { id: 'k2', name: 'Username-Password-Authentication' }],
    actions: [{ id: 'a1', name: `${PREFIX}mfa` }, { id: 'a2', name: 'other' }],
    bindings: [
      { id: 'b1', display_name: `${PREFIX}mfa`, action: { id: 'a1', name: `${PREFIX}mfa` } },
      { id: 'b2', display_name: 'other', action: { id: 'a2', name: 'other' } },
    ],
  });
  assert.deepEqual(picked.clients.map((c) => c.client_id), ['c1']);
  assert.deepEqual(picked.connections.map((c) => c.id), ['k1']);
  assert.deepEqual(picked.actions.map((a) => a.id), ['a1']);
  assert.deepEqual(picked.keepBindings.map((b) => b.id), ['b2']);
  assert.equal(picked.removeBindings.length, 1);
});

// ---- mocked point run ----

test('runP2 logs in by staff ID and records no secrets', async () => {
  const { client } = newClient([
    (c) => (c.path === '/api/v2/users' && c.method === 'POST' ? json(201, { user_id: 'auth0|s1', username: c.body.username }) : null),
  ]);
  // Remember the password the setup sends, then accept only that one.
  let created = null;
  const origFetch = client.fetch;
  client.fetch = async (url, init) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (body && new URL(url).pathname === '/api/v2/users') created = body;
    if (body?.grant_type?.endsWith('password-realm')) {
      return body.password === created.password && body.username === 'trial-staff-01'
        ? json(200, { access_token: 'at-1', id_token: 'it-1' })
        : json(403, { error: 'invalid_grant', error_description: 'Wrong username or password.' });
    }
    return origFetch(url, init);
  };
  const redactor = client.redactor;
  const ctx = { client, redactor, app: { client_id: 'app1' }, connection: { id: 'con_1', name: 'shisetsu-trial-db' } };
  const point = await runPoint(makePoint('p2', 'Staff ID login'), (p) => runP2(ctx, p), redactor);
  assert.equal(point.status, 'ok');
  assert.equal(created.username, 'trial-staff-01');
  assert.equal(created.connection, 'shisetsu-trial-db');
  const text = JSON.stringify(point);
  assert.ok(!text.includes(created.password));
  assert.ok(!text.includes('at-1'));
  assert.ok(!text.includes('mgmt-token-abc'));
});

test('runP1 verifies the code from --otp-file and records no code or tokens', async () => {
  const passwords = {};
  let verifyBody = null;
  const { client } = newClient([
    (c) => (c.path === '/api/v2/guardian/factors/email' ? json(200, { enabled: true }) : null),
    (c) => (c.path === '/api/v2/actions/actions' && c.method === 'GET' ? json(200, { actions: [] }) : null),
    (c) => (c.path === '/api/v2/actions/actions' && c.method === 'POST' ? json(201, { id: 'act1' }) : null),
    (c) => (c.path === '/api/v2/actions/actions/act1' ? json(200, { id: 'act1', status: 'built' }) : null),
    (c) => (c.path === '/api/v2/actions/actions/act1/deploy' ? json(200, {}) : null),
    (c) => (c.path === '/api/v2/actions/triggers/post-login/bindings' ? json(200, { bindings: [] }) : null),
    (c) => {
      if (c.path !== '/api/v2/users' || c.method !== 'POST') return null;
      passwords[c.body.username] = c.body.password;
      return json(201, { user_id: `auth0|${c.body.username}` });
    },
    (c) => {
      if (!c.body?.grant_type?.endsWith('password-realm')) return null;
      if (c.body.password !== passwords[c.body.username]) return json(403, { error: 'invalid_grant' });
      return c.body.username === 'trial-mfa-01'
        ? json(403, { error: 'mfa_required', mfa_token: 'mfa-tok-1' })
        : json(200, { access_token: 'at-plain', id_token: 'it-plain' });
    },
    (c) =>
      c.path === '/mfa/authenticators'
        ? json(200, [{ id: 'email|dev_1', authenticator_type: 'oob', oob_channel: 'email', active: true }])
        : null,
    (c) => (c.path === '/mfa/challenge' ? json(200, { challenge_type: 'oob', oob_code: 'oob-xyz' }) : null),
    (c) => {
      if (c.body?.grant_type !== 'http://auth0.com/oauth/grant-type/mfa-oob') return null;
      verifyBody = c.body;
      return c.body.binding_code === '654321'
        ? json(200, { access_token: 'at-mfa', id_token: 'it-mfa' })
        : json(403, { error: 'invalid_grant' });
    },
  ]);
  const ctx = {
    client,
    redactor: client.redactor,
    app: { client_id: 'app1' },
    connection: { id: 'con_1', name: 'shisetsu-trial-db' },
    args: { mfaEmail: 'me@example.com', otpFile: 'otp.txt', otpTimeoutSec: 300 },
    waitForOtp: async () => '654321',
  };
  const point = await runPoint(makePoint('p1', 'Email 2-step code'), (p) => runP1(ctx, p), client.redactor);
  assert.equal(point.status, 'ok');
  assert.equal(verifyBody.oob_code, 'oob-xyz');
  assert.equal(verifyBody.mfa_token, 'mfa-tok-1');
  const text = JSON.stringify(point);
  for (const secret of ['654321', 'oob-xyz', 'mfa-tok-1', 'at-mfa', 'at-plain', ...Object.values(passwords)]) {
    assert.ok(!text.includes(secret), `leaked ${secret}`);
  }
});

test('runP1 is partial when no code arrives in the otp file', async () => {
  const { client } = newClient([
    (c) => (c.path === '/api/v2/guardian/factors/email' ? json(200, { enabled: true }) : null),
    (c) =>
      c.path === '/api/v2/actions/actions' && c.method === 'GET'
        ? json(200, { actions: [{ id: 'act1', name: 'shisetsu-trial-mfa' }] })
        : null,
    (c) => (c.path === '/api/v2/actions/actions/act1' && c.method === 'PATCH' ? json(200, {}) : null),
    (c) => (c.path === '/api/v2/actions/actions/act1' ? json(200, { id: 'act1', status: 'built' }) : null),
    (c) => (c.path === '/api/v2/actions/actions/act1/deploy' ? json(200, {}) : null),
    (c) =>
      c.path === '/api/v2/actions/triggers/post-login/bindings'
        ? json(200, { bindings: [{ id: 'b1', action: { id: 'act1' } }] })
        : null,
    (c) => (c.path === '/api/v2/users' && c.method === 'POST' ? json(201, { user_id: 'auth0|x' }) : null),
    (c) => {
      if (!c.body?.grant_type?.endsWith('password-realm')) return null;
      return c.body.username === 'trial-mfa-01'
        ? json(403, { error: 'mfa_required', mfa_token: 'mfa-tok-2' })
        : json(200, { access_token: 'a1', id_token: 'b1' });
    },
    (c) =>
      c.path === '/mfa/authenticators'
        ? json(200, [{ id: 'email|dev_1', authenticator_type: 'oob', oob_channel: 'email' }])
        : null,
    (c) => (c.path === '/mfa/challenge' ? json(200, { oob_code: 'oob-2' }) : null),
  ]);
  const ctx = {
    client,
    redactor: client.redactor,
    app: { client_id: 'app1' },
    connection: { id: 'con_1', name: 'shisetsu-trial-db' },
    args: { mfaEmail: 'me@example.com', otpFile: 'otp.txt', otpTimeoutSec: 300 },
    waitForOtp: async () => null,
  };
  const point = await runPoint(makePoint('p1', 'Email 2-step code'), (p) => runP1(ctx, p), client.redactor);
  assert.equal(point.status, 'partial');
  assert.ok(point.findings.includes('code sent, not entered'));
  assert.equal(point.evidence.codeSource, 'otp-file timeout');
});
