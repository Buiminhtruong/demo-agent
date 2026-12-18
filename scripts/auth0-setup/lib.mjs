// Idempotent Auth0 tenant setup for the real login (#22228) and password changes (#22230).
// Works on the trial tenant and on the customer's tenant.
// Reuses the Management API client (token, 429 retry, redaction) from the trial scripts instead of copying it.
import { existsSync } from 'node:fs';
import process from 'node:process';
import { Auth0Client, Redactor, normalizeDomain, GRANT_PASSWORD_REALM } from '../auth0-trial/lib.mjs';

export { Auth0Client, Redactor, GRANT_PASSWORD_REALM };

export const DEFAULT_CONNECTION = 'shisetsu-users';
// = the highest login_max_attempts the app allows (10), so the backend's per-person lock always fires before Auth0's per user + IP block.
export const MAX_ATTEMPTS = 10;
export const BRUTE_FORCE_PATH = '/api/v2/attack-protection/brute-force-protection';
// The backend sets passwords through the Management API with the login app's own credentials (#22230).
export const MANAGEMENT_SCOPES = ['read:users', 'update:users'];
// Same rule as the app's newPasswordSchema (8+ characters, 3 of 4 kinds). Only set when the connection has none.
export const PASSWORD_POLICY = 'good';

export const BASE_ENV = ['AUTH0_DOMAIN', 'AUTH0_MGMT_CLIENT_ID', 'AUTH0_MGMT_CLIENT_SECRET', 'AUTH0_CLIENT_ID'];

// Test accounts of the seed data. Emails mirror backend/prisma/seed-data.ts (T-STAFF-01 has none).
export const TEST_ACCOUNTS = [
  { employeeCode: 'T-HQ-01', email: 't-hq-01@example.com' },
  { employeeCode: 'T-AREA-01', email: 't-area-01@example.com' },
  { employeeCode: 'T-FAC-01', email: 't-fac-01@example.com' },
  { employeeCode: 'T-STAFF-01', email: null },
];

// ---- pure helpers ----

// Auth0 username = lowercase employee code (the backend sends the same form on login).
export function usernameOf(employeeCode) {
  return String(employeeCode).trim().toLowerCase();
}

// Names of missing variables only. SEED_TEST_PASSWORD is needed only with --users.
export function missingSetupEnv(env, { users = false } = {}) {
  const required = users ? [...BASE_ENV, 'SEED_TEST_PASSWORD'] : BASE_ENV;
  return required.filter((name) => !env[name]);
}

export function loadSetupConfig({
  envFile,
  env = process.env,
  loadEnvFile = (f) => process.loadEnvFile(f),
  exists = existsSync,
  users = false,
} = {}) {
  if (envFile && exists(envFile)) loadEnvFile(envFile);
  const missing = missingSetupEnv(env, { users });
  if (missing.length) throw new Error(`Missing env vars: ${missing.join(', ')}`);
  return {
    domain: normalizeDomain(env.AUTH0_DOMAIN),
    mgmtClientId: env.AUTH0_MGMT_CLIENT_ID,
    mgmtClientSecret: env.AUTH0_MGMT_CLIENT_SECRET,
    appClientId: env.AUTH0_CLIENT_ID,
    connection: env.AUTH0_CONNECTION || DEFAULT_CONNECTION,
    testPassword: users ? env.SEED_TEST_PASSWORD : null,
  };
}

export function parseSetupArgs(argv) {
  const unknown = argv.filter((a) => a !== '--users');
  if (unknown.length) throw new Error(`Unknown argument(s): ${unknown.join(' ')} (only --users is supported)`);
  return { users: argv.includes('--users') };
}

const USERNAME_ATTRIBUTE = {
  identifier: { active: true },
  profile_required: true,
  signup: { status: 'required' },
  // "-" is allowed (T-STAFF-01); email/phone-shaped usernames are not.
  validation: { min_length: 1, max_length: 64, allowed_types: { email: false, phone_number: false } },
};

// Options for the database connection: username required, email optional, no self sign-up.
// Primary payload is the "username + optional email" variant; FALLBACK is the variant the trial verified.
export function buildConnectionOptions() {
  return {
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
  };
}

// Verified in the trial (#22224): users without email can be created and can log in.
export function buildConnectionOptionsFallback() {
  return { disable_signup: true, brute_force_protection: true, attributes: { username: USERNAME_ATTRIBUTE } };
}

export function buildBruteForcePayload() {
  return { enabled: true, max_attempts: MAX_ATTEMPTS, mode: 'count_per_identifier_and_ip', shields: ['block'] };
}

// Grant types the login app needs (login + Management API token), merged with what it already has.
export function mergeGrantTypes(existing = []) {
  const needed = ['password', GRANT_PASSWORD_REALM, 'client_credentials'];
  const merged = [...existing];
  for (const g of needed) if (!merged.includes(g)) merged.push(g);
  return merged;
}

export function buildUserBody(account, { connection, password }) {
  const body = {
    connection,
    username: usernameOf(account.employeeCode),
    password,
    email_verified: true,
  };
  if (account.email) {
    body.email = account.email;
    body.verify_email = false;
  }
  return body;
}

// Management API scopes of the login app, merged with what its grant already has.
export function mergeScopes(existing = []) {
  const merged = [...(existing ?? [])];
  for (const s of MANAGEMENT_SCOPES) if (!merged.includes(s)) merged.push(s);
  return merged;
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---- steps (each returns 'ok' | 'updated' | 'created') ----

async function enableClients(client, conn, clientIds) {
  const r = await client.mgmt('PATCH', `/api/v2/connections/${conn.id}/clients`, {
    body: clientIds.map((id) => ({ client_id: id, status: true })),
    allow: [400, 403, 404],
  });
  if (r.ok) return;
  // Fallback for tenants without the /clients endpoint.
  const current = conn.enabled_clients ?? [];
  const missing = clientIds.filter((id) => !current.includes(id));
  if (missing.length) {
    await client.mgmt('PATCH', `/api/v2/connections/${conn.id}`, { body: { enabled_clients: [...current, ...missing] } });
  }
}

export async function ensureConnection(client, { name, appClientId }) {
  // The management client is enabled too: otherwise POST /api/v2/users is rejected for this connection.
  const clientIds = [appClientId, client.clientId].filter(Boolean);
  const found = await client.mgmt('GET', '/api/v2/connections', { query: { name, strategy: 'auth0' } });
  const existing = Array.isArray(found.data) ? found.data.find((c) => c.name === name) : null;
  const variants = [buildConnectionOptions(), buildConnectionOptionsFallback()];
  let conn = null;
  let status = existing ? 'updated' : 'created';
  let used = 0;
  for (let i = 0; i < variants.length; i += 1) {
    const options = existing ? { ...(existing.options ?? {}), ...variants[i] } : { ...variants[i] };
    if (!options.password_policy) options.password_policy = PASSWORD_POLICY;
    const isLast = i === variants.length - 1;
    const res = existing
      ? await client.mgmt('PATCH', `/api/v2/connections/${existing.id}`, { body: { options }, allow: isLast ? [] : [400] })
      : await client.mgmt('POST', '/api/v2/connections', {
          body: { name, strategy: 'auth0', options, enabled_clients: clientIds },
          allow: isLast ? [] : [400],
        });
    if (res.ok) {
      conn = existing ? { ...existing, ...res.data } : res.data;
      used = i;
      break;
    }
  }
  await enableClients(client, conn, clientIds);
  return { status, id: conn.id, name: conn.name ?? name, variant: used === 0 ? 'username + optional email' : 'username only' };
}

export async function ensureApp(client, { appClientId }) {
  const path = `/api/v2/clients/${encodeURIComponent(appClientId)}`;
  const app = (await client.mgmt('GET', path)).data ?? {};
  if (app.token_endpoint_auth_method === 'none') {
    throw new Error('AUTH0_CLIENT_ID is a public app (no client secret); use a Regular Web or Machine to Machine app');
  }
  const grants = mergeGrantTypes(app.grant_types ?? []);
  const patch = {};
  if (!sameJson(grants, app.grant_types ?? [])) patch.grant_types = grants;
  if (app.token_endpoint_ip_header_trusted !== true) patch.token_endpoint_ip_header_trusted = true;
  if (!Object.keys(patch).length) return { status: 'ok', ipHeaderSet: true };
  let res = await client.mgmt('PATCH', path, { body: patch, allow: [400] });
  let ipHeaderSet = 'token_endpoint_ip_header_trusted' in patch;
  if (!res.ok) {
    // The IP header field may be missing on this tenant/plan: retry without it and rely on the reminder.
    delete patch.token_endpoint_ip_header_trusted;
    ipHeaderSet = false;
    if (!Object.keys(patch).length) return { status: 'ok', ipHeaderSet };
    res = await client.mgmt('PATCH', path, { body: patch });
  }
  return { status: 'updated', ipHeaderSet };
}

// Client grant of the login app to the Management API (`read:users update:users`); missing scopes are added.
export async function ensureManagementGrant(client, { domain, appClientId }) {
  const audience = `https://${domain}/api/v2/`;
  const found = await client.mgmt('GET', '/api/v2/client-grants', { query: { client_id: appClientId, audience } });
  const grant = Array.isArray(found.data) ? found.data.find((g) => g.client_id === appClientId && g.audience === audience) : null;
  if (!grant) {
    await client.mgmt('POST', '/api/v2/client-grants', {
      body: { client_id: appClientId, audience, scope: [...MANAGEMENT_SCOPES] },
    });
    return { status: 'created' };
  }
  const scope = mergeScopes(grant.scope ?? []);
  if (sameJson(scope, grant.scope ?? [])) return { status: 'ok' };
  await client.mgmt('PATCH', `/api/v2/client-grants/${encodeURIComponent(grant.id)}`, { body: { scope } });
  return { status: 'updated' };
}

export async function ensureBruteForce(client) {
  const desired = buildBruteForcePayload();
  const current = (await client.mgmt('GET', BRUTE_FORCE_PATH)).data ?? {};
  const same =
    current.enabled === desired.enabled &&
    current.max_attempts === desired.max_attempts &&
    current.mode === desired.mode &&
    sameJson([...(current.shields ?? [])].sort(), [...desired.shields].sort());
  if (same) return { status: 'ok' };
  await client.mgmt('PATCH', BRUTE_FORCE_PATH, { body: desired });
  return { status: 'updated' };
}

// Creates the user, or on 409 finds it and resets password and profile. Password is never returned or logged.
export async function ensureUser(client, account, { connection, password }) {
  const body = buildUserBody(account, { connection, password });
  const res = await client.mgmt('POST', '/api/v2/users', { body, allow: [409] });
  if (res.ok) return { status: 'created' };
  const username = body.username;
  const search = await client.mgmt('GET', '/api/v2/users', { query: { q: `username:"${username}"`, search_engine: 'v3' } });
  const user = (search.data ?? []).find((u) => u.identities?.some((i) => i.connection === connection));
  if (!user) throw new Error(`User ${username} exists but was not found by search (index lag?); retry in a minute`);
  const id = encodeURIComponent(user.user_id);
  // Password cannot be changed in the same call as the profile fields.
  await client.mgmt('PATCH', `/api/v2/users/${id}`, { body: { password, connection } });
  const update = { connection, email_verified: true };
  if (account.email && account.email !== user.email) {
    update.email = account.email;
    update.verify_email = false;
  }
  await client.mgmt('PATCH', `/api/v2/users/${id}`, { body: update });
  return { status: 'updated' };
}

// Runs the whole setup. `log` receives one line per step; lines never contain secrets.
export async function runSetup(config, { client, log = () => {}, users = false } = {}) {
  const redactor = client.redactor;
  if (config.testPassword) redactor.add(config.testPassword);
  const emit = (line) => log(redactor.apply(line));
  const results = [];
  const step = async (label, fn) => {
    const r = await fn();
    results.push({ label, status: r.status });
    emit(`${r.status.padEnd(7)} ${label}${r.detail ? ` (${r.detail})` : ''}`);
    return r;
  };

  const conn = await step(`connection ${config.connection}`, async () => {
    const r = await ensureConnection(client, { name: config.connection, appClientId: config.appClientId });
    return { ...r, detail: r.variant };
  });
  const app = await step('login app grant types (password, password-realm, client_credentials)', () =>
    ensureApp(client, config),
  );
  await step(`login app Management API grant (${MANAGEMENT_SCOPES.join(' ')})`, () => ensureManagementGrant(client, config));
  await step(`brute-force protection (max_attempts ${MAX_ATTEMPTS}, per user + IP)`, () => ensureBruteForce(client));
  if (!app.ipHeaderSet) emit('warn    could not set "Trust Token Endpoint IP Header"; turn it ON in the app settings (Advanced)');
  emit('reminder: app must have "Trust Token Endpoint IP Header" ON so auth0-forwarded-for is used');

  if (users) {
    for (const account of TEST_ACCOUNTS) {
      await step(`user ${usernameOf(account.employeeCode)}${account.email ? '' : ' (no email)'}`, () =>
        ensureUser(client, account, { connection: conn.name, password: config.testPassword }),
      );
    }
  }
  return results;
}
