import test from 'node:test';
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import {
  Auth0Client,
  Redactor,
  TEST_ACCOUNTS,
  DEFAULT_CONNECTION,
  usernameOf,
  missingSetupEnv,
  loadSetupConfig,
  parseSetupArgs,
  buildConnectionOptions,
  buildBruteForcePayload,
  mergeGrantTypes,
  buildUserBody,
  runSetup,
} from './lib.mjs';

const { Response } = globalThis;
const PASSWORD = 'Sup3r-Secret-Pw!42';
const REALM = 'http://auth0.com/oauth/grant-type/password-realm';

const ENV = {
  AUTH0_DOMAIN: 'https://demo.jp.auth0.com/',
  AUTH0_MGMT_CLIENT_ID: 'mgmt-id',
  AUTH0_MGMT_CLIENT_SECRET: 'mgmt-secret-value',
  AUTH0_CLIENT_ID: 'app-id',
};

// Stateful in-memory Auth0 tenant behind a fake fetch.
function fakeTenant({ connections = [], app, brute, users = [] } = {}) {
  const state = {
    connections: [...connections],
    app: app ?? { client_id: 'app-id', token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code'] },
    brute: brute ?? { enabled: true, max_attempts: 10, mode: 'count_per_identifier', shields: ['block', 'user_notification'] },
    users: [...users],
    calls: [],
    nextId: 1,
  };
  const json = (status, data) =>
    new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (urlText, init = {}) => {
    const url = new URL(urlText);
    const method = init.method ?? 'GET';
    const path = url.pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.calls.push({ method, path, body, query: Object.fromEntries(url.searchParams) });
    if (path === '/oauth/token') return json(200, { access_token: 'mgmt-token-abc', expires_in: 3600 });
    if (path === '/api/v2/connections' && method === 'GET') {
      const name = url.searchParams.get('name');
      return json(200, state.connections.filter((c) => c.name === name));
    }
    if (path === '/api/v2/connections' && method === 'POST') {
      const conn = { id: `con_${state.nextId++}`, ...body };
      state.connections.push(conn);
      return json(201, conn);
    }
    let m = /^\/api\/v2\/connections\/([^/]+)\/clients$/.exec(path);
    if (m) return json(204, null);
    m = /^\/api\/v2\/connections\/([^/]+)$/.exec(path);
    if (m && method === 'PATCH') {
      const conn = state.connections.find((c) => c.id === m[1]);
      conn.options = body.options;
      return json(200, conn);
    }
    if (/^\/api\/v2\/clients\//.test(path)) {
      if (method === 'GET') return json(200, state.app);
      Object.assign(state.app, body);
      return json(200, state.app);
    }
    if (path === '/api/v2/attack-protection/brute-force-protection') {
      if (method === 'GET') return json(200, state.brute);
      Object.assign(state.brute, body);
      return json(200, state.brute);
    }
    if (path === '/api/v2/users' && method === 'POST') {
      if (state.users.some((u) => u.username === body.username)) return json(409, { message: 'exists' });
      const user = {
        user_id: `auth0|${state.nextId++}`,
        username: body.username,
        email: body.email,
        identities: [{ connection: body.connection }],
        body,
      };
      state.users.push(user);
      return json(201, user);
    }
    if (path === '/api/v2/users' && method === 'GET') {
      const username = /username:"([^"]+)"/.exec(url.searchParams.get('q'))[1];
      return json(200, state.users.filter((u) => u.username === username));
    }
    m = /^\/api\/v2\/users\/(.+)$/.exec(path);
    if (m && method === 'PATCH') {
      const user = state.users.find((u) => u.user_id === decodeURIComponent(m[1]));
      user.patches = [...(user.patches ?? []), body];
      return json(200, user);
    }
    return json(404, { message: `unexpected ${method} ${path}` });
  };
  return { state, fetch };
}

function makeClient(fetch) {
  return new Auth0Client({
    domain: 'demo.jp.auth0.com',
    clientId: 'mgmt-id',
    clientSecret: 'mgmt-secret-value',
    fetch,
    sleep: async () => {},
    redactor: new Redactor(),
  });
}

const CONFIG = {
  domain: 'demo.jp.auth0.com',
  mgmtClientId: 'mgmt-id',
  mgmtClientSecret: 'mgmt-secret-value',
  appClientId: 'app-id',
  connection: DEFAULT_CONNECTION,
  testPassword: PASSWORD,
};

async function setup({ users = false, tenant = fakeTenant() } = {}) {
  const lines = [];
  const client = makeClient(tenant.fetch);
  const results = await runSetup(CONFIG, { client, users, log: (l) => lines.push(l) });
  return { tenant, lines, results };
}

test('usernameOf lowercases the employee code and keeps dashes', () => {
  assert.equal(usernameOf('T-STAFF-01'), 't-staff-01');
  assert.equal(usernameOf(' T-HQ-01 '), 't-hq-01');
});

test('missingSetupEnv lists names only and needs the password only with --users', () => {
  assert.deepEqual(missingSetupEnv({}), ['AUTH0_DOMAIN', 'AUTH0_MGMT_CLIENT_ID', 'AUTH0_MGMT_CLIENT_SECRET', 'AUTH0_CLIENT_ID']);
  assert.deepEqual(missingSetupEnv(ENV), []);
  assert.deepEqual(missingSetupEnv(ENV, { users: true }), ['SEED_TEST_PASSWORD']);
});

test('loadSetupConfig throws a message with variable names and no values', () => {
  const env = { ...ENV, AUTH0_MGMT_CLIENT_SECRET: '' };
  assert.throws(
    () => loadSetupConfig({ env, users: true, exists: () => false }),
    (e) => {
      assert.match(e.message, /AUTH0_MGMT_CLIENT_SECRET, SEED_TEST_PASSWORD/);
      for (const v of Object.values(ENV)) assert.ok(!e.message.includes(v));
      return true;
    },
  );
});

test('loadSetupConfig loads the env file, normalizes the domain and defaults the connection', () => {
  const env = { ...ENV };
  let loaded = null;
  const cfg = loadSetupConfig({ envFile: 'x/.env', env, exists: () => true, loadEnvFile: (f) => (loaded = f) });
  assert.equal(loaded, 'x/.env');
  assert.equal(cfg.domain, 'demo.jp.auth0.com');
  assert.equal(cfg.connection, 'shisetsu-users');
  assert.equal(cfg.testPassword, null);
  const custom = loadSetupConfig({ env: { ...ENV, AUTH0_CONNECTION: 'real-db' }, exists: () => false });
  assert.equal(custom.connection, 'real-db');
});

test('parseSetupArgs accepts only --users', () => {
  assert.deepEqual(parseSetupArgs([]), { users: false });
  assert.deepEqual(parseSetupArgs(['--users']), { users: true });
  assert.throws(() => parseSetupArgs(['--all']), /Unknown argument/);
});

test('connection payload: no sign-up, username required, email optional, dash allowed', () => {
  const o = buildConnectionOptions();
  assert.equal(o.disable_signup, true);
  assert.equal(o.attributes.username.signup.status, 'required');
  assert.equal(o.attributes.username.profile_required, true);
  assert.equal(o.attributes.email.signup.status, 'optional');
  assert.equal(o.attributes.email.profile_required, false);
  assert.equal(o.attributes.email.identifier.active, false);
  assert.equal(o.attributes.username.validation.allowed_types.email, false);
});

test('brute-force payload is enabled, 10 attempts, per user + IP, block only', () => {
  assert.deepEqual(buildBruteForcePayload(), {
    enabled: true,
    max_attempts: 10,
    mode: 'count_per_identifier_and_ip',
    shields: ['block'],
  });
});

test('mergeGrantTypes keeps existing grants and adds password and password-realm once', () => {
  assert.deepEqual(mergeGrantTypes(['authorization_code']), ['authorization_code', 'password', REALM]);
  assert.deepEqual(mergeGrantTypes(['password', REALM]), ['password', REALM]);
});

test('buildUserBody uses lowercase username and sets email only when the account has one', () => {
  const withEmail = buildUserBody(TEST_ACCOUNTS[0], { connection: 'c', password: 'p' });
  assert.equal(withEmail.username, 't-hq-01');
  assert.equal(withEmail.email, 't-hq-01@example.com');
  assert.equal(withEmail.email_verified, true);
  const staff = buildUserBody(TEST_ACCOUNTS[3], { connection: 'c', password: 'p' });
  assert.equal(staff.username, 't-staff-01');
  assert.ok(!('email' in staff));
});

test('first run creates connection, updates app and brute-force; password never printed', async () => {
  const { tenant, lines, results } = await setup({ users: true });
  assert.equal(tenant.state.connections.length, 1);
  const created = tenant.state.connections[0];
  assert.equal(created.name, 'shisetsu-users');
  assert.equal(created.strategy, 'auth0');
  assert.equal(created.options.disable_signup, true);
  assert.equal(created.options.attributes.username.signup.status, 'required');
  assert.equal(created.options.attributes.email.signup.status, 'optional');
  assert.deepEqual(results.map((r) => r.status), ['created', 'updated', 'updated', 'created', 'created', 'created', 'created']);
  assert.deepEqual(tenant.state.app.grant_types, ['authorization_code', 'password', REALM]);
  assert.equal(tenant.state.app.token_endpoint_ip_header_trusted, true);
  assert.equal(tenant.state.brute.max_attempts, 10);
  assert.deepEqual(tenant.state.brute.shields, ['block']);
  assert.equal(tenant.state.users.length, 4);
  const staff = tenant.state.users.find((u) => u.username === 't-staff-01');
  assert.ok(!('email' in staff.body));
  const out = lines.join('\n');
  for (const secret of [PASSWORD, 'mgmt-secret-value', 'mgmt-token-abc']) assert.ok(!out.includes(secret), 'secret leaked');
});

test('second run is idempotent: no duplicates, connection and users updated in place', async () => {
  const first = await setup({ users: true });
  const { tenant, results, lines } = await setup({ users: true, tenant: first.tenant });
  assert.equal(tenant.state.connections.length, 1);
  assert.equal(tenant.state.users.length, 4);
  assert.deepEqual(results.map((r) => r.status), ['updated', 'ok', 'ok', 'updated', 'updated', 'updated', 'updated']);
  const posts = tenant.state.calls.filter((c) => c.method === 'POST' && c.path === '/api/v2/connections');
  assert.equal(posts.length, 1);
  const hq = tenant.state.users.find((u) => u.username === 't-hq-01');
  assert.equal(hq.patches[0].password, PASSWORD);
  assert.ok(!lines.join('\n').includes(PASSWORD));
});

test('existing connection with other options is patched, keeping unrelated options', async () => {
  const tenant = fakeTenant({
    connections: [{ id: 'con_old', name: 'shisetsu-users', strategy: 'auth0', options: { password_policy: 'good', disable_signup: false } }],
  });
  const { results } = await setup({ tenant });
  assert.equal(results[0].status, 'updated');
  const conn = tenant.state.connections[0];
  assert.equal(conn.options.password_policy, 'good');
  assert.equal(conn.options.disable_signup, true);
});

test('brute-force already correct is reported ok and not patched', async () => {
  const tenant = fakeTenant({
    brute: { enabled: true, max_attempts: 10, mode: 'count_per_identifier_and_ip', shields: ['block'] },
  });
  const { results } = await setup({ tenant });
  assert.equal(results[2].status, 'ok');
  assert.ok(!tenant.state.calls.some((c) => c.method === 'PATCH' && c.path.includes('brute-force')));
});

test('public app is rejected with a clear message', async () => {
  const tenant = fakeTenant({ app: { client_id: 'app-id', token_endpoint_auth_method: 'none', grant_types: [] } });
  await assert.rejects(() => setup({ tenant }), /public app/);
});

test('without --users no user is created', async () => {
  const { tenant } = await setup({ users: false });
  assert.equal(tenant.state.users.length, 0);
  assert.ok(!tenant.state.calls.some((c) => c.path === '/api/v2/users'));
});
