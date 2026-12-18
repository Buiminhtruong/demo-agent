import { ERROR_CODES } from '@shisetsu/shared';
import type { SessionCurrentUserResolver } from '../auth/session-current-user.resolver';
import type { AuthUser } from '../permissions/current-user';
import { RealtimeAuthenticator, RealtimeAuthError } from './realtime-auth';

const USER: AuthUser = { id: 'u1', role: 'staff', facilityId: 'f1', regionId: 'r1' };

function setup(
  result: { user: AuthUser; sessionId: string } | null | Error = { user: USER, sessionId: 's1' },
) {
  const resolver = {
    resolveToken: jest.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  };
  const auth = new RealtimeAuthenticator(resolver as unknown as SessionCurrentUserResolver);
  return { auth, resolver };
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(RealtimeAuthError);
    return (err as RealtimeAuthError).data.code;
  }
  return undefined;
}

describe('RealtimeAuthenticator.authenticate', () => {
  it('live session → identity, token and lastEventId', async () => {
    const t = setup();
    await expect(t.auth.authenticate({ token: 'tok', lastEventId: 7 })).resolves.toEqual({
      user: USER,
      sessionId: 's1',
      token: 'tok',
      lastEventId: 7,
    });
    expect(t.resolver.resolveToken).toHaveBeenCalledWith('tok');
  });

  it('no lastEventId → undefined (first connection)', async () => {
    const t = setup();
    const result = await t.auth.authenticate({ token: 'tok' });
    expect(result.lastEventId).toBeUndefined();
  });

  it.each([
    ['no auth at all', undefined],
    ['auth not an object', 'tok'],
    ['missing token', {}],
    ['empty token', { token: '' }],
    ['token too long', { token: 'a'.repeat(257) }],
    ['token with spaces', { token: 'a b' }],
  ])('%s → UNAUTHORIZED without asking the database', async (_label, auth) => {
    const t = setup();
    expect(await codeOf(t.auth.authenticate(auth))).toBe(ERROR_CODES.UNAUTHORIZED);
    expect(t.resolver.resolveToken).not.toHaveBeenCalled();
  });

  it.each([
    ['negative', -1],
    ['fractional', 1.5],
    ['text', 'abc'],
  ])('%s lastEventId → VALIDATION', async (_label, lastEventId) => {
    const t = setup();
    expect(await codeOf(t.auth.authenticate({ token: 'tok', lastEventId }))).toBe(
      ERROR_CODES.VALIDATION,
    );
  });

  it('unknown / revoked / expired session, or locked / retired user → UNAUTHORIZED', async () => {
    const t = setup(null);
    expect(await codeOf(t.auth.authenticate({ token: 'tok' }))).toBe(ERROR_CODES.UNAUTHORIZED);
  });

  it('temporary password not changed yet → PASSWORD_CHANGE_REQUIRED', async () => {
    const t = setup({ user: { ...USER, passwordChangeRequired: true }, sessionId: 's1' });
    expect(await codeOf(t.auth.authenticate({ token: 'tok' }))).toBe(
      ERROR_CODES.PASSWORD_CHANGE_REQUIRED,
    );
  });

  it('database failure → SERVICE_UNAVAILABLE, message never contains the token', async () => {
    const t = setup(new Error('connection refused'));
    let error: RealtimeAuthError | undefined;
    try {
      await t.auth.authenticate({ token: 'secret-token' });
    } catch (err) {
      error = err as RealtimeAuthError;
    }
    expect(error?.data.code).toBe(ERROR_CODES.SERVICE_UNAVAILABLE);
    expect(JSON.stringify({ m: error?.message, d: error?.data })).not.toContain('secret-token');
  });
});

describe('RealtimeAuthenticator.recheck', () => {
  it('same live session → the fresh user', async () => {
    const fresh = { ...USER, role: 'facility_manager' as const };
    const t = setup({ user: fresh, sessionId: 's1' });
    await expect(t.auth.recheck('tok', 's1')).resolves.toEqual(fresh);
  });

  it('dead session or inactive user → null', async () => {
    await expect(setup(null).auth.recheck('tok', 's1')).resolves.toBeNull();
  });

  it('token now maps to another session id → null', async () => {
    await expect(setup().auth.recheck('tok', 's2')).resolves.toBeNull();
  });

  it('temporary password required → null', async () => {
    const t = setup({ user: { ...USER, passwordChangeRequired: true }, sessionId: 's1' });
    await expect(t.auth.recheck('tok', 's1')).resolves.toBeNull();
  });

  it('database failure → rethrows (the caller keeps the connection and tries later)', async () => {
    await expect(setup(new Error('down')).auth.recheck('tok', 's1')).rejects.toThrow('down');
  });
});
