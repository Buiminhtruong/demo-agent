// Shared helpers for the Auth0 trial (#22224): env, API client, pure helpers, point classification.
import { existsSync, readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';

export const REQUIRED_ENV = ['AUTH0_DOMAIN', 'AUTH0_MGMT_CLIENT_ID', 'AUTH0_MGMT_CLIENT_SECRET'];
export const PREFIX = 'shisetsu-trial-';
export const USER_PREFIX = 'trial-';
export const APP_NAME = `${PREFIX}app`;
export const DB_CONNECTION = `${PREFIX}db`;
export const NOEMAIL_CONNECTION = `${PREFIX}db-noemail`;
export const ACTION_NAME = `${PREFIX}mfa`;
export const POINT_IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];

export const GRANT_PASSWORD_REALM = 'http://auth0.com/oauth/grant-type/password-realm';
export const GRANT_MFA_OOB = 'http://auth0.com/oauth/grant-type/mfa-oob';
export const GRANT_MFA_OTP = 'http://auth0.com/oauth/grant-type/mfa-otp';

const REDACTED = '[redacted]';
const SENSITIVE_KEY = /token|secret|password|passwd|otp|oob_code|binding_code|recovery_code|authorization/i;
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/g;

// ---- env ----

export function missingEnv(env) {
  return REQUIRED_ENV.filter((name) => !env[name]);
}

export function normalizeDomain(value) {
  return String(value).trim().replace(/^https?:\/\//i, '').split('/')[0];
}

// Loads backend/.env into env (via process.loadEnvFile) and returns the three Auth0 values.
// Error messages name missing variables only, never values.
export function loadConfig({
  envFile,
  env = process.env,
  loadEnvFile = (f) => process.loadEnvFile(f),
  exists = existsSync,
} = {}) {
  if (envFile && exists(envFile)) loadEnvFile(envFile);
  const missing = missingEnv(env);
  if (missing.length) throw new Error(`Missing env vars in ${envFile}: ${missing.join(', ')}`);
  return {
    domain: normalizeDomain(env.AUTH0_DOMAIN),
    clientId: env.AUTH0_MGMT_CLIENT_ID,
    clientSecret: env.AUTH0_MGMT_CLIENT_SECRET,
  };
}

// ---- pure helpers ----

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const SYMBOLS = '!#%*-_=+';

function pick(chars) {
  return chars[randomInt(chars.length)];
}

// Random password with every character class. Kept in memory only.
export function randomPassword(length = 24) {
  if (!Number.isInteger(length) || length < 8) throw new Error('length must be an integer >= 8');
  const all = LOWER + UPPER + DIGITS + SYMBOLS;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGITS), pick(SYMBOLS)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

// Users for the bulk import job. No passwords: imported users cannot log in until reset.
export function buildImportUsers(count, { runId, emailDomain = 'example.com' } = {}) {
  if (!Number.isInteger(count) || count < 0) throw new Error('count must be an integer >= 0');
  if (!runId) throw new Error('runId is required');
  const users = [];
  for (let i = 1; i <= count; i += 1) {
    const username = `${USER_PREFIX}bulk-${runId}-${String(i).padStart(5, '0')}`;
    users.push({ username, email: `${username}@${emailDomain}`, email_verified: false });
  }
  return users;
}

// Splits items so that JSON.stringify(chunk) stays within maxBytes.
export function chunkByBytes(items, maxBytes) {
  const chunks = [];
  let current = [];
  let size = 2;
  for (const item of items) {
    const bytes = Buffer.byteLength(JSON.stringify(item));
    if (bytes + 2 > maxBytes) throw new Error('item too large for one chunk');
    const extra = current.length ? bytes + 1 : bytes;
    if (size + extra > maxBytes) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    size += current.length ? bytes + 1 : bytes;
    current.push(item);
  }
  if (current.length) chunks.push(current);
  return chunks;
}

// Polls a file for a 6-digit code. Returns the code or null on timeout. Never logs the code.
export async function waitForOtpFile(
  path,
  {
    timeoutMs = 8 * 60_000,
    intervalMs = 5000,
    readFile = (p) => readFileSync(p, 'utf8'),
    sleep = (ms) => delay(ms),
    now = Date.now,
  } = {},
) {
  const deadline = now() + timeoutMs;
  for (;;) {
    let text = '';
    try {
      text = readFile(path);
    } catch {
      // File not there yet.
    }
    const m = /^\s*(\d{6})\s*$/.exec(text ?? '');
    if (m) return m[1];
    if (now() >= deadline) return null;
    await sleep(intervalMs);
  }
}

// ---- redaction ----

function redactString(text, secrets) {
  let out = text.replace(JWT, REDACTED);
  for (const s of secrets) {
    if (s) out = out.split(s).join(REDACTED);
  }
  return out;
}

// Deep copy with sensitive keys, JWTs and known secret strings replaced.
export function redact(value, secrets = []) {
  if (typeof value === 'string') return redactString(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) && (typeof v === 'string' || typeof v === 'number') ? REDACTED : redact(v, secrets);
    }
    return out;
  }
  return value;
}

export class Redactor {
  constructor() {
    this.secrets = new Set();
  }

  add(secret) {
    if (typeof secret === 'string' && secret.length > 0) this.secrets.add(secret);
  }

  apply(value) {
    // Longest first so a secret that contains another is fully hidden.
    return redact(value, [...this.secrets].sort((a, b) => b.length - a.length));
  }
}

// Status, error and key names of a response. Never values.
export function summarizeResponse(res) {
  if (!res) return null;
  const out = { status: res.status };
  const data = res.data;
  if (Array.isArray(data)) {
    out.count = data.length;
    return out;
  }
  if (data && typeof data === 'object') {
    if (!res.ok) {
      if (data.error) out.error = data.error;
      const description = data.error_description ?? data.message;
      if (description) out.description = description;
    }
    out.keys = Object.keys(data).sort();
  }
  return out;
}

export function maskIp(ip) {
  if (!ip) return null;
  // IPv6: keep only the provider-level prefix (first 2 groups) so the network is not identifiable.
  if (ip.includes(':')) return `${ip.split(':').slice(0, 2).join(':')}:x`;
  return ip.replace(/\.\d+$/, '.x');
}

// ---- rate limit ----

// Wait time in ms after a 429, from retry-after (seconds or date) or x-ratelimit-reset (epoch seconds).
export function parseRetryDelay(headers, nowMs, fallbackMs = 1000, maxMs = 60_000) {
  const clamp = (ms) => Math.min(maxMs, Math.max(0, ms));
  const retryAfter = headers?.get?.('retry-after');
  if (retryAfter) {
    if (/^\d+(\.\d+)?$/.test(retryAfter.trim())) return clamp(Number(retryAfter) * 1000);
    const at = Date.parse(retryAfter);
    if (!Number.isNaN(at)) return clamp(at - nowMs);
    return fallbackMs;
  }
  const reset = headers?.get?.('x-ratelimit-reset');
  if (reset && /^\d+$/.test(reset.trim())) return clamp(Number(reset) * 1000 - nowMs);
  return fallbackMs;
}

// ---- API client ----

export class ApiError extends Error {
  constructor(method, path, res, redactor) {
    const d = res.data && typeof res.data === 'object' ? res.data : {};
    const detail = d.message ?? d.error_description ?? d.raw ?? '';
    const text = `${method} ${path} -> ${res.status} ${d.error ?? ''}: ${detail}`.trim();
    super(redactor ? redactor.apply(text) : redact(text));
    this.name = 'ApiError';
    this.status = res.status;
    this.error = d.error ?? null;
    this.errorCode = d.errorCode ?? null;
  }
}

async function readBody(res) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 500) };
  }
}

export class Auth0Client {
  constructor({
    domain,
    clientId,
    clientSecret,
    fetch = globalThis.fetch,
    sleep = (ms) => delay(ms),
    now = Date.now,
    redactor = new Redactor(),
    maxRetries = 5,
  }) {
    this.domain = domain;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.fetch = fetch;
    this.sleep = sleep;
    this.now = now;
    this.redactor = redactor;
    this.maxRetries = maxRetries;
    this.stats = { requests: 0, rateLimited: 0 };
    this.token = null;
    this.tokenExpiresAt = 0;
    redactor.add(clientSecret);
    // Not a secret, but keep the management client ID out of printed errors and result.json.
    redactor.add(clientId);
  }

  // Raw call. Never throws on HTTP errors; retries 429 up to maxRetries.
  async request(method, path, { body, form, query, token, headers = {} } = {}) {
    const url = new URL(`https://${this.domain}${path}`);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    const h = { accept: 'application/json', ...headers };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      h['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    if (token) h.authorization = `Bearer ${token}`;
    for (let attempt = 0; ; attempt += 1) {
      this.stats.requests += 1;
      const res = await this.fetch(url.toString(), { method, headers: h, body: payload });
      if (res.status === 429 && attempt < this.maxRetries) {
        this.stats.rateLimited += 1;
        await this.sleep(parseRetryDelay(res.headers, this.now()));
        continue;
      }
      return { status: res.status, ok: res.ok, data: await readBody(res), headers: res.headers };
    }
  }

  async mgmtToken() {
    if (this.token && this.now() < this.tokenExpiresAt - 60_000) return this.token;
    const path = '/oauth/token';
    const res = await this.request('POST', path, {
      body: {
        grant_type: 'client_credentials',
        client_id: this.clientId,
        client_secret: this.clientSecret,
        audience: `https://${this.domain}/api/v2/`,
      },
    });
    if (!res.ok || !res.data?.access_token) throw new ApiError('POST', path, res, this.redactor);
    this.token = res.data.access_token;
    this.redactor.add(this.token);
    this.tokenExpiresAt = this.now() + (res.data.expires_in ?? 3600) * 1000;
    return this.token;
  }

  // Management API call. Throws ApiError unless ok or status is in allow.
  async mgmt(method, path, { allow = [], ...opts } = {}) {
    const token = await this.mgmtToken();
    const res = await this.request(method, path, { ...opts, token });
    if (!res.ok && !allow.includes(res.status)) throw new ApiError(method, path, res, this.redactor);
    return res;
  }

  // Resource Owner Password login against one connection (realm). Public client: no secret.
  async passwordRealm({ clientId, username, password, realm, scope = 'openid profile offline_access' }) {
    this.redactor.add(password);
    const res = await this.request('POST', '/oauth/token', {
      body: { grant_type: GRANT_PASSWORD_REALM, client_id: clientId, username, password, realm, scope },
    });
    this.rememberTokens(res);
    return res;
  }

  // Adds any token in a response body to the redactor.
  rememberTokens(res) {
    for (const k of ['access_token', 'id_token', 'refresh_token', 'mfa_token', 'oob_code', 'recovery_code']) {
      this.redactor.add(res?.data?.[k]);
    }
  }
}

// Reads every page of a list endpoint (page/per_page pagination).
export async function listAll(client, path, { query = {}, key = null, perPage = 100, maxPages = 50 } = {}) {
  const out = [];
  for (let page = 0; page < maxPages; page += 1) {
    const res = await client.mgmt('GET', path, { query: { ...query, page, per_page: perPage } });
    const items = key ? (res.data?.[key] ?? []) : Array.isArray(res.data) ? res.data : [];
    out.push(...items);
    if (items.length < perPage) break;
  }
  return out;
}

// ---- points ----

export function makePoint(id, title) {
  return { id, title, status: 'pending', findings: [], evidence: {} };
}

// Runs one point in isolation: a throw becomes status "error"; output is redacted.
export async function runPoint(point, fn, redactor) {
  const started = Date.now();
  try {
    const r = await fn(point);
    if (r) {
      point.status = r.status;
      point.findings.push(...(r.findings ?? []));
    } else if (point.status === 'pending') {
      point.status = 'error';
      point.error = 'point returned no result';
    }
  } catch (e) {
    point.status = 'error';
    point.error = redactor.apply(String(e?.message ?? e));
  }
  point.durationMs = Date.now() - started;
  point.findings = redactor.apply(point.findings);
  point.evidence = redactor.apply(point.evidence);
  return point;
}

export function hasTokens(res) {
  return Boolean(res?.ok && res.data?.access_token);
}

function errText(res) {
  if (!res) return 'no response';
  const d = res.data ?? {};
  return `${res.status} ${d.error ?? ''} ${d.error_description ?? d.message ?? ''}`.replace(/\s+/g, ' ').trim();
}

export function classifyP1({ plainLogin, mfaLogin, challenge, verify, emailSkipped = false }) {
  const findings = [];
  let status;
  const asked = mfaLogin && !mfaLogin.ok && mfaLogin.data?.error === 'mfa_required';
  if (!asked) {
    status = 'ng';
    findings.push(`Login of the MFA user did not return mfa_required: ${errText(mfaLogin)}`);
  } else if (emailSkipped) {
    status = 'partial';
    findings.push('Login asked for 2-step; email challenge skipped (no --mfa-email given).');
  } else if (!(challenge?.ok && challenge.data?.oob_code)) {
    status = 'ng';
    findings.push(`Email challenge gave no oob_code: ${errText(challenge)}`);
  } else if (verify == null) {
    status = 'partial';
    findings.push('code sent, not entered');
  } else if (!hasTokens(verify)) {
    status = 'ng';
    findings.push(`Emailed code was rejected: ${errText(verify)}`);
  } else {
    status = 'ok';
    findings.push('Emailed code returned tokens.');
  }
  if (!hasTokens(plainLogin)) {
    if (status === 'ok') status = 'partial';
    findings.push(`User without mfa_required got no tokens: ${errText(plainLogin)}`);
  } else {
    findings.push('User without mfa_required got tokens directly.');
  }
  findings.push('Remember device for 30 days is not available with password grant.');
  return { status, findings };
}

export function classifyP2({ goodLogin, badLogin }) {
  const findings = [];
  if (!(hasTokens(goodLogin) && goodLogin.data?.id_token)) {
    return { status: 'ng', findings: [`Staff ID login failed: ${errText(goodLogin)}`] };
  }
  findings.push('Staff ID + password login returned access_token and id_token.');
  const bad = badLogin && !badLogin.ok ? badLogin.data?.error : null;
  if (bad === 'invalid_grant') {
    findings.push('Wrong password returned invalid_grant.');
    return { status: 'ok', findings };
  }
  findings.push(`Wrong password returned an unexpected answer: ${errText(badLogin)}`);
  return { status: 'partial', findings };
}

export function classifyP3({ mainCreate, mainLogin, flexCreate, flexLogin }) {
  const findings = [];
  let created = false;
  let loggedIn = false;
  if (mainCreate?.ok) {
    created = true;
    findings.push('Main connection (requires_username) accepts a user with no email.');
    if (hasTokens(mainLogin)) loggedIn = true;
    else findings.push(`No-email user on main connection cannot log in: ${errText(mainLogin)}`);
  } else if (mainCreate) {
    findings.push(`Main connection rejects a user with no email: ${errText(mainCreate)}`);
  }
  if (flexCreate?.ok) {
    created = true;
    findings.push('Flexible identifiers connection accepts a user with no email.');
    if (hasTokens(flexLogin)) loggedIn = true;
    else findings.push(`No-email user on flexible connection cannot log in: ${errText(flexLogin)}`);
  } else if (flexCreate) {
    findings.push(`Flexible identifiers connection rejects a user with no email: ${errText(flexCreate)}`);
  }
  if (loggedIn) findings.push('A user with no email can log in.');
  findings.push('Email 2-step is not possible for a user with no email.');
  return { status: loggedIn ? 'ok' : created ? 'partial' : 'ng', findings };
}

export function classifyP4({ failedAttempts, events = [], logStreams }) {
  const findings = [];
  const complete = events.filter((e) => e.date && e.ip && (e.user_name || e.user_id));
  let status;
  if (!events.length) {
    status = 'ng';
    findings.push('No failed-login event found in logs (logs may lag; retry with a longer --log-wait).');
  } else if (events.length >= failedAttempts && complete.length === events.length) {
    status = 'ok';
    findings.push(`Found ${events.length} failed-login events with user, IP and time.`);
  } else {
    status = 'partial';
    findings.push(`Found ${events.length}/${failedAttempts} events, ${complete.length} with user, IP and time.`);
  }
  if (logStreams?.ok) {
    const n = Array.isArray(logStreams.data) ? logStreams.data.length : 0;
    findings.push(`Log Streams API available (${n} streams); webhook stream could push to audit_logs.`);
  } else if (logStreams) {
    findings.push(`Log Streams API returned ${logStreams.status}.`);
  }
  return { status, findings };
}

const LOCK_MODES = {
  count_per_identifier_and_ip: 'Lock counts per user + IP.',
  count_per_identifier: 'Lock counts per user only.',
};

export function classifyP5({ before, after, blockedLogin, unblock, loginAfterUnblock, restored }) {
  const findings = [LOCK_MODES[before?.mode] ?? `Lock mode: ${before?.mode ?? 'unknown'}.`];
  if (after?.max_attempts !== 3) {
    findings.push(`max_attempts did not change to 3 (read back ${after?.max_attempts}).`);
    if (restored === false) findings.push('Could not restore max_attempts; check the dashboard.');
    return { status: 'ng', findings };
  }
  findings.push(`max_attempts changed ${before?.max_attempts} -> 3 and read back.`);
  let status = 'ok';
  const blockedError = blockedLogin && !blockedLogin.ok ? blockedLogin.data?.error : null;
  if (['too_many_attempts', 'unauthorized'].includes(blockedError)) {
    findings.push(`Correct password after 3 wrong ones was blocked (${blockedError}).`);
  } else {
    status = 'partial';
    findings.push(`Correct password after 3 wrong ones was not blocked: ${errText(blockedLogin)}`);
  }
  if (status === 'ok') {
    if (!unblock?.ok) {
      status = 'partial';
      findings.push(`Unblock failed: ${errText(unblock)}`);
    } else if (!hasTokens(loginAfterUnblock)) {
      status = 'partial';
      findings.push(`Login after unblock failed: ${errText(loginAfterUnblock)}`);
    } else {
      findings.push('Unblock via user-blocks API worked; login OK again.');
    }
  }
  if (restored === false) {
    if (status === 'ok') status = 'partial';
    findings.push('Could not restore max_attempts; check the dashboard.');
  }
  return { status, findings };
}

export function classifyP6({ bulk, single }) {
  const findings = [];
  const sec = (ms) => (ms / 1000).toFixed(1);
  findings.push(
    `Bulk import: ${bulk.inserted}/${bulk.requested} created, ${bulk.failed ?? 0} failed, in ${sec(bulk.ms)}s.`,
  );
  if (single) {
    const per = single.created ? Math.round(single.ms / single.created) : null;
    findings.push(
      `Single create: ${single.created}/${single.count} in ${sec(single.ms)}s` +
        `${per === null ? '' : ` (${per} ms/user)`}, 429 retries: ${single.rateLimited}.`,
    );
  }
  const status = bulk.inserted === bulk.requested ? 'ok' : bulk.inserted > 0 ? 'partial' : 'ng';
  return { status, findings };
}

// ---- CLI and output ----

function positiveInt(name, raw, max) {
  if (!/^\d+$/.test(String(raw))) throw new Error(`--${name} must be a whole number`);
  const n = Number(raw);
  if (n < 1 || n > max) throw new Error(`--${name} must be between 1 and ${max}`);
  return n;
}

export function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      only: { type: 'string' },
      bulk: { type: 'string' },
      'mfa-email': { type: 'string' },
      'otp-file': { type: 'string' },
      'otp-timeout': { type: 'string' },
      'log-wait': { type: 'string' },
    },
  });
  let only = null;
  if (values.only) {
    only = values.only.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const bad = only.filter((id) => !POINT_IDS.includes(id));
    if (bad.length) throw new Error(`Unknown point(s): ${bad.join(', ')} (use p1..p6)`);
  }
  return {
    only,
    bulk: values.bulk === undefined ? 4000 : positiveInt('bulk', values.bulk, 100_000),
    mfaEmail: values['mfa-email'] ?? null,
    otpFile: values['otp-file'] ?? null,
    otpTimeoutSec: values['otp-timeout'] === undefined ? 300 : positiveInt('otp-timeout', values['otp-timeout'], 3600),
    logWaitSec: values['log-wait'] === undefined ? 60 : positiveInt('log-wait', values['log-wait'], 600),
  };
}

export function formatSummary(points) {
  return points.map((p) => {
    const first = p.findings?.[0] ?? p.error;
    return `${p.id.toUpperCase()} ${p.status.padEnd(7)} ${p.title}${first ? ` - ${first}` : ''}`;
  });
}

// Selects only resources created by the trial (name starts with PREFIX).
export function pickTrialResources({ clients = [], connections = [], actions = [], bindings = [] }) {
  const isTrial = (name) => typeof name === 'string' && name.startsWith(PREFIX);
  const trialBinding = (b) => isTrial(b.action?.name) || isTrial(b.display_name);
  return {
    clients: clients.filter((c) => isTrial(c.name)),
    connections: connections.filter((c) => isTrial(c.name)),
    actions: actions.filter((a) => isTrial(a.name)),
    removeBindings: bindings.filter(trialBinding),
    keepBindings: bindings.filter((b) => !trialBinding(b)),
  };
}
