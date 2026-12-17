// Runs the six Auth0 login checks for ticket #22224 and writes docs/auth0-trial/result.json.
// Usage: node scripts/auth0-trial/run.mjs [--only p1,p2] [--bulk 4000] [--mfa-email you@x.com]
//        [--otp-file path] [--otp-timeout 300] [--log-wait 60]
// Trial tenant only: do NOT run against the customer's real tenant
// (it creates ~4,000 trial users, lowers the lockout count to 3, and enables email MFA).
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Blob } from 'node:buffer';
import { createInterface } from 'node:readline/promises';
import process from 'node:process';
import console from 'node:console';
import {
  APP_NAME,
  DB_CONNECTION,
  NOEMAIL_CONNECTION,
  ACTION_NAME,
  USER_PREFIX,
  GRANT_PASSWORD_REALM,
  GRANT_MFA_OOB,
  GRANT_MFA_OTP,
  Auth0Client,
  Redactor,
  loadConfig,
  listAll,
  randomPassword,
  buildImportUsers,
  chunkByBytes,
  summarizeResponse,
  maskIp,
  hasTokens,
  waitForOtpFile,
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
} from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const APP_GRANTS = ['password', GRANT_PASSWORD_REALM, 'refresh_token', GRANT_MFA_OOB, GRANT_MFA_OTP];

// Main database connection: username login, no self sign-up, usernames like T-STAFF-01.
const DB_OPTIONS = {
  requires_username: true,
  disable_signup: true,
  brute_force_protection: true,
  validation: { username: { min: 1, max: 64 } },
};

const USERNAME_ATTRIBUTE = {
  identifier: { active: true },
  profile_required: true,
  signup: { status: 'required' },
  validation: { min_length: 1, max_length: 64, allowed_types: { email: false, phone_number: false } },
};

// Flexible identifiers variants for a connection that allows users without email. Tried in order.
const NOEMAIL_VARIANTS = [
  {
    name: 'username only',
    options: { disable_signup: true, brute_force_protection: true, attributes: { username: USERNAME_ATTRIBUTE } },
  },
  {
    name: 'username + optional email',
    options: {
      disable_signup: true,
      brute_force_protection: true,
      attributes: {
        username: USERNAME_ATTRIBUTE,
        email: {
          identifier: { active: false },
          profile_required: false,
          signup: { status: 'optional', verification: { active: false } },
        },
      },
    },
  },
];

// Post-login Action: ask for 2-step only for users flagged mfa_required, only on the trial app.
const ACTION_CODE = [
  'exports.onExecutePostLogin = async (event, api) => {',
  `  if (event.client.name !== '${APP_NAME}') return;`,
  '  if (event.user.app_metadata && event.user.app_metadata.mfa_required) {',
  "    api.multifactor.enable('any', { allowRememberBrowser: false });",
  '  }',
  '};',
  '',
].join('\n');

// ---- setup ----

export async function ensureApp(client) {
  const all = await listAll(client, '/api/v2/clients', { query: { fields: 'client_id,name', include_fields: true } });
  const existing = all.find((c) => c.name === APP_NAME);
  const body = { app_type: 'native', grant_types: APP_GRANTS, token_endpoint_auth_method: 'none', oidc_conformant: true };
  if (existing) {
    await client.mgmt('PATCH', `/api/v2/clients/${existing.client_id}`, { body });
    return { client_id: existing.client_id, reused: true };
  }
  const res = await client.mgmt('POST', '/api/v2/clients', { body: { name: APP_NAME, is_first_party: true, ...body } });
  client.redactor.add(res.data?.client_secret);
  return { client_id: res.data.client_id, reused: false };
}

// Enables the trial app and the management client on the connection.
// The management client must be enabled too, or POST /api/v2/users is rejected for this connection.
async function enableClients(client, conn, clientIds, notes) {
  const r = await client.mgmt('PATCH', `/api/v2/connections/${conn.id}/clients`, {
    body: clientIds.map((id) => ({ client_id: id, status: true })),
    allow: [400, 403, 404],
  });
  if (r.ok) {
    notes.push(`${conn.name}: app and management client enabled via /connections/{id}/clients`);
    return;
  }
  const current = conn.enabled_clients ?? [];
  const missing = clientIds.filter((id) => !current.includes(id));
  if (missing.length === 0) {
    notes.push(`${conn.name}: app and management client already in enabled_clients`);
    return;
  }
  await client.mgmt('PATCH', `/api/v2/connections/${conn.id}`, { body: { enabled_clients: [...current, ...missing] } });
  notes.push(`${conn.name}: enabled via enabled_clients (/clients endpoint gave ${r.status})`);
}

export async function ensureConnection(client, name, options, appClientId, notes = []) {
  const found = await client.mgmt('GET', '/api/v2/connections', { query: { name, strategy: 'auth0' } });
  let conn = Array.isArray(found.data) ? found.data.find((c) => c.name === name) : null;
  let reused = false;
  if (conn) {
    reused = true;
    const r = await client.mgmt('PATCH', `/api/v2/connections/${conn.id}`, { body: { options } });
    conn = { ...conn, ...r.data };
  } else {
    const r = await client.mgmt('POST', '/api/v2/connections', {
      body: { name, strategy: 'auth0', options, enabled_clients: [appClientId, client.clientId].filter(Boolean) },
    });
    conn = r.data;
  }
  await enableClients(client, conn, [appClientId, client.clientId].filter(Boolean), notes);
  return { id: conn.id, name: conn.name, reused };
}

// Creates the user, or on 409 finds it and sets a fresh password. Password stays in memory.
export async function ensureUser(ctx, { username, email, emailVerified = false, appMetadata, connection }) {
  const { client, redactor } = ctx;
  const conn = connection ?? ctx.connection.name;
  const password = randomPassword();
  redactor.add(password);
  const body = { connection: conn, username, password, email_verified: emailVerified };
  if (email) {
    body.email = email;
    body.verify_email = false;
  }
  if (appMetadata) body.app_metadata = appMetadata;
  const res = await client.mgmt('POST', '/api/v2/users', { body, allow: [409] });
  if (res.ok) return { user_id: res.data.user_id, username, email, password, connection: conn, reused: false };

  const search = await client.mgmt('GET', '/api/v2/users', {
    query: { q: `username:"${username}"`, search_engine: 'v3' },
  });
  const user = (search.data ?? []).find((u) => u.identities?.some((i) => i.connection === conn));
  if (!user) throw new Error(`User ${username} exists but was not found by search (index lag?)`);
  const id = encodeURIComponent(user.user_id);
  await client.mgmt('PATCH', `/api/v2/users/${id}`, { body: { password, connection: conn } });
  const update = { connection: conn, email_verified: emailVerified };
  if (email && email !== user.email) {
    update.email = email;
    update.verify_email = false;
  }
  if (appMetadata) update.app_metadata = appMetadata;
  await client.mgmt('PATCH', `/api/v2/users/${id}`, { body: update });
  return { user_id: user.user_id, username, email, password, connection: conn, reused: true };
}

function login(ctx, user, password = user.password, username = user.username) {
  return ctx.client.passwordRealm({ clientId: ctx.app.client_id, username, password, realm: user.connection });
}

// ---- P1 ----

export async function ensureMfaAction(client) {
  const list = await client.mgmt('GET', '/api/v2/actions/actions', { query: { actionName: ACTION_NAME } });
  let action = (list.data?.actions ?? []).find((a) => a.name === ACTION_NAME);
  const info = { reused: Boolean(action) };
  if (action) {
    await client.mgmt('PATCH', `/api/v2/actions/actions/${action.id}`, { body: { code: ACTION_CODE } });
  } else {
    const base = { name: ACTION_NAME, code: ACTION_CODE, supported_triggers: [{ id: 'post-login', version: 'v3' }] };
    let res = await client.mgmt('POST', '/api/v2/actions/actions', { body: { ...base, runtime: 'node22' }, allow: [400] });
    info.runtime = 'node22';
    if (!res.ok) {
      info.node22Error = summarizeResponse(res);
      res = await client.mgmt('POST', '/api/v2/actions/actions', { body: { ...base, runtime: 'node18' } });
      info.runtime = 'node18';
    }
    action = res.data;
  }
  // Wait for the build before deploy.
  for (let i = 0; i < 30; i += 1) {
    const r = await client.mgmt('GET', `/api/v2/actions/actions/${action.id}`);
    info.status = r.data?.status;
    if (info.status === 'built') break;
    if (info.status === 'failed') throw new Error('Action build failed');
    await client.sleep(1000);
  }
  await client.mgmt('POST', `/api/v2/actions/actions/${action.id}/deploy`);
  const b = await client.mgmt('GET', '/api/v2/actions/triggers/post-login/bindings');
  const bindings = b.data?.bindings ?? [];
  info.alreadyBound = bindings.some((x) => x.action?.id === action.id);
  if (!info.alreadyBound) {
    await client.mgmt('PATCH', '/api/v2/actions/triggers/post-login/bindings', {
      body: {
        bindings: [
          ...bindings.map((x) => ({ ref: { type: 'binding_id', value: x.id }, display_name: x.display_name })),
          { ref: { type: 'action_id', value: action.id }, display_name: ACTION_NAME },
        ],
      },
    });
  }
  info.id = action.id;
  return info;
}

function removeFile(path) {
  try {
    unlinkSync(path);
  } catch {
    // Not there.
  }
}

async function promptCode(timeoutSec) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`Enter the 6-digit code from the email (${timeoutSec}s): `, {
      signal: globalThis.AbortSignal.timeout(timeoutSec * 1000),
    });
    const code = answer.trim();
    return /^\d{6}$/.test(code) ? code : null;
  } catch {
    return null;
  } finally {
    rl.close();
  }
}

// Gets the emailed code from --otp-file, else a TTY prompt. Returns null if none.
async function readCode(ctx, point) {
  const { args } = ctx;
  if (args.otpFile) {
    const path = resolve(args.otpFile);
    console.log(`OTP_WAITING ${path}`);
    const code = await (ctx.waitForOtp ?? waitForOtpFile)(path, { timeoutMs: 8 * 60_000, intervalMs: 5000 });
    removeFile(path);
    point.evidence.codeSource = code ? 'otp-file' : 'otp-file timeout';
    return code;
  }
  if (ctx.promptCode) {
    const code = await ctx.promptCode(args.otpTimeoutSec);
    point.evidence.codeSource = code ? 'tty' : 'tty timeout or invalid';
    return code;
  }
  point.evidence.codeSource = 'none (no --otp-file, stdin is not a TTY)';
  return null;
}

export async function runP1(ctx, point) {
  const { client, redactor, app, args } = ctx;
  const ev = point.evidence;
  const factor = await client.mgmt('PUT', '/api/v2/guardian/factors/email', {
    body: { enabled: true },
    allow: [400, 403, 404],
  });
  ev.emailFactor = summarizeResponse(factor);
  if (!factor.ok) point.findings.push(`Enabling the email factor failed: ${ev.emailFactor.description ?? factor.status}`);
  ev.action = await ensureMfaAction(client);

  const mfaUser = await ensureUser(ctx, {
    username: `${USER_PREFIX}mfa-01`,
    email: args.mfaEmail ?? `${USER_PREFIX}mfa-01@example.com`,
    emailVerified: true,
    appMetadata: { mfa_required: true },
  });
  const plainUser = await ensureUser(ctx, {
    username: `${USER_PREFIX}nomfa-01`,
    email: `${USER_PREFIX}nomfa-01@example.com`,
    appMetadata: { mfa_required: false },
  });
  const plainLogin = await login(ctx, plainUser);
  const mfaLogin = await login(ctx, mfaUser);
  ev.plainLogin = summarizeResponse(plainLogin);
  ev.mfaLogin = summarizeResponse(mfaLogin);

  const mfaToken = mfaLogin.data?.mfa_token;
  const emailSkipped = !args.mfaEmail;
  let challenge = null;
  let verify = null;
  if (mfaToken && !emailSkipped) {
    redactor.add(mfaToken);
    const auths = await client.request('GET', '/mfa/authenticators', { token: mfaToken });
    const list = Array.isArray(auths.data) ? auths.data : [];
    ev.authenticators = { status: auths.status, items: list.map((a) => ({ type: a.authenticator_type, channel: a.oob_channel, active: a.active })) };
    const emailAuth = list.find((a) => a.authenticator_type === 'oob' && a.oob_channel === 'email');
    if (!emailAuth) {
      // No email authenticator listed: try to enroll one (the enroll call also sends a code).
      const assoc = await client.request('POST', '/mfa/associate', {
        token: mfaToken,
        body: { authenticator_types: ['oob'], oob_channels: ['email'], email: mfaUser.email },
      });
      client.rememberTokens(assoc);
      ev.associate = summarizeResponse(assoc);
      if (assoc.ok && assoc.data?.oob_code) challenge = assoc;
    }
    if (!challenge) {
      const body = { client_id: app.client_id, mfa_token: mfaToken, challenge_type: 'oob' };
      if (emailAuth) body.authenticator_id = emailAuth.id;
      challenge = await client.request('POST', '/mfa/challenge', { body });
      client.rememberTokens(challenge);
    }
    ev.challenge = summarizeResponse(challenge);
    const oobCode = challenge.data?.oob_code;
    if (oobCode) {
      const code = await readCode(ctx, point);
      if (code) {
        redactor.add(code);
        verify = await client.request('POST', '/oauth/token', {
          body: { grant_type: GRANT_MFA_OOB, client_id: app.client_id, mfa_token: mfaToken, oob_code: oobCode, binding_code: code },
        });
        client.rememberTokens(verify);
        ev.verify = summarizeResponse(verify);
      }
    }
  }
  return classifyP1({ plainLogin, mfaLogin, challenge, verify, emailSkipped });
}

// ---- P2 ----

export async function runP2(ctx, point) {
  const ev = point.evidence;
  const user = await ensureUser(ctx, {
    username: `${USER_PREFIX}staff-01`,
    email: `${USER_PREFIX}staff-01@example.com`,
  });
  ev.username = user.username;
  const goodLogin = await login(ctx, user);
  const badLogin = await login(ctx, user, randomPassword());
  ev.goodLogin = summarizeResponse(goodLogin);
  ev.badLogin = summarizeResponse(badLogin);
  // Staff IDs are written like T-STAFF-01; check if login is case-insensitive.
  const upper = await login(ctx, user, user.password, user.username.toUpperCase());
  ev.upperCaseLogin = summarizeResponse(upper);
  const result = classifyP2({ goodLogin, badLogin });
  result.findings.push(`Upper-case username login: ${hasTokens(upper) ? 'works' : 'fails'}.`);
  return result;
}

// ---- P3 ----

export async function runP3(ctx, point) {
  const { client, redactor, connection } = ctx;
  const ev = point.evidence;
  const username = `${USER_PREFIX}noemail-${ctx.runId}`;
  const pass = randomPassword();
  redactor.add(pass);
  const user = { username, password: pass, connection: connection.name };

  const mainCreate = await client.mgmt('POST', '/api/v2/users', {
    body: { connection: connection.name, username, password: pass },
    allow: [400, 409],
  });
  ev.mainCreate = summarizeResponse(mainCreate);
  let mainLogin = null;
  if (mainCreate.ok) {
    mainLogin = await login(ctx, user);
    ev.mainLogin = summarizeResponse(mainLogin);
  }

  ev.flexVariants = [];
  let flexConn = null;
  for (const v of NOEMAIL_VARIANTS) {
    try {
      flexConn = await ensureConnection(client, NOEMAIL_CONNECTION, v.options, ctx.app.client_id, []);
      ev.flexVariants.push({ name: v.name, ok: true });
      break;
    } catch (e) {
      ev.flexVariants.push({ name: v.name, ok: false, error: e.message });
    }
  }
  let flexCreate = null;
  let flexLogin = null;
  if (flexConn) {
    flexCreate = await client.mgmt('POST', '/api/v2/users', {
      body: { connection: flexConn.name, username, password: pass },
      allow: [400, 409],
    });
    ev.flexCreate = summarizeResponse(flexCreate);
    if (flexCreate.ok) {
      flexLogin = await login(ctx, { ...user, connection: flexConn.name });
      ev.flexLogin = summarizeResponse(flexLogin);
    }
  }
  return classifyP3({ mainCreate, mainLogin, flexCreate, flexLogin });
}

// ---- P4 ----

export async function runP4(ctx, point) {
  const { client, args } = ctx;
  const ev = point.evidence;
  const user = await ensureUser(ctx, { username: `${USER_PREFIX}log-01`, email: `${USER_PREFIX}log-01@example.com` });
  const startedAt = Date.now() - 5000;
  const failedAttempts = 2;
  ev.attempts = [];
  for (let i = 0; i < failedAttempts; i += 1) ev.attempts.push(summarizeResponse(await login(ctx, user, randomPassword())));

  // Logs lag: poll until both events show up or the wait ends.
  const deadline = Date.now() + args.logWaitSec * 1000;
  let events = [];
  let typesSeen = [];
  for (;;) {
    const res = await client.mgmt('GET', '/api/v2/logs', {
      query: { q: `user_name:"${user.username}"`, sort: 'date:-1', per_page: 50 },
      allow: [400],
    });
    ev.logQuery = summarizeResponse(res);
    const logs = (Array.isArray(res.data) ? res.data : []).filter((l) => Date.parse(l.date) >= startedAt);
    typesSeen = [...new Set(logs.map((l) => l.type))];
    events = logs.filter((l) => ['f', 'fp', 'fu'].includes(l.type));
    if (events.length >= failedAttempts || Date.now() >= deadline) break;
    await client.sleep(5000);
  }
  ev.logTypesSeen = typesSeen;
  ev.events = events.map((l) => ({
    type: l.type,
    date: l.date,
    ip: maskIp(l.ip),
    user_name: l.user_name ?? null,
    user_id: l.user_id ?? null,
    client_name: l.client_name ?? null,
    description: l.description ?? null,
  }));
  const logStreams = await client.mgmt('GET', '/api/v2/log-streams', { allow: [400, 401, 403, 404] });
  ev.logStreams = summarizeResponse(logStreams);
  return classifyP4({ failedAttempts, events: ev.events, logStreams });
}

// ---- P5 ----

const BFP = '/api/v2/attack-protection/brute-force-protection';

export async function runP5(ctx, point) {
  const { client } = ctx;
  const ev = point.evidence;
  const user = await ensureUser(ctx, { username: `${USER_PREFIX}lock-01`, email: `${USER_PREFIX}lock-01@example.com` });
  const blockPath = `/api/v2/user-blocks/${encodeURIComponent(user.user_id)}`;
  // Clear a block left by an earlier run.
  await client.mgmt('DELETE', blockPath, { allow: [404] });

  const before = (await client.mgmt('GET', BFP)).data ?? {};
  ev.before = { enabled: before.enabled, shields: before.shields, mode: before.mode, max_attempts: before.max_attempts };
  const patch = { max_attempts: 3 };
  const restore = { max_attempts: before.max_attempts };
  if (before.enabled === false) {
    patch.enabled = true;
    restore.enabled = false;
  }
  if (Array.isArray(before.shields) && !before.shields.includes('block')) {
    patch.shields = [...before.shields, 'block'];
    restore.shields = before.shields;
  }

  const obs = { before };
  try {
    await client.mgmt('PATCH', BFP, { body: patch });
    obs.after = (await client.mgmt('GET', BFP)).data ?? {};
    ev.after = { max_attempts: obs.after.max_attempts, mode: obs.after.mode };
    if (obs.after.max_attempts === 3) {
      ev.attempts = [];
      for (let i = 0; i < 3; i += 1) ev.attempts.push(summarizeResponse(await login(ctx, user, randomPassword())));
      obs.blockedLogin = await login(ctx, user);
      ev.blockedLogin = summarizeResponse(obs.blockedLogin);
      const blocks = await client.mgmt('GET', blockPath, { allow: [404] });
      const list = blocks.data?.blocked_for ?? [];
      ev.blocks = { status: blocks.status, items: list.map((b) => ({ identifier: b.identifier, ip: maskIp(b.ip), connection: b.connection })) };
      obs.unblock = await client.mgmt('DELETE', blockPath, { allow: [404] });
      ev.unblock = summarizeResponse(obs.unblock);
      obs.loginAfterUnblock = await login(ctx, user);
      ev.loginAfterUnblock = summarizeResponse(obs.loginAfterUnblock);
    }
  } finally {
    try {
      if (restore.max_attempts !== undefined) await client.mgmt('PATCH', BFP, { body: restore });
      obs.restored = restore.max_attempts !== undefined;
    } catch (e) {
      obs.restored = false;
      ev.restoreError = e.message;
    }
    ev.restored = obs.restored;
  }
  return classifyP5(obs);
}

// ---- P6 ----

async function waitJob(client, id, timeoutMs = 20 * 60_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await client.mgmt('GET', `/api/v2/jobs/${id}`);
    if (!['pending', 'processing'].includes(r.data?.status) || Date.now() >= deadline) return r.data ?? {};
    await client.sleep(3000);
  }
}

export async function runP6(ctx, point) {
  const { client, redactor, connection, args, runId } = ctx;
  const ev = point.evidence;
  const users = buildImportUsers(args.bulk, { runId });
  // Auth0 limits one import file to 500 KB.
  const chunks = chunkByBytes(users, 450_000);
  const bulk = { requested: users.length, inserted: 0, updated: 0, failed: 0, ms: 0, jobs: [] };
  const t0 = Date.now();
  for (const chunk of chunks) {
    const form = new globalThis.FormData();
    form.append('users', new Blob([JSON.stringify(chunk)], { type: 'application/json' }), 'users.json');
    form.append('connection_id', connection.id);
    form.append('upsert', 'false');
    form.append('send_completion_email', 'false');
    const start = Date.now();
    const res = await client.mgmt('POST', '/api/v2/jobs/users-imports', { form });
    const job = await waitJob(client, res.data.id);
    const s = job.summary ?? {};
    bulk.inserted += s.inserted ?? 0;
    bulk.updated += s.updated ?? 0;
    bulk.failed += s.failed ?? 0;
    const info = { size: chunk.length, status: job.status, summary: s, ms: Date.now() - start };
    if ((s.failed ?? 0) > 0 || job.status === 'failed') {
      const errs = await client.mgmt('GET', `/api/v2/jobs/${res.data.id}/errors`, { allow: [404] });
      const list = Array.isArray(errs.data) ? errs.data : [];
      info.errorSample = list.slice(0, 3).map((e) => (e.errors ?? []).map((x) => ({ code: x.code, message: x.message })));
    }
    bulk.jobs.push(info);
  }
  bulk.ms = Date.now() - t0;
  ev.bulk = bulk;

  const single = { count: 20, created: 0, ms: 0, rateLimited: 0, errors: [] };
  const rl0 = client.stats.rateLimited;
  const t1 = Date.now();
  for (let i = 1; i <= single.count; i += 1) {
    const username = `${USER_PREFIX}single-${runId}-${String(i).padStart(2, '0')}`;
    const pass = randomPassword();
    redactor.add(pass);
    const r = await client.mgmt('POST', '/api/v2/users', {
      body: { connection: connection.name, username, email: `${username}@example.com`, password: pass, verify_email: false },
      allow: [400, 409, 429],
    });
    if (r.ok) single.created += 1;
    else if (single.errors.length < 3) single.errors.push(summarizeResponse(r));
  }
  single.ms = Date.now() - t1;
  single.rateLimited = client.stats.rateLimited - rl0;
  ev.single = single;
  return classifyP6({ bulk, single });
}

export const POINTS = [
  ['p1', 'Email 2-step code', runP1],
  ['p2', 'Staff ID login (custom screen)', runP2],
  ['p3', 'Account without email', runP3],
  ['p4', 'Failed login in logs', runP4],
  ['p5', 'Lockout after N failures', runP5],
  ['p6', 'Bulk user creation', runP6],
];

async function main() {
  let args;
  let config;
  try {
    args = parseCliArgs(process.argv.slice(2));
    config = loadConfig({ envFile: resolve(ROOT, 'backend/.env') });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const redactor = new Redactor();
  const client = new Auth0Client({ ...config, redactor });
  const runId = randomBytes(3).toString('hex');
  if (args.otpFile) removeFile(resolve(args.otpFile));
  const ctx = { client, redactor, args, runId, promptCode: process.stdin.isTTY ? promptCode : null };
  const result = {
    ticket: 22224,
    generatedAt: new Date().toISOString(),
    runId,
    domain: config.domain,
    options: { only: args.only, bulk: args.bulk, mfaEmailGiven: Boolean(args.mfaEmail), codeFileGiven: Boolean(args.otpFile) },
    setup: {},
    points: [],
  };
  const setup = { notes: [] };
  try {
    ctx.app = await ensureApp(client);
    ctx.connection = await ensureConnection(client, DB_CONNECTION, DB_OPTIONS, ctx.app.client_id, setup.notes);
    setup.app = { name: APP_NAME, client_id: ctx.app.client_id, reused: ctx.app.reused };
    setup.connection = ctx.connection;
  } catch (e) {
    setup.error = e.message;
  }
  result.setup = redactor.apply(setup);
  console.log(`Auth0 trial run ${runId} on ${config.domain}`);
  for (const [id, title, fn] of POINTS) {
    if (args.only && !args.only.includes(id)) continue;
    const point = makePoint(id, title);
    if (setup.error) {
      point.status = 'error';
      point.error = `setup failed: ${result.setup.error}`;
    } else {
      await runPoint(point, (p) => fn(ctx, p), redactor);
    }
    result.points.push(point);
    console.log(formatSummary([point])[0]);
  }
  result.stats = { ...client.stats };
  const outDir = resolve(ROOT, 'docs/auth0-trial');
  mkdirSync(outDir, { recursive: true });
  const file = resolve(outDir, 'result.json');
  writeFileSync(file, `${JSON.stringify(redactor.apply(result), null, 2)}\n`, 'utf8');
  console.log(`file=${file}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
